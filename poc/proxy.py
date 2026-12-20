"""
The real thing, minimal: an HTTP proxy in front of Fireworks Nexus that

  * honours `Idempotency-Key` on POST /v1/chat/completions
  * replays byte-identical responses for a repeated key (streams included)
  * joins concurrent duplicates instead of firing twice
  * fails over across upstream routes, recording each attempt
  * can sever the client socket mid-response (fault injection) to prove
    that a lost response costs nothing on retry

Run standalone:  python3 poc/proxy.py   (listens on 127.0.0.1:8787)
"""

import http.client
import json
import os
import socket
import ssl
import struct
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import certifi

    SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
except ImportError:  # pragma: no cover
    SSL_CONTEXT = ssl.create_default_context()

from idem import IdempotencyConflict, Ledger, load_key

NEXUS = "https://api.fireworks.ai/inference/v1/chat/completions"
DB_PATH = os.environ.get(
    "IDEM_DB", os.path.join(os.path.dirname(__file__), "proxy.sqlite3")
)

# key -> {"mode": "after_response" | "mid_stream", "at_bytes": int, "armed": bool}
FAULTS: dict = {}
FAULT_LOCK = threading.Lock()
STATS = {"upstream_calls": 0, "replays": 0, "joins": 0, "cuts": 0}
STATS_LOCK = threading.Lock()


def bump(name):
    with STATS_LOCK:
        STATS[name] = STATS.get(name, 0) + 1


def hard_close(sock):
    """RST instead of FIN: the client sees a genuine connection reset."""
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    except OSError:
        pass
    try:
        sock.close()
    except OSError:
        pass


class UpstreamError(Exception):
    def __init__(self, msg, status=None):
        super().__init__(msg)
        self.status = status


def open_upstream(url, api_key, raw_body, timeout=120):
    """One upstream attempt. Returns (conn, resp). Raises on transport errors."""
    u = urllib.parse.urlparse(url)
    https = u.scheme == "https"
    conn_cls = http.client.HTTPSConnection if https else http.client.HTTPConnection
    kwargs = {"timeout": timeout}
    if https:
        kwargs["context"] = SSL_CONTEXT
    conn = conn_cls(u.hostname, u.port or (443 if https else 80), **kwargs)
    path = u.path + ("?" + u.query if u.query else "")
    conn.request(
        "POST",
        path,
        body=raw_body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "X-Title": "idem-proxy",
            "Accept-Encoding": "identity",
        },
    )
    return conn, conn.getresponse()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "idem-poc"

    def log_message(self, *a):  # quiet
        pass

    # -- control plane -------------------------------------------------------
    def _json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/_stats":
            self._json(200, {"stats": STATS, "faults": FAULTS})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length)

        if self.path == "/_fault":
            spec = json.loads(raw or b"{}")
            with FAULT_LOCK:
                FAULTS[spec["key"]] = {
                    "mode": spec.get("mode", "after_response"),
                    "at_bytes": int(spec.get("at_bytes", 120)),
                    "armed": True,
                }
            self._json(200, {"armed": spec["key"]})
            return

        if self.path != "/v1/chat/completions":
            self._json(404, {"error": "only /v1/chat/completions is proxied"})
            return

        key = self.headers.get("Idempotency-Key")
        if not key:
            # No key = no guarantee. Pass through, bill as normal.
            self._passthrough(raw)
            return

        try:
            body = json.loads(raw)
        except json.JSONDecodeError:
            self._json(400, {"error": "invalid json"})
            return
        stream = bool(body.get("stream"))
        fingerprint = Ledger.__name__ and __import__("hashlib").sha256(raw).hexdigest()

        try:
            outcome, row = self.server.ledger.claim(key, fingerprint)
        except IdempotencyConflict as e:
            self._json(409, {"error": "idempotency_conflict", "message": str(e)})
            return

        if outcome == "replay":
            bump("replays")
            self._serve_stored(key, stream, replayed=True)
            return
        if outcome == "join":
            bump("joins")
            try:
                self.server.ledger.wait_done(key)
            except Exception as e:  # noqa: BLE001
                self._json(504, {"error": "join_timeout", "message": str(e)})
                return
            self._serve_stored(key, stream, replayed=True)
            return

        self._own(key, raw, stream)

    # -- the guarantee path --------------------------------------------------
    def _own(self, key, raw, stream):
        ledger = self.server.ledger
        fault = None
        with FAULT_LOCK:
            f = FAULTS.get(key)
            if f and f["armed"]:
                fault = dict(f)
                f["armed"] = False  # fire once

        last_err = None
        for n, url in enumerate(self.server.upstreams, start=1):
            att = ledger.start_attempt(key, n, url)
            try:
                bump("upstream_calls")
                conn, resp = open_upstream(url, self.server.api_key, raw)
            except Exception as e:  # noqa: BLE001 - transport failure = real failover
                last_err = f"{type(e).__name__}: {e}"
                ledger.fail_attempt(att, last_err)
                continue

            if resp.status != 200:
                err_body = resp.read()[:300].decode(errors="replace")
                conn.close()
                last_err = f"upstream {resp.status}: {err_body}"
                ledger.fail_attempt(att, last_err)
                continue

            if stream:
                self._pump_stream(key, att, conn, resp, fault)
                return

            body = resp.read()
            conn.close()
            ledger.finish_attempt(att, json.loads(body))
            ledger.commit_raw(key, body)

            if fault and fault["mode"] == "after_response":
                bump("cuts")
                hard_close(self.connection)
                self.close_connection = True
                return

            self._send_bytes(body, content_type="application/json", replayed=False)
            return

        self._json(502, {"error": "all_upstreams_failed", "message": last_err})

    def _pump_stream(self, key, att, conn, resp, fault):
        """Forward SSE line by line; optionally sever the client mid-stream."""
        ledger = self.server.ledger
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        buffered = bytearray()
        cut = False
        try:
            for line in resp:
                buffered.extend(line)
                if (
                    not cut
                    and fault
                    and fault["mode"] == "mid_stream"
                    and len(buffered) >= fault["at_bytes"]
                ):
                    cut = True
                    bump("cuts")
                    hard_close(self.connection)  # client is gone; keep draining
                    continue
                if cut:
                    continue
                try:
                    self.wfile.write(line)
                    self.wfile.flush()
                except OSError:
                    cut = True  # client vanished; keep buffering to commit
            ledger.finish_attempt(
                att, {"model": self._model_from_sse(buffered), "usage": {}}
            )
            ledger.commit_raw(key, bytes(buffered))
        finally:
            try:
                conn.close()
            except OSError:
                pass

    @staticmethod
    def _model_from_sse(buf: bytes) -> str:
        for line in bytes(buf).splitlines():
            if line.startswith(b"data:"):
                try:
                    d = json.loads(line[5:].strip())
                except Exception:  # noqa: BLE001
                    continue
                if d.get("model"):
                    return d["model"]
        return ""

    # -- replay --------------------------------------------------------------
    def _serve_stored(self, key, stream, replayed):
        raw = self.server.ledger.raw_for(key)
        if raw is None:
            self._json(500, {"error": "stored_body_missing"})
            return
        if stream:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.send_header("X-Idem-Replayed", "true")
            self.end_headers()
            self.close_connection = True
            for chunk in raw.split(b"\n\n"):
                if not chunk.strip():
                    continue
                self.wfile.write(chunk + b"\n\n")
                self.wfile.flush()
            return
        self._send_bytes(raw, content_type="application/json", replayed=replayed)

    def _send_bytes(self, body: bytes, content_type: str, replayed: bool):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if replayed:
            self.send_header("X-Idem-Replayed", "true")
        self.end_headers()
        self.wfile.write(body)

    # -- no key: plain pass-through ------------------------------------------
    def _passthrough(self, raw):
        try:
            bump("upstream_calls")
            conn, resp = open_upstream(self.server.upstreams[-1], self.server.api_key, raw)
            body = resp.read()
            conn.close()
            if resp.status != 200:
                self._json(resp.status, {"error": body[:300].decode(errors="replace")})
                return
            self._send_bytes(body, "application/json", replayed=False)
        except Exception as e:  # noqa: BLE001
            self._json(502, {"error": str(e)})


class Proxy(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, ledger, api_key, upstreams):
        super().__init__(addr, Handler)
        self.ledger = ledger
        self.api_key = api_key
        self.upstreams = upstreams


def make_proxy(db_path=DB_PATH, upstreams=None, port=8787, api_key=None):
    ledger = Ledger(db_path)
    return Proxy(
        ("127.0.0.1", port),
        ledger,
        api_key or load_key(),
        upstreams or [NEXUS],
    )


if __name__ == "__main__":
    srv = make_proxy()
    print(f"idem proxy on http://127.0.0.1:{srv.server_address[1]}  -> {NEXUS}")
    srv.serve_forever()
