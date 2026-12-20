// Seed the invoice-intake database: purchase orders (the system of record) and
// empty ledger / review_queue tables. Run once before the app.
//
//   node examples/invoice-intake/seed.mjs
//
// Four real purchase orders. Nothing here is a fixture answer: the app compares
// what the model extracts against these rows.

import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const DB_PATH = join(dirname(fileURLToPath(import.meta.url)), "intake.db");

const items = {
  // 3 items → subtotal 10,000,000, tax 11% = 1,100,000, total 11,100,000
  clean: [
    { name: "Consulting services", amount: 6_000_000 },
    { name: "Implementation", amount: 2_500_000 },
    { name: "Training", amount: 1_500_000 },
  ],
  // 12 items → the model has to add them up itself (no subtotal printed)
  hard: [
    { name: "Consulting", amount: 1_371_000 },
    { name: "Support retainer", amount: 2_193_000 },
    { name: "Implementation", amount: 1_644_000 },
    { name: "License fee", amount: 2_466_000 },
    { name: "Training", amount: 1_919_000 },
    { name: "Cloud hosting", amount: 1_233_000 },
    { name: "Data migration", amount: 2_055_000 },
    { name: "Audit review", amount: 1_508_000 },
    { name: "Onboarding", amount: 2_330_000 },
    { name: "Priority support", amount: 1_096_000 },
    { name: "Backup", amount: 1_782_000 },
    { name: "Monitoring", amount: 2_604_000 },
  ],
  // small, clean, but the supplier bills more than the PO says
  mismatch: [
    { name: "Support retainer", amount: 3_000_000 },
    { name: "Monitoring", amount: 1_000_000 },
  ],
};

const sum = (a) => a.reduce((n, i) => n + i.amount, 0);
const tax = (s) => Math.round((s * 11) / 100);

export const PURCHASE_ORDERS = [
  { po: "PO-1042", invoice_id: "INV-2026-001", items: items.clean },
  { po: "PO-1043", invoice_id: "INV-2026-002", items: items.hard },
  { po: "PO-1044", invoice_id: "INV-2026-003", items: items.mismatch },
  { po: "PO-1045", invoice_id: "INV-2026-004", items: items.clean },
].map((p) => {
  const subtotal = sum(p.items);
  const t = tax(subtotal);
  // PO-1045 was entered into the ERP with a typo in the total: the record itself
  // is inconsistent, so a faithful extraction will fail the arithmetic rule.
  const total = p.po === "PO-1045" ? subtotal + t - 100_000 : subtotal + t;
  return { ...p, subtotal, tax: t, total, currency: "IDR" };
});

export function openDb() {
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      po TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      tax INTEGER NOT NULL,
      total INTEGER NOT NULL,
      currency TEXT NOT NULL,
      items_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id TEXT NOT NULL UNIQUE,
      po TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      tax INTEGER NOT NULL,
      total INTEGER NOT NULL,
      currency TEXT NOT NULL,
      served_model TEXT,
      cost_microusd INTEGER,
      booked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS raw_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id TEXT,
      po TEXT,
      subtotal INTEGER,
      tax INTEGER,
      total INTEGER,
      currency TEXT,
      matches_po INTEGER NOT NULL DEFAULT 0,
      model TEXT,
      cost_microusd INTEGER,
      booked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS review_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id TEXT,
      po TEXT,
      status TEXT NOT NULL,
      code TEXT,
      reason TEXT,
      failed_rules TEXT,
      attempts INTEGER,
      cost_microusd INTEGER,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb();
  db.exec("DELETE FROM purchase_orders; DELETE FROM ledger; DELETE FROM review_queue; DELETE FROM raw_ledger;");
  const ins = db.prepare(
    "INSERT INTO purchase_orders (po, invoice_id, subtotal, tax, total, currency, items_json) VALUES (?,?,?,?,?,?,?)",
  );
  for (const p of PURCHASE_ORDERS) {
    ins.run(p.po, p.invoice_id, p.subtotal, p.tax, p.total, p.currency, JSON.stringify(p.items));
  }
  console.log(`seeded ${PURCHASE_ORDERS.length} purchase orders into ${DB_PATH}`);
  for (const p of PURCHASE_ORDERS) {
    console.log(`  ${p.po} · ${p.invoice_id} · subtotal ${p.subtotal} · tax ${p.tax} · total ${p.total}`);
  }
}
