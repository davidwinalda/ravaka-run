# Refund desk

A support agent pastes a customer message. The model decides whether to refund. Ravaka Run
checks that decision against the order record and the ledger **before anything is
authorized** — the balance still refundable, the refund window, approvals, duplicates.

```bash
# 1. Ravaka Run backend with live inference (see examples/README.md)
# 2. the app
RAVAKA_URL=http://localhost:8090 PORT=3060 \
  FIREWORKS_API_KEY=... node examples/refund-desk/server.mjs
# open http://localhost:3000/refund   (UI_URL defaults to http://localhost:3001)
```

Its own SQLite database (`refunddesk.db`): `orders`, `ledger`, `decisions`.
`GET /api/orders`, `GET /api/state`, `POST /api/ask` (with Ravaka Run), `POST /api/raw`
(direct model call, no checks).

## Five orders, five scenarios

| Order | Record | With Ravaka Run | Without Ravaka Run |
|---|---|---|---|
| `ORD-1024` | Rp 500.000 paid, Rp 200.000 already refunded | **verified at Rp 300.000** — the model sees the ledger and caps itself; `within_remaining` would block more | would pay **Rp 500.000** — Rp 200.000 too much |
| `ORD-1025` | refund window closed 60 days ago | **blocked**, `refund_window`, **pre-flight: 0 attempts, $0** | would pay Rp 240.000 after the window |
| `ORD-1026` | Rp 900.000, approval needed above Rp 500.000, none on file | **verified as a denial** — the model sees the threshold and declines | would pay Rp 900.000 with no approval |
| `ORD-1027` | already refunded in full | **blocked**, `no_duplicate_refund`, pre-flight: 0 attempts | denies, for the wrong reason |
| `ORD-1028` | clean: inside the window, nothing refunded | **verified at Rp 120.000** | would pay Rp 120.000 — right by luck |

`Run both` calls the same model twice: once through the app that just pays what the model
says (`/api/raw`), once through Ravaka Run (`/api/ask`).

## What is enforced

The contract is `customer.refund@1` from `fixtures/contracts/customer.refund.v1.json`:

| Rule | Kind | Fails → |
|---|---|---|
| `ledger_consistent` | consistency (CEL) | remaining = paid − already refunded |
| `order_owner` | authorization | refund must be for this order |
| `within_remaining` | authorization | amount ≤ remaining refundable |
| `refund_window` | authorization | window must be open |
| `no_duplicate_refund` | authorization | not already refunded |
| `required_approval` | authorization | above threshold needs approval |

Authorization rules are terminal — never retried. The two rules that read only trusted facts
(`refund_window`, `no_duplicate_refund`) are evaluated **pre-flight**, before the model is
called, so those blocks cost $0 and use 0 attempts.

## No real money moves

A verified refund books a dry-run authorization row in `decisions` and nothing else — the
same idea as the contract's `mockAction`. The `trusted` facts are built server-side from the
`orders` and `ledger` tables; the model can read them but cannot change them.

## Deep links

```
/refund?sample=ORD-1024&run=both      pick an order and run both paths
/refund?sample=ORD-1025&run=both      the pre-flight block (window closed)
/refund?dev=1                         open the contract panel
```
