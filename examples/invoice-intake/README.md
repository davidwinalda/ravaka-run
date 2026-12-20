# Invoice intake — a real app that cannot book a wrong number

The clerk pastes a supplier invoice. A model extracts the fields. Ravaka Run checks
them against the purchase order in the database **before anything is booked**.
Only a `verified` result writes to the ledger; everything else goes to a review queue
with the reason in one sentence.

Live inference only — there is no fixture mode in this app.

```bash
node examples/invoice-intake/seed.mjs                     # 4 purchase orders, empty ledger

# Ravaka Run backend with live inference (see repo README)
cd backend && ENABLE_LIVE=true FIREWORKS_API_KEY=... PORT=8090 \
  DATABASE_PATH=./data/manual.db FIXTURE_DIR=../fixtures \
  MODEL_PRICING_CONFIG=../config/models.json \
  FIREWORKS_MODEL=accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast \
  go run ./cmd/server

# the app
RAVAKA_URL=http://localhost:8090 node examples/invoice-intake/server.mjs
open http://localhost:3030
```

## What is real

- **The model** — live Fireworks/Nexus call, real cost and latency.
- **The database** — `purchase_orders` is the system of record; `ledger` and
  `review_queue` are real tables written by the app.
- **The contract** — `invoice.intake@1`, registered on boot: schema, a consistency
  rule (`total == subtotal + tax`) and five source rules against the PO.
  `trusted` is the answer key and is **not** shared with the model.

## Four invoices to try

| Sample | What happens |
|---|---|
| **Clean** (PO-1042) | model extracts, all rules pass → **booked** |
| **Hard** (PO-1043, 12 line items, no subtotal printed) | the model must sum the items and compute 11% tax itself → booked or rejected, never silently wrong |
| **Overbilled** (PO-1044) | the invoice bills more than the PO: attempt 1 is rejected, the retry conforms to the PO — and the **document fidelity check** catches that the booked numbers are not in the invoice → **review** |
| **Inconsistent** (PO-1045) | the PO itself does not add up → `source_inconsistent`, **1 attempt**, review |

## Two things this app had to add beyond the contract

1. **Document fidelity.** When an invoice prints its totals, the numbers that get
   booked must appear in the invoice text. Without it, a retry that makes the model
   conform to the purchase order would hide a supplier discrepancy.
   *(This belongs in the engine as a `document_facts` validator — noted in
   `docs/BUILD_LOG.md`.)*
2. **No PO → no model call.** If the invoice names no purchase order, or names one
   that is not in the database, the app sends it straight to review: there is nothing
   to verify against, so it does not spend a call.

## The screen

`page.html` (served at `/`) is laid out as two steps and one outcome:

```
1 · Pick an invoice or paste your own      2 · What we compare against
   [clean] [hard] [overbilled] [inconsistent]   purchase order   PO-1044
   ┌ invoice text ────────────────────┐         expected invoice INV-2026-003
   │                                  │         subtotal         Rp4.000.000
   └──────────────────────────────────┘         tax              Rp440.000
   [ Check & book ]  live · ~$0.0002            total            Rp4.440.000
                                                "these facts come from purchase_orders,
                                                 not from the invoice and not from the model"

   ✓ Booked — the invoice matches the purchase order
   the answer we booked: invoice · currency · subtotal · tax · total
   what the model did:  (1) Attempt 1 — Rejected (asked again)  why: …
                            served deepseek-… · reserved $0.000233 · cost $0.000045 reported
                        (2) Attempt 2 — Accepted (accepted)
   receipt · run_… · attempts 2 · reserved $0.000528 · cost $0.000302 (reported) · 1248 ms

   Ledger — booked            (invoice · po · subtotal · tax · total · served model · cost)
   Review queue — not booked  (invoice · po · why · attempts)
   Developer details          contract id@version, hash, full contract JSON
```

The "what we compare against" panel updates **as you type**: it parses `PO-…` out of the
invoice text and shows the purchase order row, or says that the PO is not in the database.
