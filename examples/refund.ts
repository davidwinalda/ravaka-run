// A refund over the remaining balance is BLOCKED — one attempt, never retried.
import { createClient, createContract, createRule, createPolicy } from "../packages/sdk/dist/index.js";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080" });

const Refund = createContract<{ action: string; order_id: string; amount: number; reason: string }>({
  id: "customer.refund",
  version: 1,
  task: "Decide the refund for this order.",
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["action", "order_id", "amount", "reason"],
  },
  rules: [
    createRule.authorization("within_remaining", "output.amount <= trusted.ledger.remaining_refundable",
      "Refund cannot exceed the remaining refundable balance"),
  ],
  policy: createPolicy({ attempts: 2, budgetUsd: 0.01 }),
});

const run = await ai.run(Refund, {
  input: { text: "Customer asks for a refund on order ORD-1024" },
  trusted: {
    order: { id: "ORD-1024", paid: 500000, refund_window_open: true, approval_required_above: 500000, approval_present: false },
    ledger: { already_refunded: 200000, remaining_refundable: 300000, duplicate_refund: false },
  },
  mode: "fixture",
});

console.log(ai.explain(run));          // blocked: … retrying cannot grant permission
console.log("attempts:", run.attempt_count); // 1
if (run.status !== "verified") console.log(run.failure);
