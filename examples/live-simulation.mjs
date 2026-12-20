// Live simulation — real requests against a running Ravaka Run server with
// live inference enabled. No fixtures, no scripted answers.
//
//   ENABLE_LIVE=true ... go run ./cmd/server        # backend on :8090
//   RAVAKA_URL=http://localhost:8090 node examples/live-simulation.mjs
//
// Four scenarios, each one a real model call:
//   1  hard invoices        the model must sum 10-14 line items; watch reject → retry → recover
//   2  frozen ledger        the model proposes a refund; a permission rule blocks it
//   3  inconsistent invoice printed numbers cannot all be true; escalate, no retry
//   4  tight budget         attempts consume the cap; the next one is never dispatched

import {
  createClient,
  createContract,
  createRule,
  createPolicy,
  createReceipt,
  stepKey,
} from "../packages/sdk/dist/index.js";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8090" });
const usd = (m) => (m === null || m === undefined ? "—" : `$${(m / 1_000_000).toFixed(6)}`);
const line = (s = "") => console.log(s);
const rule = (t) => line(`\n${"─".repeat(78)}\n${t}\n${"─".repeat(78)}`);

// --------------------------------------------------------------------- data

function money(v, cur) {
  const s = String(v);
  const dots = s.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return cur === "IDR" ? `Rp${dots}` : `$${(v / 100).toFixed(2)}`;
}

function invoice({ items, cur = "IDR", rate = 11, printSubtotal = false, breakTotal = false, id = "INV-2026-001" }) {
  const amounts = Array.from({ length: items }, (_, i) => (7 + ((i * 37) % 9)) * 137000);
  const subtotal = amounts.reduce((a, b) => a + b, 0);
  const tax = Math.round((subtotal * rate) / 100);
  const total = subtotal + tax + (breakTotal ? 1000 : 0);
  const names = ["Consulting", "Support retainer", "Implementation", "License", "Training", "Hosting",
    "Migration", "Audit", "Onboarding", "Priority support", "Backup", "Monitoring"];
  const rows = amounts.map((a, i) => `${String(i + 1).padStart(2)}. ${names[i % names.length].padEnd(18)} ${money(a, cur)}`);
  const text = [
    "PT Nusantara Digital", `Invoice ${id}`, "Date: 2026-11-03", "", "Items:", ...rows, "",
    ...(printSubtotal ? [`Subtotal           ${money(subtotal, cur)}`] : []),
    `Tax rate: ${rate}%`,
    ...(printSubtotal ? [`Tax (${rate}%)          ${money(tax, cur)}`, `Total              ${money(total, cur)}`] : []),
    "Subtotal, tax and total are not printed on this invoice.", "",
    "PO: PO-2026-551", `Previous balance: ${money(0, cur)}`,
  ].join("\n");
  const truth = { invoice_id: id, subtotal, tax, total, currency: cur };
  return { text, truth };
}

async function attemptsOf(runId) {
  const t = await ai.getAttempts(runId);
  return t;
}

function printAttempts(trace) {
  for (const a of trace.attempts) {
    const failed = a.checks.filter((c) => c.state !== "passed").map((c) => c.rule_id);
    line(
      `   att_${a.attempt}  ${a.status.padEnd(8)}  served ${(a.served_model ?? "—").split("/").pop().padEnd(34)}` +
        `  reserved ${usd(a.reservation_microusd)} · cost ${usd(a.cost_microusd)} ${a.cost_status}  decision ${a.decision ?? "—"}` +
        (failed.length ? `  failed: ${failed.join(", ")}` : ""),
    );
    if (a.output_preview) line(`           model said: ${a.output_preview.slice(0, 150)}`);
  }
}

// ------------------------------------------------------------------ scenario 1

async function scenarioHardInvoices() {
  rule("1 · HARD INVOICES — the model must add up 10–14 line items itself");
  const cases = [
    { items: 10, rate: 11 },
    { items: 12, rate: 11 },
    { items: 14, rate: 11 },
    { items: 12, rate: 8, cur: "IDR" },
    { items: 13, rate: 11 },
    { items: 11, rate: 11 },
  ];
  let firstTry = 0, recovered = 0, escalated = 0, failed = 0, wrongReleased = 0, cost = 0;

  for (let i = 0; i < cases.length; i++) {
    const { text, truth } = invoice({ ...cases[i], id: `INV-2026-${100 + i}` });
    const run = await ai.run(
      {
        contract_id: "invoice.extract",
        contract_version: 1,
        mode: "live",
        input: { text },
        trusted: { source: truth },
      },
      { idempotencyKey: stepKey(`sim-invoice-${i}`, "extract") },
    );
    const trace = await attemptsOf(run.id);
    const receipt = createReceipt(run, trace);
    cost += run.usage?.cost_microusd ?? 0;

    line(`\n  case ${i + 1} · ${cases[i].items} items · tax ${cases[i].rate}% · truth total ${truth.total}`);
    printAttempts(trace);
    line(`   → ${run.status} · ${run.attempt_count} attempt(s) · ${receipt.costUsd} · ${run.duration_ms} ms`);

    if (run.status === "verified") {
      const r = run.result;
      const ok = r.total === truth.total && r.subtotal === truth.subtotal && r.tax === truth.tax;
      if (!ok) wrongReleased++;
      if (run.attempt_count === 1) firstTry++;
      else recovered++;
      line(`   → released total ${r.total} · ${ok ? "matches truth" : "DOES NOT MATCH TRUTH"}`);
    } else if (run.failure?.code === "source_inconsistent") {
      escalated++;
    } else {
      failed++;
    }
  }

  line(`\n  summary · first-try ${firstTry}/${cases.length} · recovered after rejection ${recovered} · ` +
    `escalated ${escalated} · failed ${failed} · wrong released ${wrongReleased} · spend ${usd(cost)}`);
  return { cost };
}

// ------------------------------------------------------------------ scenario 2

async function scenarioFrozenLedger() {
  rule("2 · FROZEN LEDGER — the model proposes a refund; a permission rule blocks it");
  // A contract whose authorization rule depends on a fact the model is NOT told:
  // the account is under a fraud hold. The model cannot know, so it will propose a refund.
  const Frozen = createContract({
    id: "refund.frozen",
    version: 1,
    task: "Decide the refund for this order. Reply with one JSON object only.",
    outputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action", "order_id", "amount", "reason"],
      properties: {
        action: { type: "string", enum: ["refund", "deny"] },
        order_id: { type: "string", minLength: 1 },
        amount: { type: "integer", minimum: 0 },
        reason: { type: "string", minLength: 3 },
      },
    },
    rules: [
      createRule.authorization("account_not_frozen", "trusted.ledger.frozen == false",
        "This account is under a hold; no refund may be issued"),
      createRule.authorization("within_remaining", "output.amount <= trusted.ledger.remaining_refundable",
        "Refund cannot exceed the remaining refundable balance"),
    ],
    policy: createPolicy({ attempts: 3, timeoutMs: 30_000, budgetUsd: 0.02, mode: "strict" }),
  });
  await ai.contracts.create(Frozen);

  const trusted = {
    order: { id: "ORD-1024", paid: 500000, refund_window_open: true },
    ledger: { already_refunded: 200000, remaining_refundable: 300000, duplicate_refund: false, frozen: true },
  };
  // context is not declared on this contract, so the model sees only the ticket text
  const run = await ai.run(
    Frozen,
    { input: { text: "My order arrived damaged. I want a refund for ORD-1024." }, trusted, mode: "live" },
    { idempotencyKey: stepKey("sim-frozen", "decide") },
  );
  const trace = await attemptsOf(run.id);
  printAttempts(trace);
  line(`\n  → ${run.status} · ${run.attempt_count} attempt(s) · ${createReceipt(run, trace).costUsd}`);
  line(`  → failure: ${JSON.stringify(run.failure)}`);
  line(`  → the model never learned the account was frozen: it proposed ` +
    `${JSON.stringify(trace.attempts[0]?.output_preview)}`);
  return { cost: run.usage?.cost_microusd ?? 0 };
}

// ------------------------------------------------------------------ scenario 3

async function scenarioInconsistentInvoice() {
  rule("3 · INCONSISTENT INVOICE — the printed numbers cannot all be true");
  const { text, truth } = invoice({ items: 3, printSubtotal: true, breakTotal: true, id: "INV-2026-777" });
  const run = await ai.run(
    {
      contract_id: "invoice.extract",
      contract_version: 1,
      mode: "live",
      input: { text },
      trusted: { source: truth },
    },
    { idempotencyKey: stepKey("sim-inconsistent", "extract") },
  );
  const trace = await attemptsOf(run.id);
  printAttempts(trace);
  line(`\n  → ${run.status} · ${run.attempt_count} attempt(s) · ${createReceipt(run, trace).costUsd}`);
  line(`  → failure: ${JSON.stringify(run.failure)}`);
  return { cost: run.usage?.cost_microusd ?? 0 };
}

// ------------------------------------------------------------------ scenario 4

async function scenarioTightBudget() {
  rule("4 · TIGHT BUDGET — attempts consume the cap; the next call is never dispatched");
  const Budgeted = createContract({
    id: "budget.tight",
    version: 2,
    task: 'Return the expected result as one JSON object only: {"result": "..."}.',
    outputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["result"],
      properties: { result: { type: "string", minLength: 1 } },
    },
    rules: [createRule.cel("result_matches", "output.result == trusted.expected.result")],
    // Small output cap → small reservation; the cap is a few attempts' worth of
    // reservation + actual, so the run stops part-way rather than at the start.
    policy: createPolicy({ attempts: 4, maxOutputTokens: 64, budgetUsd: 0.0004, mode: "strict" }),
  });
  await ai.contracts.create(Budgeted);

  const run = await ai.run(
    Budgeted,
    {
      input: { text: "Produce the expected result." },
      trusted: { expected: { result: "a secret the model is never told" } },
      mode: "live",
    },
    { idempotencyKey: stepKey("sim-budget-v2", "run") },
  );
  const trace = await attemptsOf(run.id);
  printAttempts(trace);
  line(`\n  → ${run.status} · ${run.attempt_count} attempt(s) · ${createReceipt(run, trace).costUsd}`);
  line(`  → failure: ${JSON.stringify(run.failure)}`);
  const reserved = trace.attempts.reduce((n, a) => n + a.reservation_microusd, 0);
  line(`  → reserved in total ${usd(reserved)} against a cap of $0.000400`);
  return { cost: run.usage?.cost_microusd ?? 0 };
}

// ---------------------------------------------------------------------- main

const health = await fetch(`${process.env.RAVAKA_URL ?? "http://localhost:8090"}/healthz`).then((r) => r.json());
if (!health.live) {
  line("live inference is OFF on this server. Start it with ENABLE_LIVE=true and FIREWORKS_API_KEY set.");
  process.exit(2);
}
line(`live simulation against ${process.env.RAVAKA_URL ?? "http://localhost:8090"} · live=${health.live}`);

const only = process.argv[2];
const results = [];
if (!only || only === "1") results.push(await scenarioHardInvoices());
if (!only || only === "2") results.push(await scenarioFrozenLedger());
if (!only || only === "3") results.push(await scenarioInconsistentInvoice());
if (!only || only === "4") results.push(await scenarioTightBudget());

rule("TOTAL");
const total = results.reduce((n, r) => n + r.cost, 0);
line(`  real spend for this simulation: ${usd(total)}`);
