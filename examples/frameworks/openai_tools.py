"""Expose a Ravaka Run contract as an OpenAI-style tool an agent can call.

The tool function is the whole integration: the agent never sees an unverified
answer, and gets a one-sentence explanation plus the receipt.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "packages", "sdk-python"))

from ravaka_run import create_client, create_receipt, step_key

ai = create_client(os.environ.get("RAVAKA_URL", "http://localhost:8080"))

REFUND_TOOL = {
    "type": "function",
    "function": {
        "name": "decide_refund",
        "description": "Decide a customer refund under the refund contract. Only a verified decision may be acted on.",
        "parameters": {
            "type": "object",
            "required": ["ticket_id", "text", "trusted"],
            "properties": {
                "ticket_id": {"type": "string"},
                "text": {"type": "string"},
                "trusted": {"type": "object", "description": "order + ledger facts from your system"},
                "mode": {"type": "string", "enum": ["fixture", "live"]},
            },
        },
    },
}


def decide_refund(ticket_id: str, text: str, trusted: dict, mode: str = "fixture") -> dict:
    run = ai.run(
        "customer.refund",
        params={"contract_version": 1, "mode": mode, "input": {"text": text}, "trusted": trusted},
        idempotency_key=step_key(f"ticket-{ticket_id}", "decide"),
    )
    trace = ai.get_attempts(run["id"])
    return {
        "ok": run["status"] == "verified",
        "decision": run["result"] if run["status"] == "verified" else None,
        "explanation": ai.explain(run),
        "receipt": create_receipt(run, trace),
    }
