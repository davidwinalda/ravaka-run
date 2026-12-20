"""Ravaka Run behind FastAPI — the browser only ever receives verified results.

    pip install fastapi uvicorn
    RAVAKA_URL=http://localhost:8090 uvicorn fastapi_app:app --port 3040
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "packages", "sdk-python"))

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from ravaka_run import RavakaError, create_client, step_key

app = FastAPI(title="refunds")
ai = create_client(os.environ.get("RAVAKA_URL", "http://localhost:8080"))


@app.post("/refunds")
def decide_refund(body: dict):
    ticket_id = body.get("ticket_id", "unknown")
    try:
        run = ai.run(
            "customer.refund",
            params={
                "contract_version": 1,
                "mode": body.get("mode", "fixture"),
                "input": {"text": body.get("text", "")},
                "trusted": body.get("trusted", {}),
            },
            idempotency_key=step_key(f"ticket-{ticket_id}", "decide"),
        )
    except RavakaError as e:
        return JSONResponse({"error": {"code": e.code, "message": str(e)}}, status_code(e))

    if run["status"] == "verified":
        return {"decision": run["result"], "attempts": run["attempt_count"], "explanation": ai.explain(run)}

    code = (run.get("failure") or {}).get("code")
    status = 409 if code == "authorization_denied" else 402 if code == "budget_exceeded" else 422
    return JSONResponse({"error": run["failure"], "explanation": ai.explain(run)}, status_code=status)


def status_code(e: RavakaError) -> int:
    return e.status if e.status >= 400 else 502


@app.get("/healthz")
def healthz():
    return {"ok": True}
