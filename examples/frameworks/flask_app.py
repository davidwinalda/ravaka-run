"""Ravaka Run behind Flask.

    pip install flask
    RAVAKA_URL=http://localhost:8090 python3 flask_app.py
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "packages", "sdk-python"))

from flask import Flask, jsonify, request

from ravaka_run import RavakaError, create_client, step_key

app = Flask(__name__)
ai = create_client(os.environ.get("RAVAKA_URL", "http://localhost:8080"))


@app.post("/refunds")
def decide_refund():
    body = request.get_json(silent=True) or {}
    try:
        run = ai.run(
            "customer.refund",
            params={
                "contract_version": 1,
                "mode": body.get("mode", "fixture"),
                "input": {"text": body.get("text", "")},
                "trusted": body.get("trusted", {}),
            },
            idempotency_key=step_key(f"ticket-{body.get('ticket_id', 'unknown')}", "decide"),
        )
    except RavakaError as e:
        return jsonify({"error": {"code": e.code, "message": str(e)}}), e.status if e.status >= 400 else 502

    if run["status"] == "verified":
        return jsonify({"decision": run["result"], "attempts": run["attempt_count"],
                        "explanation": ai.explain(run)})

    code = (run.get("failure") or {}).get("code")
    status = 409 if code == "authorization_denied" else 402 if code == "budget_exceeded" else 422
    return jsonify({"error": run["failure"], "explanation": ai.explain(run)}), status


if __name__ == "__main__":
    app.run(port=3041)
