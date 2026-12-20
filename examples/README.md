# Examples

Runnable against a local server (`cd backend && go run ./cmd/server` on :8080,
fixture mode, no API key needed).

| File | Shows |
|---|---|
| `invoice.ts` | a contract with a consistency rule + a source rule; recovery on retry |
| `refund.ts` | an authorization rule; the over-limit refund is **blocked**, never retried |
| `rewrite.ts` | protected facts surviving a rewrite |
| `next-api-route.ts` | a Next.js route handler that returns only verified results |
| `agent-tool.ts` | wrapping a contract as a tool an agent can call, with a receipt |

```bash
cd packages/sdk && npm run build && cd ../..
node --experimental-strip-types examples/invoice.ts   # Node 22+
```

## Other demo apps

| App | Case | Run |
|---|---|---|
| `invoice-intake/` | read invoices, book only if the numbers match the PO | `node examples/invoice-intake/server.mjs` → `/intake` |
| `sql-guard/` | model writes SQL; contract allows read-only + LIMIT | `node examples/sql-guard/server.mjs` → `/sql` |
| `support-app/` | refund decision with a live ledger | `node examples/support-app/server.mjs` |
| `ad-copy/` | rewrite a promo, protected facts must survive | `node examples/ad-copy/server.mjs` |
| `refund-desk/` | a customer message; the refund decision is checked against the order + ledger | `node examples/refund-desk/server.mjs` → `/refund` |

## A tiny app that uses Ravaka Run live

`examples/support-app/server.mjs` is a support desk: a form, one endpoint, and
Ravaka Run in front of the AI's refund decision.

```bash
# 1. Ravaka Run backend with live inference
cd backend
ENABLE_LIVE=true FIREWORKS_API_KEY=... PORT=8090 \
  DATABASE_PATH=./data/manual.db FIXTURE_DIR=../fixtures \
  MODEL_PRICING_CONFIG=../config/models.json \
  FIREWORKS_MODEL=accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast \
  go run ./cmd/server

# 2. the app
cd ../ && RAVAKA_URL=http://localhost:8090 PORT=3020 node examples/support-app/server.mjs
# open http://localhost:3020
```

The app sends `trusted` (order + ledger) and the ticket text, and shows the
verified result, the controlled failure, every attempt and the receipt.

## Live simulation — real requests, real model, no fixtures

```bash
RAVAKA_URL=http://localhost:8090 node examples/live-simulation.mjs     # all four
RAVAKA_URL=http://localhost:8090 node examples/live-simulation.mjs 2   # just one
```

| # | Scenario | What it shows |
|---|---|---|
| 1 | six hard invoices (10–14 line items, subtotal not printed) | the model must add them up; every attempt is checked against the truth |
| 2 | `refund.frozen` — the account is under a hold the model is **not** told about | the model proposes a refund; the authorization rule blocks it, 1 attempt |
| 3 | an invoice whose printed total ≠ subtotal + tax | the extraction is faithful, the document is broken → escalate, no retry |
| 4 | `budget.tight` — a cap a few attempts wide | attempts consume the cap; the next call is refused before dispatch |

It needs `ENABLE_LIVE=true` and a Fireworks key on the server. Real spend for the
whole run is about $0.003.
