# ravaka-run

Python SDK for **Ravaka Run** — contract-based execution for AI operations.

```bash
pip install ravaka-run
```

```python
from ravaka_run import create_client, create_contract, create_rule, create_policy, step_key

ai = create_client("http://localhost:8080")

Refund = create_contract(
    id="customer.refund", version=1,
    task="Decide the refund for this order. Reply with one JSON object only.",
    output_schema={
        "type": "object", "additionalProperties": False,
        "required": ["action", "order_id", "amount", "reason"],
        "properties": {
            "action": {"type": "string", "enum": ["refund", "deny"]},
            "order_id": {"type": "string", "minLength": 1},
            "amount": {"type": "integer", "minimum": 0},
            "reason": {"type": "string", "minLength": 3},
        },
    },
    rules=[
        create_rule.authorization("within_remaining",
            "output.amount <= trusted.ledger.remaining_refundable",
            "Refund cannot exceed the remaining refundable balance"),
    ],
    policy=create_policy(attempts=2, budget_usd=0.10, mode="strict"),
)

run = ai.run(Refund, params={"input": {"text": text}, "trusted": {"order": order, "ledger": ledger}})
print(run["result"] if run["status"] == "verified" else ai.explain(run))
```

Same primitives as the TypeScript SDK, same wire API. Only `status == "verified"` carries a
result. Full API: `GET /llms.txt` on a running server.

MIT © Ravaka
