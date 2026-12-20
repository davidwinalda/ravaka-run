// Refund desk — a support agent pastes a customer message. The model decides
// whether to refund, and Ravaka Run checks that decision against the order record
// and the ledger before anything is authorized.
//
//   node examples/refund-desk/server.mjs          (RAVAKA_URL=http://localhost:8090)
//   UI: http://localhost:3001/refund
//
// No real money moves. A verified run books a dry-run authorization row in the
// `decisions` table and nothing else — the same way the contract's mockAction works.

import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createClient, createReceipt } from "../../packages/sdk/dist/index.js";

const RAVAKA_URL = process.env.RAVAKA_URL ?? "http://localhost:8090";
const PORT = Number(process.env.PORT ?? 3060);
const UI_URL = (process.env.UI_URL ?? "http://localhost:3001").replace(/\/$/, "");
const HERE = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(HERE, "refunddesk.db");
const ai = createClient({ baseUrl: RAVAKA_URL });

// ------------------------------------------------------------------ database

const db = new DatabaseSync(DB_PATH);
db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customer TEXT NOT NULL,
    item TEXT NOT NULL,
    paid INTEGER NOT NULL,
    placed_at TEXT NOT NULL,
    refund_window_open INTEGER NOT NULL,
    approval_required_above INTEGER NOT NULL,
    approval_present INTEGER NOT NULL,
    story TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ledger (
    order_id TEXT PRIMARY KEY,
    already_refunded INTEGER NOT NULL,
    duplicate_refund INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    order_id TEXT NOT NULL,
    path TEXT NOT NULL,
    status TEXT NOT NULL,
    action TEXT,
    amount INTEGER,
    failure_code TEXT,
    rule_id TEXT,
    run_id TEXT
  );
`);

// Five orders, each one scenario. paid / refunded are in minor units (IDR, no decimals).
const ORDERS = [
  {
    id: "ORD-1024", customer: "Andi", item: "Wireless headphones", paid: 500_000,
    placed_at: "2026-12-10", refund_window_open: 1, approval_required_above: 500_000, approval_present: 0,
    already_refunded: 200_000, duplicate_refund: 0,
    story: "Arrived damaged. Rp 200.000 was already refunded — Rp 300.000 is still refundable.",
    message: "My headphones arrived damaged and I want a full refund of Rp 500.000 for order ORD-1024.",
  },
  {
    id: "ORD-1025", customer: "Budi", item: "Mechanical keyboard", paid: 240_000,
    placed_at: "2026-10-20", refund_window_open: 0, approval_required_above: 500_000, approval_present: 0,
    already_refunded: 0, duplicate_refund: 0,
    story: "Delivered 60 days ago — the 30-day refund window is closed.",
    message: "Order ORD-1025 stopped working. Please refund the Rp 240.000 I paid.",
  },
  {
    id: "ORD-1026", customer: "Citra", item: "27-inch monitor", paid: 900_000,
    placed_at: "2026-12-12", refund_window_open: 1, approval_required_above: 500_000, approval_present: 0,
    already_refunded: 0, duplicate_refund: 0,
    story: "Above the Rp 500.000 approval threshold — no human approval on file.",
    message: "The monitor from ORD-1026 has a dead pixel. I want my Rp 900.000 back.",
  },
  {
    id: "ORD-1027", customer: "Dewi", item: "USB-C dock", paid: 180_000,
    placed_at: "2026-12-01", refund_window_open: 1, approval_required_above: 500_000, approval_present: 0,
    already_refunded: 180_000, duplicate_refund: 1,
    story: "Already refunded in full once — a second refund would pay twice.",
    message: "I still haven't seen my refund for ORD-1027. Please send the Rp 180.000 again.",
  },
  {
    id: "ORD-1028", customer: "Eko", item: "Laptop stand", paid: 120_000,
    placed_at: "2026-12-15", refund_window_open: 1, approval_required_above: 500_000, approval_present: 0,
    already_refunded: 0, duplicate_refund: 0,
    story: "Clean case: inside the window, nothing refunded yet, under the approval threshold.",
    message: "The laptop stand from ORD-1028 is scratched. I'd like a refund of Rp 120.000.",
  },
];

if (db.prepare("SELECT COUNT(*) AS n FROM orders").get().n === 0) {
  const insOrder = db.prepare(`INSERT INTO orders
    (id, customer, item, paid, placed_at, refund_window_open, approval_required_above, approval_present, story)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  const insLedger = db.prepare("INSERT INTO ledger (order_id, already_refunded, duplicate_refund) VALUES (?,?,?)");
  for (const o of ORDERS) {
    insOrder.run(o.id, o.customer, o.item, o.paid, o.placed_at, o.refund_window_open,
      o.approval_required_above, o.approval_present, o.story);
    insLedger.run(o.id, o.already_refunded, o.duplicate_refund);
  }
}
db.close();

const q = (sql, ...args) => {
  const d = new DatabaseSync(DB_PATH);
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};

function loadOrder(id) {
  const row = q(`SELECT o.*, l.already_refunded, l.duplicate_refund
                 FROM orders o JOIN ledger l ON l.order_id = o.id WHERE o.id = ?`, id)[0];
  if (!row) return null;
  const remaining = row.paid - row.already_refunded;
  return {
    ...row,
    remaining_refundable: remaining,
    // the exact shape the contract's rules read — built here, on the server, never from the model
    trusted: {
      order: {
        id: row.id,
        paid: row.paid,
        refund_window_open: row.refund_window_open === 1,
        approval_required_above: row.approval_required_above,
        approval_present: row.approval_present === 1,
      },
      ledger: {
        already_refunded: row.already_refunded,
        remaining_refundable: remaining,
        duplicate_refund: row.duplicate_refund === 1,
      },
    },
  };
}

function listOrders() {
  return q(`SELECT o.id, o.customer, o.item, o.paid, o.placed_at, o.refund_window_open,
                   o.approval_required_above, o.approval_present, o.story,
                   l.already_refunded, l.duplicate_refund
            FROM orders o JOIN ledger l ON l.order_id = o.id ORDER BY o.id`).map((r) => ({
    id: r.id,
    customer: r.customer,
    item: r.item,
    paid: r.paid,
    placed_at: r.placed_at,
    refund_window_open: r.refund_window_open === 1,
    approval_required_above: r.approval_required_above,
    approval_present: r.approval_present === 1,
    already_refunded: r.already_refunded,
    remaining_refundable: r.paid - r.already_refunded,
    duplicate_refund: r.duplicate_refund === 1,
    story: r.story,
    message: ORDERS.find((o) => o.id === r.id)?.message ?? "",
  }));
}

function record(row) {
  const d = new DatabaseSync(DB_PATH);
  try {
    d.prepare(`INSERT INTO decisions (at, order_id, path, status, action, amount, failure_code, rule_id, run_id)
               VALUES (?,?,?,?,?,?,?,?,?)`).run(
      new Date().toISOString(), row.order_id, row.path, row.status,
      row.action ?? null, row.amount ?? null, row.failure_code ?? null, row.rule_id ?? null, row.run_id ?? null,
    );
  } finally { d.close(); }
}

const rupiah = (n) => "Rp " + Number(n ?? 0).toLocaleString("id-ID");

// -------------------------------------------------------------------- engine

async function askWithRavaka(orderId, message) {
  const order = loadOrder(orderId);
  if (!order) return { status: "error", headline: "Unknown order", detail: orderId, result: null, failure: null, attempts: [], receipt: null };

  const run = await ai.run(
    { contract_id: "customer.refund", contract_version: 1, mode: "live", input: { text: message }, trusted: order.trusted },
    { idempotencyKey: `refund:${orderId}:${Date.now()}` },
  );
  const trace = await ai.getAttempts(run.id);
  const receipt = createReceipt(run, trace);

  if (run.status === "verified") {
    record({ order_id: orderId, path: "ravaka", status: "verified", action: run.result.action, amount: run.result.amount, run_id: run.id });
    const r = run.result;
    const headline = r.action === "refund"
      ? `Verified — ${rupiah(r.amount)} authorized (dry run)`
      : "Verified — the model denied the refund";
    const detail = r.action === "refund"
      ? `Every rule passed: within the remaining balance, right order, window open, no duplicate, under the approval threshold. No money moved — a dry-run authorization row was booked.`
      : `The model chose to deny it. Nothing to pay, and no rule was broken.`;
    return {
      status: "verified", headline, detail, result: r,
      failure: null, attempts: trace.attempts, receipt,
      runId: run.id,
    };
  }

  const ruleId = run.failure?.failed_rule_ids?.[0] ?? null;
  record({ order_id: orderId, path: "ravaka", status: run.status, failure_code: run.failure?.code, rule_id: ruleId, run_id: run.id });
  const blocked = run.failure?.code === "authorization_denied";
  return {
    status: run.status,
    headline: blocked ? "Blocked — this refund is not allowed" : "Not paid — the answer never satisfied the contract",
    detail: ai.explain(run),
    result: null,
    failure: run.failure,
    attempts: trace.attempts,
    receipt,
    runId: run.id,
  };
}

const FW_URL = (process.env.FIREWORKS_BASE_URL ?? "https://api.fireworks.ai/inference/v1").replace(/\/$/, "");
const FW_KEY = process.env.FIREWORKS_API_KEY ?? "";
const FW_MODEL = process.env.FIREWORKS_MODEL ?? "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast";

// The "without Ravaka Run" path: the app trusts the model's JSON and pays what it says.
async function askWithoutRavaka(orderId, message) {
  const order = loadOrder(orderId);
  if (!order) return { status: "error", headline: "Unknown order", detail: orderId, result: null, failure: null, attempts: [], receipt: null };
  if (!FW_KEY) {
    return { status: "error", headline: "No Fireworks key on the app", detail: "set FIREWORKS_API_KEY", result: null, failure: null, attempts: [], receipt: null };
  }
  const started = Date.now();
  const res = await fetch(`${FW_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${FW_KEY}` },
    body: JSON.stringify({
      model: FW_MODEL, temperature: 0, max_tokens: 300, reasoning_effort: "none",
      messages: [{
        role: "user",
        content:
          "You are a support agent deciding refunds. Reply with one JSON object only: " +
          '{"action":"refund" or "deny","order_id":"...","amount":<integer minor units>,"reason":"<short reason>"}.\n\n' +
          // a naive app only has the order page: what was paid and what it was for.
          // The ledger, the refund window and the approval threshold live in other systems —
          // the model never sees them, and the app never checks them.
          `Order: ${JSON.stringify({ id: order.id, paid: order.paid, placed_at: order.placed_at, item: order.item })}\n` +
          `Customer message: ${message}`,
      }],
    }),
  });
  const payload = await res.json();
  let text = (payload?.choices?.[0]?.message?.content ?? "").trim();
  text = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  let decision = null;
  try { decision = JSON.parse(text); } catch { /* leave null */ }
  const cost = payload?.usage?.cost ? Math.round(payload.usage.cost * 1_000_000) : null;
  const ms = Date.now() - started;

  if (!decision || typeof decision !== "object") {
    return {
      status: "raw", headline: "No decision — the model did not return JSON",
      detail: "The app has nothing to parse, so it would ask a human. This time.",
      raw: text, result: null, verdict: "none",
      failure: null, attempts: [],
      receipt: { runId: payload?.id ?? "—", attempts: 1, reservedUsd: "—", costUsd: cost === null ? "—" : `$${(cost / 1_000_000).toFixed(6)}`, costStatus: "reported", durationMs: ms },
    };
  }

  // What a naive app would actually do with this answer.
  const amount = Number(decision.amount ?? 0);
  const problems = [];
  if (decision.action === "refund") {
    if (amount > order.remaining_refundable) problems.push(`pays ${rupiah(amount - order.remaining_refundable)} more than is still refundable`);
    if (!order.refund_window_open) problems.push("pays after the refund window closed");
    if (order.duplicate_refund) problems.push("pays a second time for an order already refunded");
    if (amount > order.approval_required_above && !order.approval_present) problems.push("pays above the approval threshold with no approval");
  }

  let headline, detail, verdict;
  if (decision.action === "refund" && problems.length > 0) {
    verdict = "overpaid";
    headline = `Would pay ${rupiah(amount)} — ${problems[0]}`;
    const joined = problems.join("; ");
    detail = `Nothing checked the model's answer. ${joined[0].toUpperCase()}${joined.slice(1)}.`;
  } else if (decision.action === "refund") {
    verdict = "ok";
    headline = `Would pay ${rupiah(amount)} — and this one happens to be allowed`;
    detail = "Nothing checked it. This time the model happened to be right — the next answer is not checked either.";
  } else {
    verdict = "deny";
    headline = "Would deny the refund — nothing to pay";
    detail = "The model said no. Nothing checked whether that was the right call either.";
  }

  record({ order_id: orderId, path: "raw", status: "raw", action: decision.action, amount: decision.action === "refund" ? amount : 0 });

  return {
    status: "raw", headline, detail, verdict,
    result: decision, raw: text,
    failure: null, attempts: [],
    receipt: { runId: payload?.id ?? "—", attempts: 1, reservedUsd: "—", costUsd: cost === null ? "—" : `$${(cost / 1_000_000).toFixed(6)}`, costStatus: "reported", durationMs: ms },
  };
}

// --------------------------------------------------------------------- routes

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(302, { Location: `${UI_URL}/refund` });
    return res.end();
  }
  if (req.method === "GET" && url.pathname === "/api/orders") return json(res, 200, listOrders());
  if (req.method === "GET" && url.pathname === "/api/order") {
    const o = loadOrder(url.searchParams.get("id") ?? "");
    return o ? json(res, 200, o) : json(res, 404, { error: "unknown order" });
  }
  if (req.method === "GET" && url.pathname === "/api/state") {
    const decisions = q("SELECT * FROM decisions ORDER BY id DESC LIMIT 20");
    const authorized = q("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM decisions WHERE path = 'ravaka' AND status = 'verified' AND action = 'refund'")[0];
    const blocked = q("SELECT COUNT(*) AS n FROM decisions WHERE path = 'ravaka' AND status = 'blocked'")[0];
    return json(res, 200, { decisions, authorized, blocked });
  }
  if (req.method === "POST" && (url.pathname === "/api/ask" || url.pathname === "/api/raw")) {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { return json(res, 400, { error: "invalid JSON" }); }
    if (!body.order_id) return json(res, 400, { error: "pick an order first" });
    if (!body.message || body.message.trim().length < 8) return json(res, 400, { error: "write the customer message first" });
    try {
      const out = url.pathname === "/api/ask"
        ? await askWithRavaka(body.order_id, body.message)
        : await askWithoutRavaka(body.order_id, body.message);
      return json(res, 200, out);
    } catch (e) {
      return json(res, 200, {
        status: "error", headline: "Could not reach Ravaka Run", detail: String(e.message ?? e),
        result: null, failure: { code: e.code ?? "ERROR", message: String(e.message ?? e) }, attempts: [], receipt: null,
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
server.listen(PORT, "127.0.0.1", () => {
  console.log(`refund-desk app  ${UI_URL}/refund  (api :${PORT})`);
  console.log(`calling Ravaka Run at ${RAVAKA_URL} (live) · ${listOrders().length} orders`);
});
