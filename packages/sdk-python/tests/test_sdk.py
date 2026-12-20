import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from ravaka_run import (
    Contract,
    Ravaka,
    RavakaError,
    RavakaTimeoutError,
    create_client,
    create_contract,
    create_policy,
    create_receipt,
    create_rule,
    step_key,
)


class FakeBackend:
    """Minimal scripted HTTP server — real requests, no network."""

    def __init__(self, handler):
        self.calls = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _handle(self):
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length else b""
                body = json.loads(raw) if raw else None
                entry = {"method": self.command, "path": self.path, "headers": dict(self.headers), "body": body}
                outer.calls.append(entry)
                status, payload = handler(entry, len(outer.calls))
                data = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = _handle

        self.server = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


VERIFIED = {
    "id": "run_1", "status": "verified", "contract_id": "invoice.extract", "contract_version": 1,
    "contract_hash": "abc", "mode": "fixture", "model": "m", "attempt_count": 2,
    "result": {"total": 11100000}, "failure": None,
    "usage": {"input_tokens": 10, "output_tokens": 20, "cost_microusd": 40, "cost_status": "estimated", "attempts": 2},
    "duration_ms": 12, "created_at": "2026-12-18T00:00:00Z",
}


class TestRavakaSdk(unittest.TestCase):
    def test_create_run_sends_idempotency_key_and_body(self):
        be = FakeBackend(lambda call, n: (202, {**VERIFIED, "status": "queued"}))
        try:
            ai = create_client(be.url, api_key="secret")
            ai.create_run(
                {"contract_id": "invoice.extract", "input": {"text": "x"}},
                idempotency_key="k-1",
            )
            c = be.calls[0]
            self.assertEqual(c["method"], "POST")
            self.assertEqual(c["path"], "/v1/runs")
            self.assertEqual(c["headers"]["Idempotency-Key"], "k-1")
            self.assertEqual(c["headers"]["Authorization"], "Bearer secret")
            self.assertEqual(c["body"], {"contract_id": "invoice.extract", "contract_version": 1, "input": {"text": "x"}})
        finally:
            be.close()

    def test_run_polls_until_terminal(self):
        def handler(call, n):
            if n == 1:
                return 202, {**VERIFIED, "status": "queued", "result": None}
            if n == 2:
                return 200, {**VERIFIED, "status": "running", "result": None}
            return 200, VERIFIED

        be = FakeBackend(handler)
        try:
            ai = Ravaka(be.url, poll_interval_ms=5)
            run = ai.run({"contract_id": "invoice.extract", "input": {}})
            self.assertEqual(run["status"], "verified")
            self.assertEqual(run["result"], {"total": 11100000})
            self.assertEqual(len(be.calls), 3)
        finally:
            be.close()

    def test_blocked_run_has_failure_and_no_result(self):
        blocked = {**VERIFIED, "status": "blocked", "result": None,
                   "failure": {"code": "authorization_denied", "message": "1 rule(s) failed",
                               "failed_rule_ids": ["within_remaining"]}}
        be = FakeBackend(lambda call, n: (200, blocked))
        try:
            ai = Ravaka(be.url, poll_interval_ms=5)
            run = ai.run({"contract_id": "customer.refund", "input": {}})
            self.assertEqual(run["status"], "blocked")
            self.assertIsNone(run["result"])
            self.assertEqual(run["failure"]["failed_rule_ids"], ["within_remaining"])
        finally:
            be.close()

    def test_conflict_raises_typed_error(self):
        be = FakeBackend(lambda call, n: (409, {"error": {"code": "IDEMPOTENCY_CONFLICT", "message": "same key, different body"}}))
        try:
            ai = Ravaka(be.url)
            with self.assertRaises(RavakaError) as ctx:
                ai.create_run({"contract_id": "c", "input": {}}, idempotency_key="dup")
            self.assertEqual(ctx.exception.status, 409)
            self.assertEqual(ctx.exception.code, "IDEMPOTENCY_CONFLICT")
        finally:
            be.close()

    def test_timeout_keeps_the_run_id(self):
        be = FakeBackend(lambda call, n: (200, {**VERIFIED, "status": "running", "result": None}))
        try:
            ai = Ravaka(be.url, poll_interval_ms=5)
            with self.assertRaises(RavakaTimeoutError) as ctx:
                ai.run({"contract_id": "c", "input": {}}, timeout_ms=40)
            self.assertEqual(ctx.exception.run_id, "run_1")
        finally:
            be.close()

    def test_create_contract_validates_locally(self):
        with self.assertRaises(ValueError) as ctx:
            create_contract(id="", version=0, task="", output_schema={}, rules=[{"id": "r", "kind": "cel"}])
        msg = str(ctx.exception)
        self.assertIn("id is required", msg)
        self.assertIn("version must be >= 1", msg)
        self.assertIn("task is required", msg)
        self.assertIn('rule "r" (cel) needs an expr', msg)

        c = create_contract(
            id="invoice.extract", version=1, task="Extract", output_schema={"type": "object"},
            rules=[create_rule.consistency("balanced_total", "output.total == output.subtotal + output.tax")],
            policy=create_policy(attempts=2, budget_usd=0.01),
        )
        self.assertIsInstance(c, Contract)
        self.assertEqual(c.key, "invoice.extract@1")
        self.assertEqual(c.policy["maxCostMicrousd"], 10000)
        self.assertEqual(c.rules[0]["class"], "consistency")

    def test_rule_helpers(self):
        self.assertEqual(create_rule.cel("a", "output.x > 0", "x")["class"], "source")
        self.assertEqual(create_rule.authorization("b", "output.amount <= trusted.limit")["kind"], "authorization")
        pf = create_rule.protected_facts("p", "rewrite", "trusted.protected", forbid_extra=["percent"])
        self.assertEqual(pf["params"], {"field": "rewrite", "tokens": "trusted.protected", "forbid_extra": ["percent"]})

    def test_contract_target_sends_id_and_version(self):
        be = FakeBackend(lambda call, n: (202, VERIFIED))
        try:
            ai = create_client(be.url)
            c = create_contract(id="invoice.extract", version=1, task="t", output_schema={"type": "object"})
            ai.run(c, params={"input": {"text": "x"}, "trusted": {"source": {}}})
            self.assertEqual(be.calls[0]["body"]["contract_id"], "invoice.extract")
            self.assertEqual(be.calls[0]["body"]["contract_version"], 1)
            self.assertEqual(be.calls[0]["body"]["trusted"], {"source": {}})
        finally:
            be.close()

    def test_contracts_endpoints(self):
        def handler(call, n):
            if call["method"] == "POST":
                return 201, {"id": "demo.echo", "version": 1, "hash": "abc", "created": True}
            return 200, {"contracts": [{"id": "demo.echo", "version": 1, "hash": "abc"}]}

        be = FakeBackend(handler)
        try:
            ai = Ravaka(be.url)
            c = create_contract(id="demo.echo", version=1, task="t", output_schema={"type": "object"})
            self.assertTrue(ai.create_contract(c)["created"])
            self.assertEqual(ai.list_contracts()["contracts"][0]["id"], "demo.echo")
        finally:
            be.close()

    def test_explain_and_receipt(self):
        ai = Ravaka("http://127.0.0.1:1")
        self.assertIn("verified after 2 attempts", ai.explain({**VERIFIED, "attempt_count": 2}))
        blocked = {**VERIFIED, "status": "blocked", "result": None, "attempt_count": 1,
                   "failure": {"code": "authorization_denied", "message": "1 rule(s) failed",
                               "failed_rule_ids": ["within_remaining"]}}
        line = ai.explain(blocked)
        self.assertTrue(line.startswith("blocked: "))
        self.assertIn("retrying cannot grant permission", line)
        self.assertIn("within_remaining", line)

        receipt = create_receipt(
            {**VERIFIED, "status": "verified", "attempt_count": 2},
            {"attempts": [{"served_model": "m-a", "reservation_microusd": 1200},
                          {"served_model": "m-b", "reservation_microusd": 1200}]},
        )
        self.assertEqual(receipt["served_models"], ["m-a", "m-b"])
        self.assertEqual(receipt["reserved_usd"], "$0.002400")
        self.assertEqual(receipt["cost_usd"], "$0.000040")

    def test_step_key(self):
        self.assertEqual(step_key("run_8f2", 3), "run:run_8f2:step:3")
        self.assertEqual(step_key("run_8f2", "decide"), "run:run_8f2:step:decide")

    def test_transport_failure_is_typed(self):
        ai = Ravaka("http://127.0.0.1:1")
        with self.assertRaises(RavakaError) as ctx:
            ai.get_run("run_1")
        self.assertEqual(ctx.exception.code, "TRANSPORT")


if __name__ == "__main__":
    unittest.main()
