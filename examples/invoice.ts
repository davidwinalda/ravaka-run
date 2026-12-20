// Read an invoice with a contract: the numbers must add up AND match the record.
import { createClient, createContract, createRule, createPolicy } from "../packages/sdk/dist/index.js";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080" });

const Invoice = createContract<{ invoice_id: string; subtotal: number; tax: number; total: number; currency: string }>({
  id: "invoice.extract",
  version: 1,
  task: "Extract the invoice fields exactly.",
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["invoice_id", "subtotal", "tax", "total", "currency"],
  },
  rules: [
    createRule.consistency("balanced_total", "output.total == output.subtotal + output.tax"),
    createRule.cel("source_total", "output.total == trusted.source.total"),
  ],
  policy: createPolicy({ attempts: 3, timeoutMs: 30_000, budgetUsd: 0.01, mode: "strict" }),
});

const run = await ai.run(
  Invoice,
  {
    input: { text: "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
    trusted: {
      source: { invoice_id: "INV-2026-001", subtotal: 10000000, tax: 1100000, total: 11100000, currency: "IDR" },
    },
    mode: "fixture",
  },
  { idempotencyKey: "example:invoice:1" },
);

if (run.status === "verified") {
  console.log("verified:", run.result);
  console.log(ai.explain(run));
} else {
  console.error(ai.explain(run));
  process.exitCode = 1;
}
