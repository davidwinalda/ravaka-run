# Ravaka Run

**Run intelligence. Verify outcomes.**

**Demo deck (live):** <https://ravaka-run-deck.vercel.app/> — 13 slides, arrow keys to navigate, `N` for speaker notes (source: [`docs/slides.html`](docs/slides.html)).

Contract-based execution for AI operations. You declare what a result must
satisfy, which source of truth to compare against, and what the engine may do
when the answer fails. Ravaka Run returns a verified result or a controlled
failure — never an unchecked one.

Intelligence is probabilistic. Your business operations don't have to be.

---

## Why this exists

Validation libraries check one response. Gateways retry one call. Ravaka Run owns
the **operation**: an immutable versioned contract, a fail-closed budget
reservation before dispatch, authorization rules a model cannot talk its way
past, and a per-attempt evidence trail — with a benchmark that measures cost per
**successful** task.

Four things follow from that, and none of them is a wrapper:

| Capability | Why it is not just validation |
|---|---|
| Immutable contract (JSON Schema + CEL + typed rule kinds) | invalid contracts are rejected at load, before any model runs; every run stores contract id/version/hash |
| Pre-dispatch budget reservation | the cost of an attempt is reserved *before* the call; unknown pricing fails closed; a finished attempt releases its unused reservation |
| Terminal vs recoverable failures | schema/rule/source failures retry with feedback; **authorization and budget denials are final** — a model cannot grant itself permission |
| Evidence per attempt | requested vs served model, tokens, reservation, reconciled cost, rule outcomes, decision |

## Measured, not asserted

**Two frozen slices of 100 invoices each**, four arms, paired by construction — A/B/C judge
the same model response, D's first attempt is that same response. Ground truth is the
generator's values, never the validator's verdict.

### Long invoices (hard slice): 91 wrong totals released → 0

100 invoices with **16–24 line items**, subtotal/tax/total not printed — the model must sum
the lines and compute the tax itself (`-mix brutal:100`, seed 2026, `artifacts/proof-hard/`):

| Arm | correct | **wrong released** | attempts | cost / correct |
|---|---|---|---|---|
| A — raw model output | 9/100 | **91/100** | 100 | $0.002473 |
| B — schema only | 9/100 | **91/100** | 100 | $0.002473 |
| C — contract, no recovery | 9/100 | **0/100** | 100 | $0.002473 |
| D — full Ravaka Run | **15/100** | **0/100** | 264 | $0.004406 |

Paired vs raw: wrong release **−91.0 pts**, 95% CI [−96.0, −85.0], McNemar p = 8.1e−28.
A wrong total is still valid JSON — schema-only validation releases all 91. The contract
releases none; recovery with feedback turns 9 right totals into 15.

**Why only 15 right?** Because Ravaka Run does not make the model better at sums. It refuses
to release an answer it cannot verify: 85 of 100 totals were **refused** (nothing booked) and
the 15 it released were all right. A refused total costs nothing; a wrong total that gets
through is the expensive one.

### Everyday invoices (standard mix)

100 frozen invoices (seed 2026, 20 easy / 30 medium / 30 hard / 20 adversarial, dataset
sha256 in `artifacts/proof/summary.json`):

| Arm | consistent correct | **wrong released** | adversarial escalated | cost / correct | p95 |
|---|---|---|---|---|---|
| A — raw model output | 73/80 | **9/100** | 0/20 | $0.000168 | 699 ms |
| B — schema only | 73/80 | **9/100** | 0/20 | $0.000168 | 699 ms |
| C — contract, no recovery | 73/80 | **0/100** | **20/20** | $0.000209 | 699 ms |
| D — full Ravaka Run | **77/80** | **0/100** | **20/20** | $0.000239 | 1599 ms |

Paired vs raw: invalid release **−9.0 pts**, 95% CI [−15.0, −4.0], exact McNemar
p = 0.0039 (C and D) · adversarial escalation **+100 pts**, p = 1.9e−6 ·
consistent correct **+5.0 pts** [1.3, 10.0], p = 0.125 (D — directional, **not**
significant at n=100).

Full methodology, per-difficulty breakdown and limits: [`docs/BENCHMARK.md`](docs/BENCHMARK.md).

## Quickstart — hello world (fixture mode, $0, no API key)

**Terminal 1 — start the server.** No repo, no Go install: the CLI downloads the server
binary once and runs it.

```bash
npx @ravakalabs/cli serve
# downloading the server (ravaka-darwin-arm64.tar.gz) …
# ravaka … listening on :8080 (contracts: 11, pricing 2026-12-18.1, live=false)
```

**Terminal 2 — a 20-line app** with the published SDK.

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

That is the whole idea in one screen: attempt 1 had a wrong total, the engine told the model
which rules failed, attempt 2 was right — and only the verified answer is released.

**See it block** — change the call to `customer.refund` and an order with a closed refund
window (or run the same contract against the over-limit preset): the answer is `blocked`
with `authorization_denied` and `failed_rule_ids: ["within_remaining"]` — one attempt, never
retried, because a retry cannot grant permission.

**One command, no code:**

```bash
npx @ravakalabs/cli demo      # the presets: verified / blocked / failed, in ~5 seconds
```

> Port 8080 already in use? `PORT=8081 npx @ravakalabs/cli serve` and use
> `baseUrl: "http://localhost:8081"`. Fixture mode replays scripted answers and spends
> nothing; it is labelled `fixture` everywhere in the API and the UI.
>
> **Fixture mode only covers the 11 built-in contracts** (the ones listed by `GET /v1/presets`).
> A contract you register yourself has no scripted answer — run it with `mode: "live"`
> (`ENABLE_LIVE=true` + `FIREWORKS_API_KEY` on the server) or add a case in `fixtures/cases/`.
> Also: `ai.run(Contract)` does **not** upload the contract — call `await ai.contracts.create(Contract)`
> once first (see the SDK example below).

### Full stack (landing, playground, docs, the three apps)

```bash
cp .env.example .env
docker compose up --build -d
open http://localhost:3000          # landing, /playground, /docs, /intake, /sql, /refund, /runs, /benchmarks
curl -s localhost:8080/healthz
```

Without Docker:

```bash
# backend
cd backend && DATABASE_PATH=./data/ravaka.db FIXTURE_DIR=../fixtures \
  MODEL_PRICING_CONFIG=../config/models.json go run ./cmd/server

# web (separate shell)
cd apps/web && npm install && npm run dev
```

## Live inference

```bash
export ENABLE_LIVE=true
export FIREWORKS_API_KEY=...            # use a Nexus service account key, not a personal one
export FIREWORKS_MODEL=accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast
cd backend && go run ./cmd/server
```

- `GET /v1/models` reports known pricing and whether live is enabled.
- Under `budgetPolicy: "strict"` a model without a known price (for example
  `auto`) is refused before dispatch — `blocked` / `budget_policy_unknown`.
- `bounded_auto` reserves at the highest rate across the declared
  `auto_candidates` set; `best_effort` estimates and reconciles but is never
  labelled a guarantee.
- Rates live in `config/models.json` with `verified_at` and `source_url`; nothing
  is hardcoded.

Live smoke of the presets (recorded in `artifacts/livesmoke/summary.json`):

```
contract         status     attempts      cost failure                    served model
agent.deploy     verified   1         $0.000149 —                          deepseek-v4p1-flash-1214-ultrafast
content.rewrite  verified   1         $0.000156 —                          deepseek-v4p1-flash-1214-ultrafast
customer.refund  verified   1         $0.000143 —                          deepseek-v4p1-flash-1214-ultrafast
invoice.extract  verified   1         $0.000198 —                          deepseek-v4p1-flash-1214-ultrafast
budget.execute   failed     4         $0.000287 rule_failed              deepseek-v4p1-flash-1214-ultrafast
```

The live model obeyed the contract on the happy path (it chose staging, denied
the refund with no grounds, preserved the protected values). The **blocked**
paths — over-limit refund, production deploy, budget exhaustion — are
demonstrated with deterministic fixtures, because a live model usually does not
misbehave on command. `budget.execute` cannot pass live by construction: its
expected value is a server-side secret the model is not told.

## The presets

| Preset | What it proves |
|---|---|
| `invoice.extract` | arithmetic + source comparison; a wrong total is rejected and recovered on retry |
| `content.rewrite` | protected facts: product, price, discount, date and URL survive a rewrite; invented numbers are rejected |
| `customer.refund` | authorization against a server-side order and mock ledger; over-limit is **blocked, one attempt, never retried** |
| `agent.deploy` | tool allowlist + authorized environment; production requires approval and is blocked; staging verifies as a dry run |
| `budget.execute` | three attempts consume the cap, the fourth is refused **before dispatch** |

No preset performs a real side effect. Verified refund/deploy runs record a
`mock_actions` row (dry-run authorization) and nothing else.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/healthz` | readiness + DB check |
| GET | `/llms.txt` | the whole API in one plain-text file for agents |
| GET | `/v1/models` | allowlisted models, pricing status, live flag |
| GET | `/v1/contracts` | contract metadata |
| POST | `/v1/contracts` | create an immutable version (validated, hashed; 200 same hash, 409 different) |
| POST | `/v1/contracts/draft` | `{ description }` → a validated contract drafted by the model |
| GET | `/v1/contracts/{id}/{version}` | full contract: schema, rules, policy, hash |
| GET | `/v1/presets` | curated cases with inputs and trusted facts |
| POST | `/v1/runs` | create a run (202); honours `Idempotency-Key` |
| GET | `/v1/runs/{id}` | state, result, failure, usage |
| GET | `/v1/runs/{id}/attempts` | ordered attempts with checks and events |
| POST | `/v1/runs/{id}/cancel` | cancel a queued/running run |
| GET | `/v1/runs?limit=&cursor=` | run history, newest first (`next_cursor`) |
| GET | `/v1/metrics` | counts, recovered, known cost |
| GET | `/v1/insights/routing` | per (contract, model): pass@1, cost per success → cascade |
| GET | `/v1/insights/rules` | per rule: checks, passed, failed, never-failed / never-passed |
| GET | `/v1/benchmarks` · `/v1/benchmarks/{id}` | saved benchmark summaries / per-case rows |

Error shape: `{"error":{"code":"...","message":"...","details":[]}}`.
Codes: `INVALID_REQUEST` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404),
`IDEMPOTENCY_CONFLICT` (409), `INVALID_CONTRACT` (400), `CONTRACT_CONFLICT` (409),
`TOO_LARGE` (413), `QUEUE_FULL` (429), `LIVE_DISABLED` (503).
Run-level failure codes: `schema_invalid`, `rule_failed`, `provider_transient`,
`provider_rate_limited`, `provider_terminal`, `authorization_denied`,
`budget_exceeded`, `budget_policy_unknown`, `source_inconsistent`,
`deadline_exceeded`, `cancelled`, `interrupted`.

## CLI

```bash
node packages/cli/bin/ravaka.mjs init       # ravaka.config.json + a contract + an example
node packages/cli/bin/ravaka.mjs serve      # start the local server (fixture mode)
node packages/cli/bin/ravaka.mjs demo       # run the presets, $0, prints the outcomes
node packages/cli/bin/ravaka.mjs contracts  # list contracts
node packages/cli/bin/ravaka.mjs run invoice.extract '{"text":"…"}' --trusted '{"source":{…}}'
```

`packages/cli/bin/ravaka.mjs`, no dependencies. **Not on npm yet** — `npx @ravakalabs/cli …`
works once it is published; today run it from the repo as above. Env: `RAVAKA_URL`
(default `http://localhost:8080`).

## Give your agent the skill

The repo ships the skill an agent needs to build contracts from a sentence
(`skills/ravaka-contracts/SKILL.md`), plus the same content as one plain-text
file at `GET /llms.txt` and a copyable prompt on `/docs`.

```bash
# once this repo is public
npx skills@latest add <owner>/<repo> --skill ravaka-contracts
```

Then just ask:

> *"Add a contract so a refund can never exceed what the customer can still get back."*

The agent drafts it with `POST /v1/contracts/draft`, or composes `createContract`,
`createRule.*` and `createPolicy` itself. `skills.sh.json` points at `./skills` and `CLAUDE.md` tells Claude Code to use the skill.

`examples/` has five standalone scripts (`invoice.ts`, `refund.ts`, `rewrite.ts`,
`next-api-route.ts`, `agent-tool.ts`) plus `python_invoice.py`, `live-simulation.mjs`,
six framework recipes in `examples/frameworks/` and five small demo apps
(`invoice-intake/`, `sql-guard/`, `refund-desk/`, `support-app/`, `ad-copy/`).

## SDK

Small composable primitives — one job each, usable alone or composed. One SDK per
language; the framework recipes in `examples/frameworks/` are written with them.

```bash
npm install @ravakalabs/run             # TypeScript
pip install ravaka-run                  # Python  (import ravaka_run)
go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0   # Go
```

```ts
import {
  createClient, createContract, createRule, createPolicy, createRunner, createReceipt,
} from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const Invoice = createContract({
  id: "invoice.custom",                 // a fresh id — invoice.extract@1 already exists
  version: 1,
  task: "Extract the invoice fields exactly.",
  outputSchema: { type: "object", required: ["invoice_id", "subtotal", "tax", "total", "currency"] },
  rules: [
    createRule.consistency("balanced_total", "output.total == output.subtotal + output.tax"),
    createRule.cel("source_total", "output.total == trusted.source.total"),
  ],
  // human units: USD and milliseconds, converted to wire units for you
  policy: createPolicy({ attempts: 3, timeoutMs: 30_000, budgetUsd: 0.10, mode: "strict" }),
});

// createContract() validates locally only — ai.run(Contract) sends contract_id + version,
// it does NOT upload the contract. Register it once before the first run:
await ai.contracts.create(Invoice);     // POST /v1/contracts → 201 created · 409 CONTRACT_CONFLICT → bump version

const run = await ai.run(Invoice, {
  input: { text: "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
  trusted: { source: { invoice_id: "INV-2026-001", subtotal: 10000000, tax: 1100000,
                       total: 11100000, currency: "IDR" } },
});

if (run.status === "verified") console.log(run.result);   // typed
else console.error(ai.explain(run));                      // one sentence
```

| Primitive | One job |
|---|---|
| `createClient(opts)` | the HTTP client (also `new Ravaka(opts)`) |
| `createContract({...})` | validate a contract **locally** — reports every problem at once (it does not upload it; call `ai.contracts.create(contract)` before the first run) |
| `createRule.cel` · `.consistency` · `.authorization` · `.protectedFacts` | build one rule of each kind |
| `createPolicy({ attempts, timeoutMs, budgetUsd, mode })` | human units → wire units (`budgetUsd: 0.05` → `maxCostMicrousd: 50000`) |
| `createRunner(client, contract, defaults)` | bind client + contract + defaults, then `runner.run(input)` |
| `createReceipt(run, trace)` | one loggable object: served models, reserved vs cost, failed rules |
| `stepKey(runId, step)` | stable idempotency key for a workflow step |
| `ai.explain(run)` | one sentence for logs or a UI |

Also available: `createRun`, `getRun`, `getAttempts`, `waitForRun` (with `onAttempt`),
`cancelRun`, and `ai.contracts.create/get/list`.

`npm test` in `packages/sdk` runs 19 tests against a local stub server.

### Python

The same primitives, same wire API:

```python
from ravaka_run import create_client, create_contract, create_policy, create_rule, step_key

ai = create_client("http://localhost:8080")

Invoice = create_contract(
    id="invoice.custom", version=1,
    task="Extract the invoice fields exactly.",
    output_schema={"type": "object", "required": ["invoice_id", "subtotal", "tax", "total", "currency"]},
    rules=[
        create_rule.consistency("balanced_total", "output.total == output.subtotal + output.tax"),
        create_rule.cel("source_total", "output.total == trusted.source.total"),
    ],
    policy=create_policy(attempts=3, timeout_ms=30_000, budget_usd=0.10, mode="strict"),
)

ai.contracts.create(Invoice)            # register once before the first run
run = ai.run(
    Invoice,
    params={"input": {"text": "..."}, "trusted": {"source": {...}}, "mode": "live"},
    idempotency_key=step_key("py-example", 1),
)
print(run["result"] if run["status"] == "verified" else ai.explain(run))
```

`python3 -m unittest discover -s tests` in `packages/sdk-python` runs 12 tests against a
local stub server. A runnable live example: `examples/python_invoice.py`.

### Go

```go
client := ravaka.New("http://localhost:8080", "")
run, err := client.Run(ctx, ravaka.Request{
    ContractID: "invoice.extract", ContractVersion: 1,
    Input:   map[string]any{"text": text},
    Trusted: map[string]any{"source": source},
}, ravaka.WithIdempotencyKey(ravaka.StepKey("job-1", 1)))
if run.Verified() { fmt.Println(ravaka.Explain(run)) }
```

`cd packages/sdk-go && go test ./...` runs 9 tests against a local stub server.

### Languages and frameworks

| | |
|---|---|
| **SDKs** (one per language) | TypeScript (`packages/sdk`) · Python (`packages/sdk-python`) · Go (`packages/sdk-go`) |
| **Framework recipes** (use an SDK) | Next.js · Express (TypeScript) · FastAPI · Flask · OpenAI tools · LangChain (Python) — `examples/frameworks/`. Go has an SDK, no framework recipe. |
| **Agents** (not frameworks) | MCP server (`packages/mcp`), skill (`skills/ravaka-contracts`), `GET /llms.txt` |
| **Anything else** | the HTTP API: `POST /v1/runs`, poll `GET /v1/runs/{id}`, read `/attempts` |

The docs say the same thing in full: `/docs` (Quick Start) and `/docs/frameworks`.

### For agents

`GET /llms.txt` serves the whole contract of the API in plain text — endpoints,
error codes, run failure codes, SDK primitives, the presets and a ready prompt —
so a coding agent can read one file and integrate without guessing. The same prompt
is on the `/docs` page with a copy button.

## Insights from the ledger

```bash
cd backend && go run ./cmd/insights -db ./data/manual.db        # or -json
```

Two questions answered with evidence instead of a guess:

- **Which model should each contract try first?** per (contract, model): runs, pass@1, cost
  per success → a suggested `policy.models` cascade (capable models by lowest cost per
  success first, the rest as escalation). Also `GET /v1/insights/routing`.
- **Which rules catch things?** per rule: checks, passed, failed, not-evaluated, with two
  flags — *never failed* (dead weight?) and *never passed* (blocks every run). Also
  `GET /v1/insights/rules`.

## Benchmark

```bash
cd backend
FIREWORKS_API_KEY=... go run ./cmd/proof -n 100 -seed 2026 -concurrency 6 -bootstrap 10000
go run ./cmd/proof -reuse -n 100 -seed 2026 -out ../artifacts/proof   # recompute stats, 0 API calls
```

Writes `artifacts/proof/{dataset,summary,outcomes}.json`.

## What a retry actually is

When a check fails, the engine retries with **new information**: the failed rule, its
message, and the model's own previous answer — never the expected answer. That is why the
second attempt is different (`LIMIT 1`, or the corrected invoice total). Full prompt and
live proof: [`docs/RETRY_FEEDBACK.md`](docs/RETRY_FEEDBACK.md).

## Prior work it builds on

`docs/RELATED_WORK.md` — five papers researched with Firecrawl and what each changed:
external feedback beats intrinsic self-correction (arXiv:2310.01798 → feedback includes the
model's own answer + a no-progress stop), cascades (arXiv:2305.05176 → `policy.models`),
constrained decoding fixes structure not meaning (Park et al. NeurIPS 2024, Tam et al. 2024 →
we tried `response_format`, measured it, and went back to schema-in-prompt), process supervision
(arXiv:2305.20050 → per-rule evidence).

## Limits — read these before believing anything

1. **Contract acceptance is not truth.** A contract verifies defined checks
   against trusted facts and document invariants. It does not establish factual
   correctness in general.
2. **Trusted facts come from the harness.** In production they come from the
   source system (ERP, order table, OCR feed). Without them the engine fails
   closed rather than pretending to verify.
3. **Recovery is not proven.** It fixed 4 of 7 hard extraction errors; p = 0.125
   at n=100. Report it as directional.
4. **The dataset is synthetic** and its difficulty mix is designed (20%
   adversarial). No real customer documents.
5. **SQLite, single instance.** Fine for a demo; Postgres is not implemented.
6. **A response lost upstream** (billed, never returned) is reconciled against
   provider usage, not known instantly.
7. **Cancellation is cooperative.** `POST /v1/runs/{id}/cancel` and the SDKs'
   `cancelRun()` stop a queued/running run at the next check; a dispatch already in
   flight may still be billed, and terminal runs are unchanged.
8. **Budget guarantee** holds only under the configured pricing and token-bound
   assumptions; unknown pricing fails closed in strict mode.

## Repository layout

```
backend/          Go API: contracts, validation, policy, engine, store, providers
  cmd/server      HTTP server
  cmd/proof       4-arm ablation harness
  cmd/livesmoke   live smoke of the presets
  cmd/insights    routing + rule insights from the ledger
apps/web/         Next.js app: landing, /playground, /docs, /intake, /sql, /refund, /runs, /benchmarks
packages/sdk/     TypeScript SDK + tests        packages/sdk-python/  Python SDK + tests
packages/sdk-go/  Go SDK + tests                packages/cli/         ravaka CLI (no deps)
packages/mcp/     MCP server (stdio, 4 tools)
examples/         5 scripts · 6 framework recipes · 4 demo apps · live-simulation.mjs
fixtures/         contracts and cases (inputs, trusted facts, scripted sequences)
config/models.json  dated pricing registry
artifacts/        measured benchmark + live smoke output
docs/             spec, vision, use cases, AS_BUILT, BENCHMARK, BUILD_LOG, SUBMISSION
poc/              earlier idempotency experiments (kept as evidence)
```

## Development

```bash
make test      # go test + sdk tests + web typecheck
make race      # go test -race
make build     # go build + sdk build + web build
make fixture-up / fixture-down
make benchmark-pilot / benchmark / smoke-live
```

## License

MIT — see [`LICENSE`](LICENSE).

## Publishing

See [`docs/PUBLISH.md`](docs/PUBLISH.md): the npm packages (`@ravakalabs/run`, `@ravakalabs/cli`,
`@ravakalabs/mcp`) and the PyPI package (`ravaka-run`) are packed and verified locally; what is
still needed is npm/PyPI auth, the GitHub repo and a license confirmation. `make publish-check`
dry-runs every tarball and the Python wheel.
