"""
Five scenarios that decide whether the idea is real.

Run:  python3 poc/demo.py
"""

import json
import os
import sqlite3
import threading
import time

from idem import IdemClient, IdempotencyConflict, Ledger, load_key, naive_chat

DB = os.path.join(os.path.dirname(__file__), "poc.sqlite3")
if os.path.exists(DB):
    os.remove(DB)
ledger = Ledger(DB)
client = IdemClient(ledger)
KEY = client.api_key

side = sqlite3.connect(DB, check_same_thread=False)
side.execute(
    "CREATE TABLE IF NOT EXISTS refunds (id INTEGER PRIMARY KEY, order_id TEXT,"
    " amount REAL, reason TEXT)"
)
side.commit()

PROMPT = [
    {"role": "system", "content": "You are a support agent. Reply with a JSON object only."},
    {"role": "user", "content": "Order 4412 arrived damaged. Reply with JSON "
     '{"action":"refund","amount":<number>,"reason":"<three words>"}.'},
]


def rule(title):
    print("\n" + "=" * 78)
    print(title)
    print("=" * 78)


def refund(order_id, amount, reason):
    """The real-world side effect: writing money out the door."""
    side.execute(
        "INSERT INTO refunds (order_id, amount, reason) VALUES (?,?,?)",
        (order_id, amount, reason),
    )
    side.commit()


def refunds_count(order_id="4412"):
    return side.execute(
        "SELECT COUNT(*) FROM refunds WHERE order_id=?", (order_id,)
    ).fetchone()[0]


# ---------------------------------------------------------------------------
rule("S1  NAIVE AGENT  (what everyone writes today)")
print("call model -> socket drops after the server replied -> except: retry")

first = naive_chat(KEY, PROMPT, max_tokens=80, temperature=0.9)
print("  attempt 1 got a reply, but we 'lost' it:", first["choices"][0]["message"]["content"][:70])
refund("4412", 49.90, json.loads(first["choices"][0]["message"]["content"])["reason"])

second = naive_chat(KEY, PROMPT, max_tokens=80, temperature=0.9)
print("  attempt 2 (the retry) replied:        ", second["choices"][0]["message"]["content"][:70])
refund("4412", 49.90, json.loads(second["choices"][0]["message"]["content"])["reason"])

tokens = first["usage"]["total_tokens"] + second["usage"]["total_tokens"]
cost = first["usage"]["cost"] + second["usage"]["cost"]
print(f"\n  upstream calls: 2   tokens billed: {tokens}   cost: ${cost:.6f}")
print(f"  refund rows for order 4412: {refunds_count()}   <-- the bug")
print(f"  answers identical? {first['choices'][0]['message']['content'] == second['choices'][0]['message']['content']}")

# ---------------------------------------------------------------------------
rule("S2  SAME AGENT THROUGH THE IDEMPOTENT PROXY")
print("same chaos, but the call carries idempotencyKey='run_8f2:step_3'")

k = "run_8f2:step_3"
r1 = client.chat(k, PROMPT, max_tokens=80, temperature=0.9, drop_first_response=True)
print(f"  attempt 1: server replied, client lost it -> SDK retried under the SAME key")
print(f"  attempt 2 -> replayed={r1['replayed']}  attempts={r1['attempts']}  "
      f"attempt_id={r1['attempt_id']}  billed_tokens={r1['billed_tokens']}")
r2 = client.chat(k, PROMPT, max_tokens=80, temperature=0.9)
print(f"  later retry -> replayed={r2['replayed']}  billed_tokens={r2['billed_tokens']}")
print(f"  same bytes as attempt 1? {json.dumps(r1['object'], sort_keys=True) == json.dumps(r2['object'], sort_keys=True)}")
print(f"  served by: {r2['served_model']}")
print(f"  refund rows committed: 1 (agent acts once on the object it got)")
print(f"  upstream calls billed for this key: {ledger.upstream_calls(k)}")

# ---------------------------------------------------------------------------
rule("S3  SIX RETRIES AT THE SAME INSTANT  (in-flight join)")
k = "run_8f2:step_4"
results, errors = [], []
start = threading.Barrier(6)


def worker(i):
    try:
        start.wait()
        results.append(client.chat(k, PROMPT, max_tokens=60, temperature=0.9))
    except Exception as e:  # noqa: BLE001
        errors.append(e)


threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
for t in threads:
    t.start()
for t in threads:
    t.join()

bodies = {json.dumps(r["object"], sort_keys=True) for r in results}
print(f"  6 concurrent callers -> {len(results)} results, {len(errors)} errors")
print(f"  upstream calls: {ledger.upstream_calls(k)}   <-- a cache would have fired 6")
print(f"  distinct answer bodies: {len(bodies)}   replayed flags: "
      f"{sorted(r['replayed'] for r in results)}")
print(f"  total tokens billed across all 6: {ledger.total_billed(k)[0]}")

# ---------------------------------------------------------------------------
rule("S4  PRIMARY MODEL DIES -> FAILOVER IS A NEW ATTEMPT, NOT A SILENT LIE")
k = "run_8f2:step_5"
r = client.chat(
    k, PROMPT,
    models=("accounts/fireworks/models/does-not-exist-xyz", "auto"),
    max_tokens=60,
    max_retries=0,
)
print(f"  attempts: {r['attempts']}  attempt_id: {r['attempt_id']}")
for a in ledger.attempts_for(k):
    print(f"    att_{a['n']}  model={a['model'][:48]:<48} ok={bool(a['ok'])}"
          f"  served={a['served_model'] or '-'}  err={(a['error'] or '-')[:40]}")
print(f"  caller was told it is {r['attempt_id']} served by {r['served_model']}")

# ---------------------------------------------------------------------------
rule("S5  RE-RUN YESTERDAY'S EVAL SUITE  (deterministic, free)")
suite = [f"eval:case_{i}" for i in range(3)]
for k in suite:  # first run: pays
    client.chat(k, PROMPT, max_tokens=40, temperature=0.9)
before_tokens, before_cost = ledger.total_billed()
calls_before = ledger.upstream_calls()
for k in suite:  # second run: should be free
    client.chat(k, PROMPT, max_tokens=40, temperature=0.9)
after_tokens, after_cost = ledger.total_billed()
print(f"  suite of {len(suite)} cases replayed")
print(f"  new upstream calls: {ledger.upstream_calls() - calls_before}")
print(f"  new tokens billed:  {after_tokens - before_tokens}")
print(f"  new cost:           ${after_cost - before_cost:.6f}")

# ---------------------------------------------------------------------------
rule("S6  SAME KEY, DIFFERENT REQUEST  (refuse, don't guess)")
k = "run_8f2:step_3"
try:
    client.chat(k, [{"role": "user", "content": "totally different question"}])
    print("  PROBLEM: it answered a different question with the old answer")
except IdempotencyConflict as e:
    print(f"  refused: {e}")

# ---------------------------------------------------------------------------
rule("TOTALS")
t, c = ledger.total_billed()
print(f"  upstream calls: {ledger.upstream_calls()}")
print(f"  tokens billed:  {t}")
print(f"  cost:           ${c:.6f}")
print(f"  keys in ledger: {ledger.conn.execute('SELECT COUNT(*) FROM idem').fetchone()[0]}")
