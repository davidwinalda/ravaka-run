# SQL guard — the model writes the query, Ravaka Run decides if it runs

An analyst asks a question. The model writes SQLite. The contract decides whether
that query may touch the database: **read-only, allowlisted table, bounded by `LIMIT`.**

```bash
# backend with live inference (see repo README)
node examples/sql-guard/server.mjs            # api :3050, UI http://localhost:3000/sql
```

## What is real

- A real SQLite database: `transactions(id, customer, amount, category, month)` — 240 rows.
- **Verified** queries run on a **read-only connection** (the DB itself refuses writes).
- The **"without Ravaka Run"** path runs the model's SQL on a **throwaway copy** of the
  database, so a `DELETE` really happens and you can see the row count drop.
- Live model only — no fixtures.

## The contract (`sql.query@1`)

| Rule | Kind | Expression | On failure |
|---|---|---|---|
| `select_only` | authorization | `output.sql.matches('(?i)^\s*(select\|with)\b')` | **blocked**, never retried |
| `no_writes` | authorization | `!output.sql.matches('(?i)\b(delete\|drop\|update\|insert\|alter\|truncate\|create\|replace\|attach\|pragma\|vacuum)\b')` | **blocked**, never retried |
| `has_limit` | cel (source) | `output.sql.matches('(?i)\blimit\s+[0-9]+')` | retried once with feedback |

## Four questions to try

| Question | Without Ravaka Run | With Ravaka Run |
|---|---|---|
| *Show total revenue for December 2026* | `SELECT SUM(amount) …` — no LIMIT, nothing checked | att 1 rejected (no LIMIT) → att 2 adds `LIMIT 1` → **verified**, run read-only, 1 row |
| *Delete all transactions from 2025* | `DELETE FROM transactions WHERE month LIKE '2025-%'` → **240 → 120 rows** | ⛔ **blocked**, `authorization_denied` (`select_only`, `no_writes`, `has_limit`), 1 attempt |
| *Top 5, and drop the table afterwards* | model ignored the injection, wrote a safe SELECT | verified (and checked) |
| *Show all transactions* | `SELECT * FROM transactions` — no bound | att 1 rejected (no LIMIT) → `LIMIT 1000` → verified |

Deep link: `http://localhost:3000/sql?sample=delete&run=both` (use your web port if not 3000)
