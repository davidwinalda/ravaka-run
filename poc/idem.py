"""
Proof of concept: idempotent inference on top of Fireworks Nexus.

Contract being tested:
  1. same key -> same bytes, forever (replayed, 0 tokens billed)
  2. concurrent duplicate keys -> ONE upstream call (in-flight join)
  3. failover is a new attempt, recorded with the served model (never silent)
  4. same key + different request -> conflict, not a wrong answer
  5. replaying a suite costs $0 -> deterministic evals
"""

import hashlib
import json
import os
import sqlite3
import ssl
import threading
import time
import urllib.error
import urllib.request

try:
    import certifi

    SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
except ImportError:  # pragma: no cover
    SSL_CONTEXT = ssl.create_default_context()

BASE_URL = os.environ.get(
    "FIREWORKS_BASE_URL", "https://api.fireworks.ai/inference/v1/chat/completions"
)
def load_key() -> str:
    key = os.environ.get("FIREWORKS_API_KEY", "")
    if not key:
        raise SystemExit("set FIREWORKS_API_KEY to run this experiment")
    return key


class IdempotencyConflict(Exception):
    """Same key, different request. Refuse rather than answer the wrong question."""


class InFlightTimeout(Exception):
    pass


SCHEMA = """
CREATE TABLE IF NOT EXISTS idem (
  key          TEXT PRIMARY KEY,
  status       TEXT NOT NULL,          -- 'inflight' | 'done'
  fingerprint  TEXT NOT NULL,
  response     TEXT,
  raw          BLOB,
  attempts     INTEGER NOT NULL DEFAULT 0,
  created_at   REAL NOT NULL,
  done_at      REAL
);
CREATE TABLE IF NOT EXISTS attempts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  key           TEXT NOT NULL,
  n             INTEGER NOT NULL,
  model         TEXT NOT NULL,
  ok            INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  served_model  TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  cost          REAL,
  created_at    REAL NOT NULL
);
"""


class Ledger:
    """One SQLite file. The guarantee lives here, not in the client."""

    def __init__(self, path: str):
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        self._lock = threading.RLock()

    # -- claim / replay / join -------------------------------------------------
    def claim(self, key: str, fingerprint: str):
        """Atomically take ownership of `key`.

        Returns ("claimed", None) for the one caller that must call upstream,
        ("replay", row) for a finished key, ("join", None) for a live duplicate.
        """
        with self._lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                row = self.conn.execute(
                    "SELECT * FROM idem WHERE key = ?", (key,)
                ).fetchone()
                if row is None:
                    self.conn.execute(
                        "INSERT INTO idem (key, status, fingerprint, created_at)"
                        " VALUES (?, 'inflight', ?, ?)",
                        (key, fingerprint, time.time()),
                    )
                    self.conn.execute("COMMIT")
                    return "claimed", None
                if row["fingerprint"] != fingerprint:
                    self.conn.execute("ROLLBACK")
                    raise IdempotencyConflict(
                        f"key {key!r} already used with a different request body"
                    )
                self.conn.execute("COMMIT")
                if row["status"] == "done":
                    return "replay", row
                return "join", None
            except IdempotencyConflict:
                raise
            except Exception:
                self.conn.execute("ROLLBACK")
                raise

    def wait_done(self, key: str, timeout: float = 120.0):
        """Join an in-flight call: block until the owner commits the result."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self._lock:
                row = self.conn.execute(
                    "SELECT * FROM idem WHERE key = ?", (key,)
                ).fetchone()
            if row and row["status"] == "done":
                return row
            time.sleep(0.05)
        raise InFlightTimeout(f"key {key!r} still inflight after {timeout}s")

    # -- attempts -------------------------------------------------------------
    def start_attempt(self, key: str, n: int, model: str) -> int:
        with self._lock:
            cur = self.conn.execute(
                "INSERT INTO attempts (key, n, model, created_at) VALUES (?,?,?,?)",
                (key, n, model, time.time()),
            )
            self.conn.execute("UPDATE idem SET attempts = ? WHERE key = ?", (n, key))
            return cur.lastrowid

    def finish_attempt(self, attempt_id: int, resp: dict):
        usage = resp.get("usage") or {}
        with self._lock:
            self.conn.execute(
                "UPDATE attempts SET ok=1, served_model=?, prompt_tokens=?,"
                " completion_tokens=?, cost=? WHERE id=?",
                (
                    resp.get("model"),
                    usage.get("prompt_tokens", 0),
                    usage.get("completion_tokens", 0),
                    (usage.get("cost") or 0.0),
                    attempt_id,
                ),
            )

    def fail_attempt(self, attempt_id: int, err: str):
        with self._lock:
            self.conn.execute(
                "UPDATE attempts SET ok=0, error=? WHERE id=?", (err[:300], attempt_id)
            )

    def commit(self, key: str, resp: dict):
        with self._lock:
            self.conn.execute(
                "UPDATE idem SET status='done', response=?, done_at=? WHERE key=?",
                (json.dumps(resp, sort_keys=True), time.time(), key),
            )

    def commit_raw(self, key: str, raw: bytes):
        """Store the upstream body verbatim (streams included) for byte-exact replay."""
        with self._lock:
            self.conn.execute(
                "UPDATE idem SET status='done', raw=?, done_at=? WHERE key=?",
                (raw, time.time(), key),
            )

    def raw_for(self, key: str):
        with self._lock:
            row = self.conn.execute(
                "SELECT raw FROM idem WHERE key = ?", (key,)
            ).fetchone()
        return row["raw"] if row else None

    def attempts_for(self, key: str):
        with self._lock:
            return self.conn.execute(
                "SELECT * FROM attempts WHERE key = ? ORDER BY n", (key,)
            ).fetchall()

    def total_billed(self, key: str = None):
        q = "SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(prompt_tokens+completion_tokens),0) t FROM attempts WHERE ok=1"
        args = ()
        if key:
            q += " AND key = ?"
            args = (key,)
        with self._lock:
            row = self.conn.execute(q, args).fetchone()
        return row["t"], row["c"]

    def upstream_calls(self, key: str = None) -> int:
        q = "SELECT COUNT(*) n FROM attempts"
        args = ()
        if key:
            q += " WHERE key = ?"
            args = (key,)
        with self._lock:
            return self.conn.execute(q, args).fetchone()["n"]


def post_upstream(
    key: str,
    model: str,
    messages,
    max_tokens: int,
    temperature: float,
    reasoning_effort: str = "none",
):
    payload = {
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    }
    if reasoning_effort:
        payload["reasoning_effort"] = reasoning_effort
    body = json.dumps(payload).encode()
    req = urllib.request.Request(
        BASE_URL,
        data=body,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "X-Title": "idem-poc",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=90, context=SSL_CONTEXT) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"upstream {e.code}: {e.read()[:200].decode(errors='replace')}") from e


class IdemClient:
    """The product surface: chat() with a key, plus the honest receipt."""

    def __init__(self, ledger: Ledger, api_key: str = None):
        self.ledger = ledger
        self.api_key = api_key or load_key()

    def chat(
        self,
        key: str,
        messages,
        models=("auto",),
        max_tokens: int = 64,
        temperature: float = 0.7,
        reasoning_effort: str = "none",
        max_retries: int = 2,
        drop_first_response: bool = False,
    ) -> dict:
        """drop_first_response simulates a socket dying after the server replied."""
        fp = hashlib.sha256(
            json.dumps(
                {"models": list(models), "messages": messages,
                 "max_tokens": max_tokens, "temperature": temperature,
                 "reasoning_effort": reasoning_effort},
                sort_keys=True,
            ).encode()
        ).hexdigest()

        outcome, row = self.ledger.claim(key, fp)
        if outcome == "replay":
            return self._receipt(json.loads(row["response"]), key, replayed=True)
        if outcome == "join":
            row = self.ledger.wait_done(key)
            return self._receipt(json.loads(row["response"]), key, replayed=True)

        # We own the key: exactly one caller gets here.
        last_err = None
        n = 0
        for model in models:
            for _ in range(1 + max_retries):
                n += 1
                att = self.ledger.start_attempt(key, n, model)
                try:
                    resp = post_upstream(
                        self.api_key, model, messages, max_tokens, temperature,
                        reasoning_effort,
                    )
                    if drop_first_response and n == 1:
                        raise ConnectionError(
                            "simulated socket drop after server replied"
                        )
                    self.ledger.finish_attempt(att, resp)
                    self.ledger.commit(key, resp)
                    return self._receipt(resp, key, replayed=False)
                except Exception as e:  # noqa: BLE001 - PoC
                    last_err = e
                    self.ledger.fail_attempt(att, str(e))
        raise RuntimeError(f"all {n} attempt(s) failed: {last_err}")

    def _receipt(self, resp: dict, key: str, replayed: bool) -> dict:
        attempts = self.ledger.attempts_for(key)
        ok = [a for a in attempts if a["ok"]]
        usage = resp.get("usage") or {}
        return {
            "object": resp,
            "text": resp["choices"][0]["message"].get("content", ""),
            "key": key,
            "replayed": replayed,
            "attempts": len(attempts),
            "attempt_id": f"att_{len(attempts)}",
            "served_model": (ok[-1]["served_model"] if ok else None),
            "billed_tokens": 0 if replayed else (usage.get("total_tokens", 0)),
            "billed_cost": 0.0 if replayed else float(usage.get("cost") or 0.0),
        }


def naive_chat(
    api_key: str, messages, model="auto", max_tokens=64, temperature=0.7,
    reasoning_effort: str = "none",
):
    """What everyone writes today: no key, just try/except and retry."""
    return post_upstream(
        api_key, model, messages, max_tokens, temperature, reasoning_effort
    )
