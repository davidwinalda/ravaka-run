"""
Does the guarantee hold at the socket level?

  T1  real RST after the upstream replied   -> retry replays, 0 new upstream calls
  T2  real RST mid-stream (SSE)             -> retry replays the FULL stream
  T3  real transport failure (ECONNREFUSED) -> failover recorded as att_2
  T4  6 concurrent duplicates through HTTP  -> 1 upstream call

Run: python3 poc/proxy_test.py
"""

import http.client
import json
import os
import threading
import time

from idem import Ledger
from proxy import DB_PATH, NEXUS, make_proxy

PROMPT = {
    "model": "auto",
    "messages": [
        {"role": "user",
         "content": 'Order 4412 arrived damaged. Reply with one JSON object only: '
                    '{"action":"refund","amount":<number>,"reason":"<three words>"}'}
    ],
    "max_tokens": 200,
    "temperature": 0.9,
    "reasoning_effort": "none",
}


def rule(t):
    print("\n" + "=" * 78 + f"\n{t}\n" + "=" * 78)


def post(port, payload, key=None, timeout=120):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    body = json.dumps(payload).encode()
    headers = {"Content-Type": "application/json", "Content-Length": str(len(body))}
    if key:
        headers["Idempotency-Key"] = key
    conn.request("POST", "/v1/chat/completions", body=body, headers=headers)
    resp = conn.getresponse()
    data = resp.read()
    hdrs = dict(resp.getheaders())
    conn.close()
    return resp.status, data, hdrs


def arm(port, key, mode, at_bytes=120):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    b = json.dumps({"key": key, "mode": mode, "at_bytes": at_bytes}).encode()
    c.request("POST", "/_fault", body=b,
              headers={"Content-Type": "application/json", "Content-Length": str(len(b))})
    c.getresponse().read()
    c.close()


def stats(port):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    c.request("GET", "/_stats")
    d = json.loads(c.getresponse().read())
    c.close()
    return d["stats"]


def run(port, key, payload):
    """One client attempt. Returns ("ok", status, body) or ("reset", err, None)."""
    try:
        return ("ok", *post(port, payload, key=key))
    except (ConnectionResetError, http.client.RemoteDisconnected,
            http.client.IncompleteRead, BrokenPipeError, OSError) as e:
        return ("reset", type(e).__name__, None)


if os.path.exists(DB_PATH):
    os.remove(DB_PATH)

ledger = Ledger(DB_PATH)
srv = make_proxy(db_path=DB_PATH, port=0)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
print(f"proxy on 127.0.0.1:{port} -> {NEXUS}")

# ---------------------------------------------------------------- T1
rule("T1  REAL SOCKET CUT AFTER THE UPSTREAM REPLIED  (non-stream)")
key = "run_a:step_1"
arm(port, key, "after_response")
print("  client attempt 1 ...")
r = run(port, key, PROMPT)
print(f"  -> {r[0]} ({r[1] if r[0]=='reset' else r[1]})")
before = stats(port)["upstream_calls"]
print("  client retries with the same key ...")
status, data, hdrs = post(port, PROMPT, key=key)
after = stats(port)["upstream_calls"]
obj = json.loads(data)
print(f"  -> HTTP {status}  replayed={hdrs.get('X-Idem-Replayed')}  "
      f"new upstream calls={after - before}")
print(f"  answer: {obj['choices'][0]['message']['content'][:70]}")
print(f"  served by: {obj['model']}")
print("  attempts in ledger:")
for a in ledger.attempts_for(key):
    print(f"    att_{a['n']} ok={bool(a['ok'])} served={a['served_model']} "
          f"err={(a['error'] or '-')[:50]}")

# ---------------------------------------------------------------- T2
rule("T2  REAL SOCKET CUT MID-STREAM  (SSE, stream=true)")
key = "run_a:step_2"
arm(port, key, "mid_stream", at_bytes=400)
print("  client attempt 1 (streaming) ...")
got = 0
try:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
    body = json.dumps({**PROMPT, "stream": True}).encode()
    conn.request("POST", "/v1/chat/completions", body=body, headers={
        "Content-Type": "application/json", "Content-Length": str(len(body)),
        "Idempotency-Key": key})
    resp = conn.getresponse()
    while True:
        line = resp.readline()
        if not line:
            break
        got += len(line)
    print(f"  -> stream ended without error after {got} bytes (unexpected)")
except Exception as e:  # noqa: BLE001
    print(f"  -> {type(e).__name__} after {got} bytes  <-- client lost the stream")
print("  client retries with the same key ...")
before = stats(port)["upstream_calls"]
conn = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
body = json.dumps({**PROMPT, "stream": True}).encode()
conn.request("POST", "/v1/chat/completions", body=body, headers={
    "Content-Type": "application/json", "Content-Length": str(len(body)),
    "Idempotency-Key": key})
resp = conn.getresponse()
replayed_hdr = resp.getheader("X-Idem-Replayed")
chunks = []
while True:
    line = resp.readline()
    if not line:
        break
    chunks.append(line)
after = stats(port)["upstream_calls"]
text = b"".join(chunks).decode(errors="replace")
content = ""
for line in text.splitlines():
    if line.startswith("data:"):
        try:
            d = json.loads(line[5:].strip())
            content += d["choices"][0]["delta"].get("content") or ""
        except Exception:  # noqa: BLE001
            pass
print(f"  -> replayed={replayed_hdr}  bytes={len(text)}  new upstream calls={after - before}")
print(f"  reassembled answer: {content[:80]!r}")

# ---------------------------------------------------------------- T3
rule("T3  REAL TRANSPORT FAILURE -> FAILOVER  (dead route, then Nexus)")
srv2 = make_proxy(
    db_path=os.path.join(os.path.dirname(DB_PATH), "proxy_failover.sqlite3"),
    upstreams=["http://127.0.0.1:1/inference/v1/chat/completions", NEXUS],
    port=0,
)
if os.path.exists(srv2.ledger.conn.execute("PRAGMA database_list").fetchone()[2]):
    pass
port2 = srv2.server_address[1]
threading.Thread(target=srv2.serve_forever, daemon=True).start()
key = "run_b:step_1"
status, data, hdrs = post(port2, PROMPT, key=key)
obj = json.loads(data)
print(f"  -> HTTP {status}  served by: {obj['model']}")
print("  attempts in ledger:")
for a in srv2.ledger.attempts_for(key):
    print(f"    att_{a['n']} model={a['model'][:46]:<46} ok={bool(a['ok'])} "
          f"served={a['served_model'] or '-'} err={(a['error'] or '-')[:44]}")

# ---------------------------------------------------------------- T4
rule("T4  SIX CONCURRENT DUPLICATES THROUGH HTTP  (in-flight join)")
key = "run_c:step_1"
before = stats(port)["upstream_calls"]
out = []
barrier = threading.Barrier(6)


def worker():
    barrier.wait()
    try:
        out.append(post(port, PROMPT if False else PROMPT, key=key))
    except Exception as e:  # noqa: BLE001
        out.append(("err", str(e), {}))


ts = [threading.Thread(target=worker) for _ in range(6)]
for t in ts:
    t.start()
for t in ts:
    t.join()
after = stats(port)["upstream_calls"]
bodies = {b for _, b, _ in out}
print(f"  6 clients -> {len(out)} responses, {len(bodies)} distinct body, "
      f"new upstream calls={after - before}")
print(f"  replayed headers: {sorted(h.get('X-Idem-Replayed', 'no') for _, _, h in out)}")

# ---------------------------------------------------------------- totals
rule("TOTALS")
print(f"  stats: {stats(port)}")
print(f"  upstream calls across both proxies: "
      f"{stats(port)['upstream_calls'] + 2}")
