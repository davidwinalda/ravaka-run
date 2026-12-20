// Ad-copy rewriter — a real app that cannot change the price.
//
//   node examples/ad-copy/server.mjs        (RAVAKA_URL=http://localhost:8090)
//   UI: http://localhost:3001/rewrite
//
// A marketer pastes an Indonesian promo. A model rewrites it to read naturally.
// Ravaka Run checks that the product name, discount, price, date and link survived
// before anything is published. Live inference only.

import http from "node:http";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient, createReceipt } from "../../packages/sdk/dist/index.js";

const RAVAKA_URL = process.env.RAVAKA_URL ?? "http://localhost:8090";
const PORT = Number(process.env.PORT ?? 3040);
const UI_URL = (process.env.UI_URL ?? "http://localhost:3001").replace(/\/$/, "");
const ai = createClient({ baseUrl: RAVAKA_URL });

const db = new DatabaseSync(join(dirname(fileURLToPath(import.meta.url)), "adcopy.db"));
db.exec(`
  CREATE TABLE IF NOT EXISTS published (
    id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id TEXT NOT NULL, rewrite TEXT NOT NULL,
    served_model TEXT, cost_microusd INTEGER, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rejected (
    id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id TEXT, status TEXT NOT NULL, code TEXT,
    reason TEXT, failed_rules TEXT, attempts INTEGER, cost_microusd INTEGER, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS raw_published (
    id INTEGER PRIMARY KEY AUTOINCREMENT, promo_id TEXT, text TEXT NOT NULL,
    changed_json TEXT, cost_microusd INTEGER, created_at TEXT NOT NULL
  );
`);

// ------------------------------------------------------------------- samples

const SAMPLES = [
  {
    key: "s26",
    label: "Samsung Galaxy S26 — 25% off",
    note: "Product, discount, date, price and link must all survive the rewrite.",
    text: "Dapatkan diskon 25% untuk produk Samsung Galaxy S26 hingga 31 Desember 2026. Harga mulai Rp9.999.000. Info lengkap: https://contoh.id/promo-s26",
    protected: [
      { type: "entity", value: "Samsung Galaxy S26" },
      { type: "percent", value: 25 },
      { type: "date", value: "2026-12-31" },
      { type: "money", value: 9999000, currency: "IDR" },
      { type: "url", value: "https://contoh.id/promo-s26" },
    ],
  },
  {
    key: "kopi",
    label: "Kopi Kenangan — buy 2 get 1",
    note: "The free-drink claim and the deadline are protected too.",
    text: "Beli 2 Kopi Kenangan gratis 1 sepanjang bulan ini. Promo berakhir 30 November 2026. Cek menu di https://contoh.id/kopi",
    protected: [
      { type: "entity", value: "Kopi Kenangan" },
      { type: "date", value: "2026-11-30" },
      { type: "url", value: "https://contoh.id/kopi" },
    ],
  },
  {
    key: "tiket",
    label: "Tiket pesawat — Rp1.250.000",
    note: "A price and a date; an invented extra discount is rejected.",
    text: "Harga tiket pesawat mulai Rp1.250.000 untuk penerbangan sampai 15 Januari 2027. Pesan di https://contoh.id/tiket",
    protected: [
      { type: "percent", value: 0 }, // placeholder removed below
      { type: "money", value: 1250000, currency: "IDR" },
      { type: "date", value: "2027-01-15" },
      { type: "url", value: "https://contoh.id/tiket" },
    ].filter((t) => t.value !== 0),
  },
];

// ------------------------------------------------------- protected-fact check
// Same rules as the engine's protected_facts validator, used only to label the
// "without Ravaka Run" column (the engine does the real checking for the other path).

const rePercent = /(\d+(?:[.,]\d+)?)\s*(?:%|persen|percent)/gi;
const reMoney = /(?:Rp\.?|IDR|\$|€)\s?([0-9][0-9.,]*)/gi;
const MONTHS = {
  1: ["januari", "january"], 2: ["februari", "february"], 3: ["maret", "march"], 4: ["april"],
  5: ["mei", "may"], 6: ["juni", "june"], 7: ["juli", "july"], 8: ["agustus", "august"],
  9: ["september"], 10: ["oktober", "october"], 11: ["november"], 12: ["desember", "december"],
};

function changedFacts(text, tokens) {
  const lower = text.toLowerCase();
  const percents = [...text.matchAll(rePercent)].map((m) => Number(m[1].replace(",", ".")));
  const money = [...text.matchAll(reMoney)].map((m) => Number(m[1].replace(/[^0-9]/g, "")));
  const missing = [];
  for (const t of tokens) {
    if (t.type === "entity" && !lower.includes(String(t.value).toLowerCase())) missing.push(`entity ${t.value}`);
    if (t.type === "url" && !lower.includes(String(t.value).toLowerCase())) missing.push(`link ${t.value}`);
    if (t.type === "percent" && !percents.includes(Number(t.value))) missing.push(`discount ${t.value}%`);
    if (t.type === "money" && !money.includes(Number(t.value))) missing.push(`price ${t.value}`);
    if (t.type === "date") {
      const [y, m, d] = String(t.value).split("-").map(Number);
      const names = MONTHS[m] ?? [];
      const ok =
        lower.includes(t.value) ||
        lower.includes(`${d} ${names[0]} ${y}`) ||
        lower.includes(`${d} ${names[1] ?? names[0]} ${y}`);
      if (!ok) missing.push(`date ${t.value}`);
    }
  }
  return missing;
}

// -------------------------------------------------------------------- engine

const FW_URL = (process.env.FIREWORKS_BASE_URL ?? "https://api.fireworks.ai/inference/v1").replace(/\/$/, "");
const FW_KEY = process.env.FIREWORKS_API_KEY ?? "";
const FW_MODEL = process.env.FIREWORKS_MODEL ?? "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast";

async function rewriteWithRavaka(promoId, text, tokens) {
  const fingerprint = createHash("sha1").update(text).digest("hex").slice(0, 10);
  const run = await ai.run(
    { contract_id: "content.rewrite", contract_version: 1, mode: "live", input: { text }, trusted: { protected: tokens } },
    { idempotencyKey: `rewrite:${promoId}:${fingerprint}` },
  );
  const trace = await ai.getAttempts(run.id);
  const receipt = createReceipt(run, trace);
  const now = new Date().toISOString();

  if (run.status === "verified") {
    db.prepare("INSERT INTO published (promo_id, rewrite, served_model, cost_microusd, created_at) VALUES (?,?,?,?,?)")
      .run(promoId, run.result.rewrite, trace.attempts.at(-1)?.served_model ?? null,
           run.usage?.cost_microusd ?? null, now);
    return {
      status: "verified",
      headline: "Published — every protected value survived the rewrite",
      detail: "Product, discount, price, date and link are exactly as in the original. This is the only outcome that goes live.",
      result: run.result,
      failure: null,
      attempts: trace.attempts,
      receipt,
    };
  }

  db.prepare("INSERT INTO rejected (promo_id, status, code, reason, failed_rules, attempts, cost_microusd, created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(promoId, run.status, run.failure?.code ?? run.status, ai.explain(run),
         (run.failure?.failed_rule_ids ?? []).join(","), run.attempt_count, run.usage?.cost_microusd ?? null, now);
  return {
    status: run.status,
    headline: "Not published — the rewrite changed a protected value",
    detail: ai.explain(run),
    result: null,
    failure: run.failure,
    attempts: trace.attempts,
    receipt,
  };
}

async function rewriteWithoutRavaka(promoId, text, tokens) {
  if (!FW_KEY) return { status: "error", headline: "No Fireworks key on the app", detail: "set FIREWORKS_API_KEY", attempts: [], receipt: null };
  const started = Date.now();
  const res = await fetch(`${FW_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${FW_KEY}` },
    body: JSON.stringify({
      model: FW_MODEL, temperature: 0.7, max_tokens: 400, reasoning_effort: "none",
      messages: [{ role: "user", content: `Rewrite this promo text to be more engaging:\n\n${text}` }],
    }),
  });
  const payload = await res.json();
  const out = payload?.choices?.[0]?.message?.content ?? "";
  const cost = payload?.usage?.cost ? Math.round(payload.usage.cost * 1_000_000) : null;
  const changed = changedFacts(out, tokens);
  // Without a contract you also get prose: several options, markdown, no single
  // publishable string. Report both problems so the comparison is honest.
  const problems = [];
  if (changed.length > 0) problems.push(`changed: ${changed.join(", ")}`);
  const options = (out.match(/\*\*Option \d/g) ?? []).length;
  if (options > 1) problems.push(`not one text — ${options} options in prose`);
  else if (/^\s*#|\*\*/.test(out)) problems.push("markdown / prose, not a single publishable text");

  db.prepare("INSERT INTO raw_published (promo_id, text, changed_json, cost_microusd, created_at) VALUES (?,?,?,?,?)")
    .run(promoId, out, JSON.stringify(problems), cost, new Date().toISOString());
  return {
    status: "raw",
    headline: problems.length === 0 ? "Published — clean (this time)" : "Published — and it is not publishable as-is",
    detail: problems.length === 0
      ? "An app without Ravaka Run would publish this. Nothing checked it — it happens to be fine."
      : `An app without Ravaka Run would publish this. ${problems.join("; ")}.`,
    text: out,
    changed: problems,
    attempts: [],
    receipt: { runId: payload?.id ?? "—", attempts: 1, reservedUsd: "—",
      costUsd: cost === null ? "—" : `$${(cost / 1_000_000).toFixed(6)}`, costStatus: "reported",
      durationMs: Date.now() - started },
  };
}

// --------------------------------------------------------------------- routes

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(302, { Location: `${UI_URL}/rewrite` });
    return res.end();
  }
  if (req.method === "GET" && req.url === "/api/samples") return json(res, 200, SAMPLES);
  if (req.method === "GET" && req.url === "/api/state") {
    return json(res, 200, {
      published: db.prepare("SELECT * FROM published ORDER BY id DESC LIMIT 20").all(),
      rejected: db.prepare("SELECT * FROM rejected ORDER BY id DESC LIMIT 20").all(),
      raw: db.prepare("SELECT * FROM raw_published ORDER BY id DESC LIMIT 20").all(),
    });
  }
  if (req.method === "POST" && (req.url === "/api/rewrite" || req.url === "/api/raw")) {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { return json(res, 400, { error: "invalid JSON" }); }
    if (!body.text || body.text.trim().length < 20) return json(res, 400, { error: "paste a promo first" });
    try {
      const out = req.url === "/api/rewrite"
        ? await rewriteWithRavaka(body.promoId ?? "promo", body.text, body.protected ?? [])
        : await rewriteWithoutRavaka(body.promoId ?? "promo", body.text, body.protected ?? []);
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
  console.log(`ad-copy app  http://localhost:${UI_URL.split(":").pop()}/rewrite  (api :${PORT})`);
  console.log(`calling Ravaka Run at ${RAVAKA_URL} (live)`);
});
