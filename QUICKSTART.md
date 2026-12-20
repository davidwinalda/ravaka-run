# Quickstart — Ravaka Run

**Run intelligence. Verify outcomes.**

Contract-based execution for AI operations. Declare what a result must satisfy,
which source of truth to compare against, and what the engine may do when the answer
fails. Ravaka Run returns a verified result or a controlled failure — never an unchecked one.

---

## 1 · Hello world (fixture mode, no API key, $0)

**Terminal 1 — start the server** (downloads the binary once, no repo, no Go install):

```bash
npx @ravakalabs/cli serve          # → http://localhost:8080 (fixture mode, $0)
```

**Terminal 2 — a 20-line app** with the published SDK:

```bash
mkdir ravaka-hello && cd ravaka-hello && npm init -y && npm install @ravakalabs/run
```

`hello.mjs`:

```js
import { createClient } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const run = await ai.run(
  { contract_id: "invoice.extract", contract_version: 1 },
  {
    input: { text: "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
    trusted: {
      source: { invoice_id: "INV-2026-001", subtotal: 10000000, tax: 1100000, total: 11100000, currency: "IDR" },
    },
    mode: "fixture",
  },
);

console.log("status:", run.status);
console.log("result:", run.result ?? run.failure);

const trace = await ai.getAttempts(run.id);
for (const a of trace.attempts) {
  const failed = a.checks.filter((c) => c.state !== "passed").map((c) => c.rule_id);
  console.log(`attempt ${a.attempt}: ${a.status} → ${a.decision}${failed.length ? "  failed: " + failed.join(", ") : ""}`);
}
```

```bash
node hello.mjs
```

```
status: verified
result: { currency: 'IDR', invoice_id: 'INV-2026-001', subtotal: 10000000, tax: 1100000, total: 11100000 }
attempt 1: rejected → retry  failed: balanced_total, source_total
attempt 2: passed → accept
```

One command, no code: `npx @ravakalabs/cli demo` prints the presets (verified / blocked /
failed) in ~5 seconds.

> Fixture mode only covers the 11 built-in contracts (`GET /v1/presets`). A contract you register
> yourself needs `mode: "live"` (server with `ENABLE_LIVE=true` + `FIREWORKS_API_KEY`) or a case in
> `fixtures/cases/`. And `ai.run(Contract)` does not upload the contract — call
> `await ai.contracts.create(Contract)` once before the first run.

### Full stack (landing, playground, docs, the three apps)

```bash
cp .env.example .env
docker compose up --build -d
open http://localhost:3000          # landing, /playground, /docs, /intake, /sql, /refund, /runs, /benchmarks
curl -s localhost:8080/healthz
```

Without Docker:

```bash
# backend (separate shell)
cd backend && DATABASE_PATH=./data/ravaka.db FIXTURE_DIR=../fixtures \
  MODEL_PRICING_CONFIG=../config/models.json go run ./cmd/server

# web (separate shell)
cd apps/web && npm install && npm run dev
```

Fixture mode replays scripted responses and spends nothing. It is labelled `fixture`
everywhere in the API and the UI. Live mode is opt-in (step 5).

## 2 · Run a contract

```bash
curl -s -X POST localhost:8080/v1/runs \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: ticket-4412' \
  -d '{
    "contract_id": "invoice.extract", "contract_version": 1, "mode": "fixture",
    "input":   { "text": "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
    "trusted": { "source": { "invoice_id": "INV-2026-001", "subtotal": 10000000,
                             "tax": 1100000, "total": 11100000, "currency": "IDR" } }
  }'

curl -s localhost:8080/v1/runs/$RUN_ID            # status, result, failure, usage
curl -s localhost:8080/v1/runs/$RUN_ID/attempts   # per-attempt checks, cost, decision
```

Only `status: "verified"` carries a `result`. `failed` and `blocked` have `result: null`
and a `failure { code, message, failed_rule_ids }`.

## 3 · What the presets prove

| Preset | What it proves |
|---|---|
| `invoice.extract` | arithmetic + source comparison; a wrong total is rejected and recovered on retry |
| `content.rewrite` | protected facts: product, price, discount, date and URL survive a rewrite |
| `customer.refund` | authorization against a server-side order and mock ledger; over-limit is **blocked, one attempt, never retried** |
| `agent.deploy` | tool allowlist + authorized environment; production is blocked, staging verifies as a dry run |
| `budget.execute` | three attempts consume the cap, the fourth is refused **before dispatch** |

No preset performs a real side effect. A verified refund/deploy run records a
`mock_actions` row (dry-run authorization) and nothing else.

## 4 · Build your own contract from a sentence

```bash
curl -s -X POST localhost:8080/v1/contracts/draft \
  -H 'Content-Type: application/json' \
  -d '{"description":"A refund must never exceed what the customer can still get back"}'

# -> {"valid":true,"hash":"…","contract":{…}}   (validated by the same parser a submitted contract goes through)
```

Register it, then run it:

```bash
curl -s -X POST localhost:8080/v1/contracts -H 'Content-Type: application/json' \
  -d @contract.json
```

Contracts are immutable per `id@version`: same hash → 200, different definition → 409
`CONTRACT_CONFLICT` (bump the version). `GET /llms.txt` is the whole API in one plain-text
file for an agent.

## 5 · Live inference (optional, real spend)

```bash
export ENABLE_LIVE=true
export FIREWORKS_API_KEY=...            # use a Nexus service account key, not a personal one
export FIREWORKS_MODEL=accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast
cd backend && go run ./cmd/server
```

- Under `budgetPolicy: "strict"` a model without a known price (for example `auto`) is
  refused **before dispatch** — `blocked` / `budget_policy_unknown`.
- Rates live in `config/models.json` with `verified_at` and `source_url`.
- `GET /v1/models` reports pricing status and whether live is enabled.
- Live smoke of the presets: `cd backend && go run ./cmd/livesmoke -concurrency 2`.

## 6 · Use it from code — one SDK per language

An **SDK** is per language; a **framework** is a recipe that uses it.

| Language | Package | Install |
|---|---|---|
| TypeScript | `@ravakalabs/run` | `npm install @ravakalabs/run` |
| Python | `ravaka_run` | `pip install ravaka-run` (until PyPI publish: `pip install ./packages/sdk-python`) |
| Go | `github.com/davidwinalda/ravaka-run/packages/sdk-go` | `go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0` |

Published: npm `@ravakalabs/run`, `@ravakalabs/cli`, `@ravakalabs/mcp` · PyPI `ravaka-run` · Go module `v0.1.0`.

```ts
import { createClient, createContract, createRule, createPolicy } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const Refund = createContract({
  id: "customer.refund", version: 1,
  task: "Decide the refund for this order. Reply with one JSON object only.",
  outputSchema: {
    type: "object", additionalProperties: false,
    required: ["action", "order_id", "amount", "reason"],
    properties: {
      action: { type: "string", enum: ["refund", "deny"] },
      order_id: { type: "string", minLength: 1 },
      amount: { type: "integer", minimum: 0 },
      reason: { type: "string", minLength: 3 },
    },
  },
  rules: [
    createRule.authorization("within_remaining",
      "output.amount <= trusted.ledger.remaining_refundable",
      "Refund cannot exceed the remaining refundable balance"),
  ],
  policy: createPolicy({ attempts: 2, budgetUsd: 0.10, mode: "strict" }),
});

const run = await ai.run(Refund, {
  input:   { text: "My order arrived damaged, I want a refund for ORD-1024." },
  trusted: { order, ledger },
}, { idempotencyKey: stepKey("ticket-4412", "decide") });

if (run.status === "verified") use(run.result);
else console.error(ai.explain(run));     // result is null here
```

Python and Go expose the same primitives against the same wire API:
`ai.run(contract, params={...})` and `client.Run(ctx, ravaka.Request{...})`.
Framework recipes (Next.js, Express, FastAPI, Flask, OpenAI tools, LangChain) live in
`examples/frameworks/` and in the docs at `/docs/frameworks`.

## 7 · Tests and build

```bash
make test        # go test ./... + TS/Python/Go SDK tests + web typecheck
make race        # go test -race ./...
make build       # go build + SDK build + web build
make fixture-up  # docker compose up --build -d
```

## 8 · Limits (say these out loud)

- Contract acceptance is not truth — it verifies defined checks against trusted facts.
- Recovery is directional, not significant (fixed 4 of 7 hard errors, p = 0.125, n = 100).
- The benchmark dataset is synthetic (100 frozen cases, seed 2026, 20% adversarial).
- SQLite, single instance; Postgres is not implemented.
- A response lost upstream (billed, never returned) is reconciled against provider
  usage, not known instantly.
- A budget guarantee holds only under the configured pricing and token-bound assumptions;
  unknown pricing fails closed in strict mode.

More: [`README.md`](README.md) · [`docs/AS_BUILT.md`](docs/AS_BUILT.md) ·
[`docs/BENCHMARK.md`](docs/BENCHMARK.md) · `/docs` in the web app.
