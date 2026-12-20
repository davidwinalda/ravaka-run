---
name: ravaka-contracts
description: Build Ravaka Run contracts from a plain-language request. Use when a developer asks for a reliability check on an AI operation — validating an AI answer, protecting values in a rewrite, blocking an over-limit refund or unauthorised deployment, or capping inference spend — and wants it enforced without hand-writing the contract.
---

# Ravaka Run contracts

Ravaka Run is a contract-based execution layer for AI operations: you declare what
a result must satisfy, which trusted record to compare against, and what the
engine may do when the answer fails. It returns a verified result or a controlled
failure — never an unchecked one.

## The rule you must not break

Only a run with `status === "verified"` carries a `result`. Every other terminal
status (`failed`, `blocked`, `cancelled`) has `result: null` and a
`failure { code, message, failed_rule_ids }`. Never present a failed run's output
as an answer, and never invent a price or a model id.

## Build a contract from a sentence

Prefer `POST /v1/contracts/draft` — it validates the draft against the same parser
a submitted contract goes through:

```bash
curl -s -X POST $BASE/v1/contracts/draft \
  -H 'Content-Type: application/json' \
  -d '{"description":"A refund must never exceed what the customer can still get back"}'
```

Or compose it yourself from the primitives. One SDK per language — TypeScript
`@ravakalabs/run` (`npm install ./packages/sdk`), Python `ravaka_run`
(`pip install ./packages/sdk-python`), Go `packages/sdk-go` (not on npm/PyPI yet;
install from the repo). TypeScript below; Python and Go expose the same primitives:

```ts
import { createClient, createContract, createRule, createPolicy, createRunner } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const Refund = createContract({
  id: "customer.refund",
  version: 1,
  task: "Decide the refund for this order. Reply with one JSON object only.",
  outputSchema: {
    type: "object", additionalProperties: false,
    required: ["action", "order_id", "amount", "reason"],
    properties: {
      action: { type: "string", enum: ["refund", "deny"] },
      order_id: { type: "string", minLength: 1 },
      amount: { type: "integer", minimum: 0 },
      reason: { type: "string", minLength: 3 },
    },
  },
  rules: [
    // the same contract as fixtures/contracts/customer.refund.v1.json
    createRule.consistency("ledger_consistent",
      "trusted.ledger.remaining_refundable == trusted.order.paid - trusted.ledger.already_refunded"),
    createRule.authorization("within_remaining",
      "output.amount <= trusted.ledger.remaining_refundable",
      "Refund cannot exceed the remaining refundable balance"),
    // + order_owner, refund_window, no_duplicate_refund, required_approval
  ],
  policy: createPolicy({ attempts: 2, budgetUsd: 0.10, mode: "strict" }),
});

const run = await ai.run(Refund, {
  input: { text },
  trusted: { order, ledger },
});
if (run.status === "verified") use(run.result);
else console.error(ai.explain(run));
```

## Choosing a rule kind

| Need | Primitive | Kind | On failure |
|---|---|---|---|
| Value must match the source record | `createRule.cel` | `cel` + `class: "source"` | retry with feedback |
| Document invariant (arithmetic) | `createRule.consistency` | `cel` + `class: "consistency"` | escalate if the source matched (document is inconsistent) |
| Permission: money, deploy, access | `createRule.authorization` | `authorization` | **blocked, never retried** |
| Named values must survive a rewrite | `createRule.protectedFacts` | `protected_facts` | retry with feedback |

Rules are evaluated over `output`, `input` and `trusted`. `trusted` is loaded by
the server from your own system — never from the model. Without trusted facts the
engine fails closed. `trusted` is hidden from the model unless the contract lists it
in `context` (opt-in per contract).

## Policy

`createPolicy({ attempts, timeoutMs, budgetUsd, mode })` — human units.
`mode: "strict"` requires a pinned model with a known price (so `auto` is refused
before dispatch); `bounded_auto` reserves at the highest rate across the declared
candidate set; `best_effort` is an estimate, never a guarantee.

## Calling it

- `POST /v1/runs` with `Idempotency-Key` = the logical step, e.g.
  `run:{workflowId}:step:{n}` or `ticket:{id}:decide`. Reuse the key on retry.
- Poll `GET /v1/runs/{id}` until terminal. `GET /v1/runs/{id}/attempts` gives the
  evidence: `served_model`, `reservation_microusd`, `cost_microusd`, `checks[]`,
  `decision`.
- Branch on `failure.code`: `authorization_denied` and `budget_exceeded` are
  terminal — do not retry them. `rule_failed` / `schema_invalid` already retried
  inside the engine.

## When to check the docs instead of guessing

`GET /llms.txt` is the whole API in one plain-text file: endpoints, error codes,
run failure codes, primitives, the presets and this workflow. The web docs at
`/docs` cover the same ground, with `/docs/frameworks` for the framework recipes.
