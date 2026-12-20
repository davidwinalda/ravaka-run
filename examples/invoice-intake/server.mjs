// Invoice intake — a real app that cannot book a wrong number.
//
//   node examples/invoice-intake/seed.mjs      # purchase orders + empty ledger
//   RAVAKA_URL=http://localhost:8090 node examples/invoice-intake/server.mjs
//   open http://localhost:3030
//
// The clerk pastes an invoice. The model extracts the fields. Ravaka Run checks
// them against the purchase order in the database before anything is booked.
// Live inference only — there is no fixture mode in this app.

import http from "node:http";
import { createHash } from "node:crypto";
import {
  createClient,
  createContract,
  createRule,
  createPolicy,
  createReceipt,
} from "../../packages/sdk/dist/index.js";
import { openDb, PURCHASE_ORDERS } from "./seed.mjs";

const RAVAKA_URL = process.env.RAVAKA_URL ?? "http://localhost:8090";
const PORT = Number(process.env.PORT ?? 3030);
const UI_URL = (process.env.UI_URL ?? "http://localhost:3001").replace(/\/$/, "");
const ai = createClient({ baseUrl: RAVAKA_URL });
const db = openDb();

// ---------------------------------------------------------------- the contract

const InvoiceIntake = createContract({
  id: "invoice.intake",
  version: 1,
  task:
    "Extract the invoice fields exactly. If the subtotal is not printed, sum the line items. " +
    "If the tax is not printed, compute tax = round(subtotal * rate / 100), rounding half up. " +
    "Amounts are integers in whole rupiah. Return one JSON object only, no prose.",
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["invoice_id", "subtotal", "tax", "total", "currency"],
    properties: {
      invoice_id: { type: "string", minLength: 1 },
      subtotal: { type: "integer", minimum: 0, maximum: 1_000_000_000_000 },
      tax: { type: "integer", minimum: 0, maximum: 1_000_000_000_000 },
      total: { type: "integer", minimum: 1, maximum: 1_000_000_000_000 },
      currency: { type: "string", enum: ["IDR", "USD", "EUR"] },
    },
  },
  rules: [
    createRule.consistency("balanced_total", "output.total == output.subtotal + output.tax",
      "Total must equal subtotal plus tax"),
    createRule.cel("source_invoice_id", "output.invoice_id == trusted.source.invoice_id",
      "Invoice number must match the purchase order"),
    createRule.cel("source_subtotal", "output.subtotal == trusted.source.subtotal",
      "Subtotal must match the purchase order"),
    createRule.cel("source_tax", "output.tax == trusted.source.tax",
      "Tax must match the purchase order"),
    createRule.cel("source_total", "output.total == trusted.source.total",
      "Total must match the purchase order"),
    createRule.cel("source_currency", "output.currency == trusted.source.currency",
      "Currency must match the purchase order"),
  ],
  // trusted is the answer key here — it is deliberately NOT shared with the model
  policy: createPolicy({ attempts: 3, timeoutMs: 30_000, budgetUsd: 0.01, mode: "strict" }),
});

// ------------------------------------------------------------- sample invoices

const rp = (n) => "Rp" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const po = (id) => PURCHASE_ORDERS.find((p) => p.po === id);

function invoiceText(poId, { printTotals = true, inconsistent = false, overbill = false } = {}) {
  const p = po(poId);
  const rows = p.items.map((it, i) => `${String(i + 1).padStart(2)}. ${it.name.padEnd(20)} ${rp(it.amount)}`);
  const subtotal = p.subtotal;
  const tax = p.tax;
  const total = inconsistent ? subtotal + tax - 100_000 : overbill ? subtotal + tax + 555_000 : subtotal + tax;
  return [
    "PT Nusantara Digital",
    `Invoice ${p.invoice_id}`,
    "Date: 2026-11-03",
    "",
    "Items:",
    ...rows,
    "",
    ...(printTotals
      ? [
          `Subtotal           ${rp(subtotal)}`,
          `Tax (11%)          ${rp(tax)}`,
          `Total              ${rp(total)}`,
        ]
      : ["Tax rate: 11%", "Subtotal, tax and total are not printed on this invoice."]),
    "",
    `PO: ${p.po}`,
    `Previous balance: ${rp(0)}`,
  ].join("\n");
}

const SAMPLES = [
  {
    key: "clean",
    label: "Clean — matches PO-1042",
    note: "3 line items, everything printed, matches the purchase order.",
    text: invoiceText("PO-1042"),
  },
  {
    key: "hard",
    label: "Hard — 12 line items, no subtotal printed",
    note: "The model has to add up every line item and compute 11% tax itself.",
    text: invoiceText("PO-1043", { printTotals: false }),
  },
  {
    key: "mismatch",
    label: "Overbilled — invoice ≠ PO-1044",
    note: "Arithmetic is fine, but the supplier bills more than the purchase order says.",
    text: invoiceText("PO-1044", { overbill: true }),
  },
  {
    key: "inconsistent",
    label: "Inconsistent — the PO itself is wrong",
    note: "Extraction is faithful; the purchase order's total does not add up.",
    text: invoiceText("PO-1045", { inconsistent: true }),
  },
];

// ------------------------------------------------------------------ the app

// Document fidelity: when the invoice prints its totals, the numbers we book must
// actually appear in the invoice text. A retry can make the model conform to the
// purchase order instead of reporting what the document says — this catches that.
function printedTotals(text) {
  // Only when a printed "Subtotal  Rp…" line exists; the hard sample says
  // "Subtotal, tax and total are not printed", which must not count as printed.
  const grab = (re) => {
    const m = text.match(re);
    return m ? Number(m[1].replace(/\./g, "")) : null;
  };
  const subtotal = grab(/^\s*subtotal\s+rp\s?([0-9][0-9.]*)/im);
  if (subtotal === null) return null;
  return {
    subtotal,
    tax: grab(/^\s*tax[^\n]*?rp\s?([0-9][0-9.]*)/im),
    total: grab(/^\s*total\s+rp\s?([0-9][0-9.]*)/im),
  };
}

function findPo(text) {
  const m = text.match(/PO-\d{4}/);
  return m ? m[0] : null;
}

function state() {
  return {
    ledger: db.prepare("SELECT * FROM ledger ORDER BY id DESC LIMIT 20").all(),
    review: db.prepare("SELECT * FROM review_queue ORDER BY id DESC LIMIT 20").all(),
    raw: db.prepare("SELECT * FROM raw_ledger ORDER BY id DESC LIMIT 20").all(),
  };
}

// ---------------------------------------------------------------------------
// The comparison: what an app does today — call the model, trust the JSON.
// No contract, no checks, no retry, no receipt. Whatever parses gets booked.
// ---------------------------------------------------------------------------

const FW_URL = (process.env.FIREWORKS_BASE_URL ?? "https://api.fireworks.ai/inference/v1").replace(/\/$/, "");
const FW_KEY = process.env.FIREWORKS_API_KEY ?? "";
const FW_MODEL = process.env.FIREWORKS_MODEL ?? "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast";

async function askWithoutRavaka(text) {
  if (!FW_KEY) {
    return { status: "error", headline: "No Fireworks key on the app", detail: "set FIREWORKS_API_KEY for the raw comparison", raw: null, attempts: [], receipt: null };
  }
  const started = Date.now();
  const res = await fetch(`${FW_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${FW_KEY}` },
    body: JSON.stringify({
      model: FW_MODEL,
      temperature: 0,
      max_tokens: 512,
      reasoning_effort: "none",
      messages: [
        {
          role: "user",
          content:
            "Extract these fields from the invoice text and return one JSON object only: " +
            '{"invoice_id":"...","subtotal":<integer>,"tax":<integer>,"total":<integer>,"currency":"IDR"}. ' +
            "Amounts are integers in whole rupiah. If the subtotal is not printed, add up the line items.\n\n" +
            text,
        },
      ],
    }),
  });
  const latency = Date.now() - started;
  const payload = await res.json();
  const content = payload?.choices?.[0]?.message?.content ?? "";
  const cost = payload?.usage?.cost ? Math.round(payload.usage.cost * 1_000_000) : null;

  let parsed = null;
  try {
    parsed = JSON.parse(content.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim());
  } catch {
    parsed = null;
  }

  const poId = findPo(text);
  const row = poId ? db.prepare("SELECT * FROM purchase_orders WHERE po = ?").get(poId) : null;
  const mismatches = [];
  if (parsed && row) {
    for (const k of ["invoice_id", "subtotal", "tax", "total", "currency"]) {
      if (parsed[k] !== row[k]) mismatches.push({ field: k, model: parsed[k], po: row[k] });
    }
  }

  db.prepare(
    "INSERT INTO raw_ledger (invoice_id, po, subtotal, tax, total, currency, matches_po, model, cost_microusd, booked_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
  ).run(
    parsed?.invoice_id ?? null, poId, parsed?.subtotal ?? null, parsed?.tax ?? null, parsed?.total ?? null,
    parsed?.currency ?? null, parsed && mismatches.length === 0 ? 1 : 0, payload?.model ?? FW_MODEL, cost,
    new Date().toISOString(),
  );

  return {
    status: "raw",
    headline: parsed
      ? mismatches.length === 0
        ? "Booked — the model's answer matched the purchase order (this time)"
        : "Booked — and it is wrong"
      : "Booked — the answer was not even JSON",
    detail: parsed
      ? mismatches.length === 0
        ? "An app without Ravaka Run would book this. Nothing checked it — it happens to be right."
        : "An app without Ravaka Run books whatever parses. Compare with the purchase order: " +
          mismatches.map((m) => `${m.field} ${m.model} ≠ ${m.po}`).join("; ")
      : "The model did not return JSON. An app without checks has nothing to fall back on.",
    raw: parsed ?? content,
    raw_text: content,
    parse_ok: Boolean(parsed),
    mismatches,
    po: row ? { po: row.po, invoice_id: row.invoice_id, subtotal: row.subtotal, tax: row.tax, total: row.total, currency: row.currency } : null,
    attempts: [],
    receipt: { runId: payload?.id ?? "—", attempts: 1, reservedUsd: "—", costUsd: cost === null ? "—" : `$${(cost / 1_000_000).toFixed(6)}`, costStatus: "reported", durationMs: latency },
    model: payload?.model ?? FW_MODEL,
  };
}

async function intake(text) {
  const poId = findPo(text);
  const row = poId ? db.prepare("SELECT * FROM purchase_orders WHERE po = ?").get(poId) : null;

  if (!row) {
    const reason = poId
      ? `No purchase order ${poId} in the database — nothing to check the invoice against.`
      : "No purchase order number found in the invoice text.";
    db.prepare(
      "INSERT INTO review_queue (invoice_id, po, status, code, reason, failed_rules, attempts, cost_microusd, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    ).run(null, poId, "review", "no_purchase_order", reason, "", 0, 0, new Date().toISOString());
    return { status: "review", headline: "Sent to review", detail: reason, result: null, failure: { code: "no_purchase_order", message: reason }, attempts: [], receipt: null };
  }

  const trusted = {
    source: {
      invoice_id: row.invoice_id,
      subtotal: row.subtotal,
      tax: row.tax,
      total: row.total,
      currency: row.currency,
    },
  };

  const fingerprint = createHash("sha1").update(text).digest("hex").slice(0, 10);
  const run = await ai.run(
    InvoiceIntake,
    { input: { text }, trusted, mode: "live" },
    { idempotencyKey: `invoice:${row.po}:${fingerprint}` },
  );
  const trace = await ai.getAttempts(run.id);
  const receipt = createReceipt(run, trace);
  const now = new Date().toISOString();

  if (run.status === "verified") {
    const r = run.result;

    const printed = printedTotals(text);
    const differs = printed && ["subtotal", "tax", "total"].filter((k) => printed[k] !== null && printed[k] !== r[k]);
    if (differs && differs.length > 0) {
      const reason =
        "The invoice prints " +
        differs.map((k) => `${k} ${printed[k]}`).join(", ") +
        " but the model returned " +
        differs.map((k) => `${r[k]} (the purchase order)`).join(", ") +
        ". The contract matched the purchase order, so this is a supplier discrepancy — a human must decide.";
      db.prepare(
        "INSERT INTO review_queue (invoice_id, po, status, code, reason, failed_rules, attempts, cost_microusd, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ).run(r.invoice_id, row.po, "review", "document_mismatch", reason, "document_fidelity",
            run.attempt_count, run.usage?.cost_microusd ?? null, now);
      return {
      po: { po: row.po, invoice_id: row.invoice_id, subtotal: row.subtotal, tax: row.tax, total: row.total, currency: row.currency },
        status: "review",
        headline: "Sent to review — the invoice does not say what the purchase order says",
        detail: reason,
        result: null,
        failure: { code: "document_mismatch", message: reason },
        attempts: trace.attempts,
        receipt,
      };
    }

    const existing = db.prepare("SELECT id FROM ledger WHERE invoice_id = ?").get(r.invoice_id);
    if (!existing) {
      db.prepare(
        "INSERT INTO ledger (invoice_id, po, subtotal, tax, total, currency, served_model, cost_microusd, booked_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ).run(r.invoice_id, row.po, r.subtotal, r.tax, r.total, r.currency,
            trace.attempts.at(-1)?.served_model ?? null, run.usage?.cost_microusd ?? null, now);
    }
    return {
      po: { po: row.po, invoice_id: row.invoice_id, subtotal: row.subtotal, tax: row.tax, total: row.total, currency: row.currency },
      status: "verified",
      headline: existing ? "Already booked — this invoice is in the ledger" : "Booked — the invoice matches the purchase order",
      detail: existing
        ? "The same invoice was submitted before; the ledger has one row for it."
        : `All checks passed against ${row.po}. This is the only outcome that writes to the ledger.`,
      result: r,
      failure: null,
      attempts: trace.attempts,
      receipt,
    };
  }

  const code = run.failure?.code ?? run.status;
  db.prepare(
    "INSERT INTO review_queue (invoice_id, po, status, code, reason, failed_rules, attempts, cost_microusd, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
  ).run(row.invoice_id, row.po, run.status, code, ai.explain(run),
        (run.failure?.failed_rule_ids ?? []).join(","), run.attempt_count,
        run.usage?.cost_microusd ?? null, now);

  return {
    po: { po: row.po, invoice_id: row.invoice_id, subtotal: row.subtotal, tax: row.tax, total: row.total, currency: row.currency },
    status: run.status,
    headline:
      code === "source_inconsistent"
        ? "Sent to review — the purchase order does not add up"
        : code === "authorization_denied"
          ? "Blocked — a permission rule failed"
          : "Not booked — the invoice does not match the purchase order",
    detail: ai.explain(run),
    result: null,
    failure: run.failure,
    attempts: trace.attempts,
    receipt,
  };
}

// ------------------------------------------------------------------ the page

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const PAGE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "page.html"), "utf8");

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  // The polished UI is the shadcn page in apps/web (/intake). Send the bare
  // :3030 root there so opening the app URL shows the good one; the original
  // single-file page stays available at /plain.
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(302, { Location: `${UI_URL}/intake` });
    return res.end();
  }
  if (req.method === "GET" && req.url === "/plain") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }
  if (req.method === "GET" && req.url === "/api/contract") {
    const def = InvoiceIntake.definition;
    let hash = "";
    try {
      const remote = await ai.contracts.get(def.id, def.version);
      hash = remote.hash ?? "";
    } catch {
      /* the contract is registered on boot; a miss here is not fatal */
    }
    return json(res, 200, { id: def.id, version: def.version, hash, definition: def });
  }
  if (req.method === "GET" && req.url === "/api/samples") {
    return json(res, 200, SAMPLES.map(({ key, label, note, text }) => ({ key, label, note, text })));
  }
  if (req.method === "GET" && req.url === "/api/state") {
    return json(res, 200, state());
  }
  if (req.method === "GET" && req.url.startsWith("/api/po")) {
    const id = new URL(req.url, "http://x").searchParams.get("po");
    const row = id ? db.prepare("SELECT * FROM purchase_orders WHERE po = ?").get(id) : null;
    return json(res, 200, row
      ? { po: row.po, invoice_id: row.invoice_id, subtotal: row.subtotal, tax: row.tax,
          total: row.total, currency: row.currency }
      : null);
  }
  if (req.method === "POST" && req.url === "/api/raw") {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(res, 400, { error: "invalid JSON" });
    }
    try {
      return json(res, 200, await askWithoutRavaka(body.text ?? ""));
    } catch (e) {
      return json(res, 200, { status: "error", headline: "Could not reach the model", detail: String(e.message ?? e), raw: null, attempts: [], receipt: null });
    }
  }
  if (req.method === "POST" && req.url === "/api/intake") {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(res, 400, { error: "invalid JSON" });
    }
    if (!body.text || body.text.trim().length < 20) {
      return json(res, 400, { error: "paste an invoice first" });
    }
    try {
      return json(res, 200, await intake(body.text));
    } catch (e) {
      return json(res, 200, {
        status: "error",
        headline: "Could not reach Ravaka Run",
        detail: String(e.message ?? e),
        result: null,
        failure: { code: e.code ?? "ERROR", message: String(e.message ?? e) },
        attempts: [],
        receipt: null,
      });
    }
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
});

const health = await fetch(`${RAVAKA_URL}/healthz`).then((r) => r.json()).catch(() => null);
if (!health?.live) {
  console.log(`live inference is off at ${RAVAKA_URL} — start the backend with ENABLE_LIVE=true`);
  process.exit(2);
}
const reg = await ai.contracts.create(InvoiceIntake).catch((e) => ({ error: e.message }));
console.log("contract:", JSON.stringify(reg));

server.listen(PORT, "127.0.0.1", () => {
  console.log(`invoice intake  http://localhost:${PORT}`);
  console.log(`calling Ravaka Run at ${RAVAKA_URL} (live)`);
});
