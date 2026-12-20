# @ravakalabs/run

TypeScript SDK for **Ravaka Run** — contract-based execution for AI operations. Define what a
result must satisfy, verify every answer against trusted facts, recover when allowed, and block
permission or budget violations.

```bash
npm install @ravakalabs/run
```

```ts
import { createClient, createContract, createRule, createPolicy } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const Refund = createContract({
  id: "customer.refund", version: 1,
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
    createRule.authorization("within_remaining",
      "output.amount <= trusted.ledger.remaining_refundable",
      "Refund cannot exceed the remaining refundable balance"),
  ],
  policy: createPolicy({ attempts: 2, budgetUsd: 0.10, mode: "strict" }),
});

const run = await ai.run(Refund, { input: { text }, trusted: { order, ledger } });
if (run.status === "verified") use(run.result);
else console.error(ai.explain(run));
```

Primitives: `createClient`, `createContract`, `createRule.{cel,consistency,authorization,protectedFacts}`,
`createPolicy`, `createRunner`, `createReceipt`, `stepKey`, `ai.explain`, `waitForRun`, `cancelRun`.

Only `status === "verified"` carries a result. `authorization_denied` and `budget_exceeded` are
terminal — never retried. Full API: `GET /llms.txt` on a running server.

MIT © Ravaka
