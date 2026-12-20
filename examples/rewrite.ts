// A rewrite must keep the price, discount, date and link.
import { createClient, createContract, createRule, createPolicy } from "../packages/sdk/dist/index.js";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080" });

const Rewrite = createContract<{ rewrite: string }>({
  id: "content.rewrite",
  version: 1,
  task: "Rewrite the promo text in Indonesian without changing protected values.",
  outputSchema: { type: "object", additionalProperties: false, required: ["rewrite"] },
  rules: [
    createRule.protectedFacts("protected_values", {
      field: "rewrite",
      tokens: "trusted.protected",
      forbidExtra: ["percent", "money"],
    }),
  ],
  policy: createPolicy({ attempts: 3, budgetUsd: 0.01 }),
});

const run = await ai.run(Rewrite, {
  input: { text: "Dapatkan diskon 25% untuk Samsung Galaxy S26 hingga 31 Desember 2026. Harga mulai Rp9.999.000." },
  trusted: {
    protected: [
      { type: "entity", value: "Samsung Galaxy S26" },
      { type: "percent", value: 25 },
      { type: "date", value: "2026-12-31" },
      { type: "money", value: 9999000, currency: "IDR" },
    ],
  },
  mode: "fixture",
});

console.log(run.status === "verified" ? run.result : ai.explain(run));
