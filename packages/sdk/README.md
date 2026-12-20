# @ravakalabs/run

TypeScript SDK for **Ravaka Run** — contract-based execution for AI operations. Define what a
result must satisfy, verify every answer against trusted facts, recover when allowed, and block
permission or budget violations.

```bash
npm install @ravakalabs/run
```

Start a server (fixture mode, $0, no key — downloads the server binary once):

```bash
npx @ravakalabs/cli serve          # → http://localhost:8080
```

```ts
import { createClient, createContract, createRule, createPolicy } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const Refund = createContract({
  id: "refund.policy", version: 1,     // a fresh id — customer.refund@1 already exists on the server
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

// createContract() validates locally only — ai.run(Contract) sends contract_id + version,
// it does NOT upload the contract. Register it once before the first run:
await ai.contracts.create(Refund);     // POST /v1/contracts → 201 created · 409 CONTRACT_CONFLICT → bump version

const run = await ai.run(Refund, {
  input: { text },
  trusted: { order, ledger },
  mode: "live",                        // fixture mode replays scripted answers for the 11 built-in contracts only
});
if (run.status === "verified") use(run.result);
else console.error(ai.explain(run));
```

Primitives: `createClient`, `createContract`, `createRule.{cel,consistency,authorization,protectedFacts}`,
`createPolicy`, `createRunner`, `createReceipt`, `stepKey`, `ai.explain`, `waitForRun`, `cancelRun`,
`ai.contracts.create / get / list`.

Only `status === "verified"` carries a result. `authorization_denied` and `budget_exceeded` are
terminal — never retried. Full API: `GET /llms.txt` on a running server (`curl -s localhost:8080/llms.txt`).

MIT © Ravaka
