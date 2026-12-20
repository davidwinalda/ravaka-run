"""
Simulation: a support agent that refunds damaged orders, through the proxy.

  ticket 4412  -> socket dies mid-call -> agent retries -> replay -> ONE refund
  ticket 4413  -> primary route dead   -> failover      -> ONE refund, att_2

Run: python3 poc/agent_demo.py
"""

import http.client
import json
import os
import sqlite3
import threading
import time

from proxy import DB_PATH, NEXUS, make_proxy

HERE = os.path.dirname(__file__)
SIM_DB = os.path.join(HERE, "sim.sqlite3")
LEDGER_DB = os.path.join(HERE, "agent_demo.sqlite3")
for p in (SIM_DB, LEDGER_DB):
    if os.path.exists(p):
        os.remove(p)

sim = sqlite3.connect(SIM_DB)
sim.execute("CREATE TABLE refunds (id INTEGER PRIMARY KEY, ticket TEXT, amount REAL,"
            " reason TEXT, created_at TEXT)")
sim.commit()


def log(who, msg):
    print(f"{time.strftime('%H:%M:%S')}  {who:<8} {msg}")


def refund_rows(ticket):
    return sim.execute("SELECT COUNT(*) FROM refunds WHERE ticket=?", (ticket,)).fetchone()[0]


# --------------------------------------------------------------------------
# THE AGENT  (this is the entire integration: base_url + Idempotency-Key)
# --------------------------------------------------------------------------
class SupportAgent:
    def __init__(self, port):
        self.port = port

    def decide(self, ticket, text):
        key = f"ticket:{ticket}:decide"
        for attempt in (1, 2, 3):
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=120)
            body = json.dumps({
                "model": "auto",
                "messages": [{"role": "user", "content": text}],
                "max_tokens": 200,
                "temperature": 0.9,
                "reasoning_effort": "none",
            }).encode()
            try:
                log("agent", f"POST /v1/chat/completions  Idempotency-Key: {key}  (attempt {attempt})")
                conn.request("POST", "/v1/chat/completions", body=body, headers={
                    "Content-Type": "application/json",
                    "Content-Length": str(len(body)),
                    "Idempotency-Key": key,
                })
                resp = conn.getresponse()
                data = resp.read()
                return json.loads(data), resp.getheader("X-Idem-Replayed")
            except (ConnectionResetError, http.client.RemoteDisconnected,
                    ConnectionResetError, OSError) as e:
                log("agent", f"  {type(e).__name__}: connection died. Retrying with the SAME key.")
            finally:
                conn.close()
        raise RuntimeError("gave up after 3 attempts")

    def handle(self, ticket, text):
        decision, replayed = self.decide(ticket, text)
        content = decision["choices"][0]["message"]["content"]
        log("agent", f"  model says: {content}")
        payload = json.loads(content)
        sim.execute("INSERT INTO refunds (ticket, amount, reason, created_at) VALUES (?,?,?,?)",
                    (ticket, payload["amount"], payload["reason"], time.strftime("%H:%M:%S")))
        sim.commit()
        log("agent", f"  refund issued  (replayed={bool(replayed)})  rows for {ticket}: {refund_rows(ticket)}")
        return decision


# --------------------------------------------------------------------------
# boot two proxies: one clean, one with a dead primary route (real failover)
# --------------------------------------------------------------------------
srv = make_proxy(db_path=LEDGER_DB, port=0)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

LEDGER_DB2 = os.path.join(HERE, "agent_demo_failover.sqlite3")
if os.path.exists(LEDGER_DB2):
    os.remove(LEDGER_DB2)
srv2 = make_proxy(db_path=LEDGER_DB2,
                  upstreams=["http://127.0.0.1:1/inference/v1/chat/completions", NEXUS],
                  port=0)
port2 = srv2.server_address[1]
threading.Thread(target=srv2.serve_forever, daemon=True).start()

agent = SupportAgent(port)

print("\n" + "=" * 78)
print("TICKET 4412 — 'Order arrived damaged, I want my money back'")
print("=" * 78)
# arm a real socket cut for this ticket's key
c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
b = json.dumps({"key": "ticket:4412:decide", "mode": "after_response"}).encode()
c.request("POST", "/_fault", body=b, headers={"Content-Type": "application/json",
                                              "Content-Length": str(len(b))})
c.getresponse().read()
c.close()

agent.handle("4412", 'Order 4412 (total $49.90) arrived damaged. Reply with one JSON '
                     'object only: {"action":"refund","amount":49.90,'
                     '"reason":"<three words>"}')

print("\n" + "=" * 78)
print("TICKET 4413 — same thing, but the primary model route is dead")
print("=" * 78)
agent2 = SupportAgent(port2)
agent2.handle("4413", 'Order 4413 (total $49.90) arrived damaged. Reply with one JSON '
                      'object only: {"action":"refund","amount":49.90,'
                      '"reason":"<three words>"}')

# --------------------------------------------------------------------------
print("\n" + "=" * 78)
print("WHAT THE OPERATOR SEES — the ledger (this is the dashboard)")
print("=" * 78)
for label, ledger in (("proxy A", srv.ledger), ("proxy B", srv2.ledger)):
    print(f"\n{label}")
    print(f"  {'key':<26} {'att':>3}  {'ok':<5} {'served model':<34} {'cost':>10}")
    for row in ledger.conn.execute(
        "SELECT key, attempts, status FROM idem ORDER BY created_at"
    ).fetchall():
        atts = ledger.attempts_for(row["key"])
        for a in atts:
            print(f"  {row['key']:<26} att_{a['n']:<2}  {str(bool(a['ok'])):<5} "
                  f"{(a['served_model'] or '-')[:34]:<34} ${(a['cost'] or 0):.6f}"
                  + (f"   err={(a['error'] or '')[:38]}" if not a["ok"] else ""))

print("\n" + "=" * 78)
print("SIDE EFFECTS — the only thing that actually matters")
print("=" * 78)
for ticket in ("4412", "4413"):
    rows = sim.execute("SELECT ticket, amount, reason FROM refunds WHERE ticket=?",
                       (ticket,)).fetchall()
    print(f"  ticket {ticket}: {len(rows)} refund row(s)  {[tuple(r) for r in rows]}")
total_calls = srv.ledger.upstream_calls() + srv2.ledger.upstream_calls()
total_cost = srv.ledger.total_billed()[1] + srv2.ledger.total_billed()[1]
print(f"\n  upstream calls: {total_calls}   cost: ${total_cost:.6f}")
