"""Use a contract as a LangChain tool (works with any framework that takes a
callable + docstring, including LangChain, LlamaIndex and the OpenAI Agents SDK).
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "packages", "sdk-python"))

from ravaka_run import create_client, step_key

ai = create_client(os.environ.get("RAVAKA_URL", "http://localhost:8080"))


def refund_decision(ticket_id: str, text: str, trusted: dict, mode: str = "fixture") -> dict:
    """Decide a customer refund. Returns {"ok", "decision", "explanation"}.

    Only act on the decision when ok is True — that means the contract verified it.
    """
    run = ai.run(
        "customer.refund",
        params={"contract_version": 1, "mode": mode, "input": {"text": text}, "trusted": trusted},
        idempotency_key=step_key(f"ticket-{ticket_id}", "decide"),
    )
    return {
        "ok": run["status"] == "verified",
        "decision": run["result"] if run["status"] == "verified" else None,
        "explanation": ai.explain(run),
    }


# With LangChain:
#   from langchain_core.tools import StructuredTool
#   tool = StructuredTool.from_function(refund_decision)
