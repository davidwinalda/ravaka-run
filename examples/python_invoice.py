# The same contract, from Python. Run against a live Ravaka Run server:
#   RAVAKA_URL=http://localhost:8090 python3 examples/python_invoice.py
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "packages", "sdk-python"))

from ravaka_run import create_client, create_contract, create_policy, create_rule, step_key

ai = create_client(os.environ.get("RAVAKA_URL", "http://localhost:8080"))

Invoice = create_contract(
    id="invoice.extract",
    version=1,
    task="Extract the invoice fields exactly. Return one JSON object only.",
    output_schema={
        "type": "object",
        "additionalProperties": False,
        "required": ["invoice_id", "subtotal", "tax", "total", "currency"],
        "properties": {
            "invoice_id": {"type": "string", "minLength": 1},
            "subtotal": {"type": "integer", "minimum": 0},
            "tax": {"type": "integer", "minimum": 0},
            "total": {"type": "integer", "minimum": 1},
            "currency": {"type": "string", "enum": ["IDR", "USD", "EUR"]},
        },
    },
    rules=[
        create_rule.consistency("balanced_total", "output.total == output.subtotal + output.tax"),
        create_rule.cel("source_total", "output.total == trusted.source.total"),
    ],
    policy=create_policy(attempts=3, timeout_ms=30_000, budget_usd=0.01, mode="strict"),
)

run = ai.run(
    Invoice,
    params={
        "input": {"text": "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR"},
        "trusted": {"source": {"invoice_id": "INV-2026-001", "subtotal": 10000000,
                               "tax": 1100000, "total": 11100000, "currency": "IDR"}},
        "mode": "live",
    },
    idempotency_key=step_key("py-example", 1),
)

if run["status"] == "verified":
    print("verified:", run["result"])
    print(ai.explain(run))
else:
    print(ai.explain(run))
    print(run["failure"])
    raise SystemExit(1)
