# Ravaka Run v0.1 — End-to-End Engineering Specification

**Status:** implementation brief, not a claim of completed work.  
**Target:** Fireworks Ultra-fast Buildathon, December 2026.  
**Audience:** AI coding agents and the human maintainer.  
**Companion documents:** `ravaka-product-vision.md`, `ravaka-use-cases.md`.

## 1. Mission and instructions to the coding agent

Build a real, usable, API-first reliability layer for AI operations. A developer supplies a task, input, output schema, executable constraints and a bounded recovery policy. Ravaka Run calls a model, verifies its response against the contract, recovers when permitted, and returns either a contract-verified result or an explicit failure. Record evidence and resource consumption for every attempt.

**Positioning:** Intelligence is probabilistic. Your business operations don't have to be. Define what success means. Execute, validate, recover, measure.

Read the companion documents and this specification before editing. This document governs MVP scope; the companion documents describe the wider vision. Inspect the repository and existing conventions first; preserve unrelated changes. Implement vertical slices, run tests after each slice, and maintain `docs/BUILD_LOG.md` with decisions, completed work, exact test commands, results and known gaps. Never fabricate benchmark results, model calls, screenshots or competition usage. Do not expose credentials or private agent sessions. Use Pi connected to Nexus for development if authorized by the maintainer; do not modify global Pi configuration. The runtime Fireworks inference API is a separate integration and may incur separate charges. Verify credentials, supported model IDs, endpoint and prices against official provider docs before live calls. Do not assume Nexus credits are runtime API credits.

Use a single developer-friendly workflow. Do not build fifteen separate products. All five demonstrations must use the same engine. Prefer reliable end-to-end behavior over extra screens. Do not add dependencies, infrastructure or major scope without a clear reason. If a service is unavailable, implement and test the adapter with an explicit fixture mode, mark the live integration unverified, and surface the blocker. Never represent fixtures as live results.

## 2. Product scope and success criteria

### P0 — must ship

| Capability | Acceptance condition |
|---|---|
| Contract engine | JSON Schema plus typed deterministic CEL rules; invalid contracts rejected before model execution |
| Provider adapter | At least one actual Fireworks inference call verified with a configured model and authorized key; fixture adapter works offline |
| Recovery | Failed output checks trigger bounded feedback retry and optional configured fallback |
| Resource controls | Attempts, duration, concurrency and conservative cost reservations enforced; unknown prices fail closed in live mode |
| Action policy | Refund and deployment proposals blocked before any side effect; demo actions use only a mock ledger / mock deployment |
| Evidence | Persistent run and attempt records, rule outcomes, model, timing, token usage and cost status |
| Playground | Five presets, editable input, visible contract, actual execution trace, result or controlled failure |
| SDK | Local TypeScript client executes a contract and retrieves results using typed responses |
| Benchmark | Reproducible paired raw-vs-Ravaka Run evaluation using independent labels and measured results |
| Delivery | Local setup, tests, Docker deployment, README and reproducible demo |

P1 only after P0: custom contract editor beyond JSON, export traces, additional providers, code and SQL validation examples, expanded benchmark charts. Future: multi-tenant billing, semantic evaluation, durable external action orchestration, hosted customer contracts, smart routing, enterprise controls. No production financial transactions, clinical automation, arbitrary code execution, generic MCP proxy, or guaranteed factual correctness in v0.1.

### Users and journeys

1. Developer opens playground, selects invoice, edits a supplied synthetic input, selects an allowlisted model, runs, inspects rejected attempt and corrected result, copies SDK example.
2. Developer defines a contract through the API and receives a typed verified result or structured failure, without writing retry logic.
3. Agent developer inspects a blocked refund or deployment, sees authoritative context and failed rule IDs, and confirms no external action executed.
4. Judge launches a benchmark or views a persisted real benchmark, compares success, invalid returns, latency and cost, and opens supporting traces.

Success means passing explicit checks, not universal truth. No result is called verified when a required check failed or could not be evaluated. Contract acceptance and independent task correctness are distinct metrics.

## 3. Technical architecture

Use Go backend, Next.js App Router + TypeScript + Tailwind/shadcn UI, SQLite, JSON Schema and CEL, TypeScript SDK, Docker Compose. Go standard `net/http` is adequate; choose a maintained SQLite driver and JSON Schema validator, use `cel-go`. Pin actual dependency versions in lockfiles after checking compatibility. Avoid an extra queue or Redis: bounded in-process workers suffice for demo scale. Persist jobs before starting; mark interrupted jobs failed on restart, never silently re-execute. Use a single backend instance with a persistent SQLite volume.

```mermaid
flowchart TD
  UI[Next.js playground / dashboard] --> API[Go HTTP API]
  SDK[TypeScript SDK] --> API
  API --> DB[(SQLite)]
  API --> E[Execution engine]
  E --> P[Provider adapter]
  P --> F[Fireworks inference API]
  P --> X[Explicit fixture adapter]
  E --> V[JSON Schema + CEL validator]
  V --> R[Recovery / budget policy]
  R --> E
  E --> DB
  E --> O[Verified output or controlled failure]
  B[Benchmark runner] --> API
```

Browser calls same-origin `/api` through a Next.js server proxy; no provider key in the browser. API/SDK access uses server-issued application token where exposed. Backend owns contracts, trusted context, policies and budgets. Client cannot override trusted policy. All model output is untrusted data. Development can use local single-user mode bound to localhost; public demo uses server-side authentication or a restricted preset-only guest session with hard quotas.

### Repository layout

```text
ravaka-run/
  AGENTS.md
  README.md
  .env.example
  .gitignore
  Makefile
  compose.yaml
  docs/
    ravaka-product-vision.md
    ravaka-use-cases.md
    ravaka-build-spec.md
    BUILD_LOG.md
    BENCHMARK.md
    SUBMISSION.md
  apps/web/                 # Next.js UI, server proxy
  backend/
    cmd/server/
    cmd/benchmark/
    internal/api/
    internal/contracts/
    internal/engine/
    internal/providers/
    internal/validation/
    internal/policy/
    internal/store/
    internal/benchmark/
    migrations/
  packages/sdk/             # TypeScript SDK and tests
  fixtures/contracts/
  fixtures/cases/
  fixtures/benchmark/
  tests/e2e/
```

## 4. Contract and execution semantics

A contract is immutable once versioned. Each run stores contract ID, version and hash, input snapshot or redacted representation, resolved policy and model/pricing configuration snapshot. Trusted context is loaded by server from a fixture or authorized application source, never accepted as a fact merely because a model or public caller supplied it.

Example `fixtures/contracts/invoice-v1.json` (canonical shape; values illustrative):

```json
{
  "id": "invoice.extract",
  "version": 1,
  "task": "Extract the invoice fields exactly from the source. Return JSON only.",
  "outputSchema": {
    "type": "object",
    "additionalProperties": false,
    "required": ["invoice_id", "subtotal", "tax", "total", "currency"],
    "properties": {
      "invoice_id": {"type":"string","minLength":1},
      "subtotal": {"type":"integer","minimum":0,"maximum":1000000000000},
      "tax": {"type":"integer","minimum":0,"maximum":1000000000000},
      "total": {"type":"integer","minimum":1,"maximum":1000000000000},
      "currency": {"type":"string","enum":["IDR","USD","EUR"]}
    }
  },
  "rules": [
    {"id":"balanced_total","expr":"output.total == output.subtotal + output.tax","message":"Total must equal subtotal plus tax"},
    {"id":"invoice_id_present","expr":"size(output.invoice_id) > 0","message":"Invoice ID is required"}
  ],
  "policy": {
    "maxAttempts":3,
    "maxDurationMs":30000,
    "maxCostMicrousd":100000,
    "maxOutputTokens":512,
    "retryOn":["schema_invalid","rule_failed","provider_transient"],
    "fallbackModel":null
  }
}
```

The example checks balance, not source truth. For invoice fixtures with trusted structured values, add exact source-field comparisons; for arbitrary pasted text, do not claim extraction accuracy merely from arithmetic. Amounts are integers in declared currency minor units (IDR example uses whole rupiah); no floating-point money. Enforce supported integer ranges and preserve numeric types from JSON to CEL. Use `output`, `input`, `trusted` as explicitly declared CEL variables; `trusted` is read-only. Compile expressions at contract creation; bound expression length, evaluation cost and input size; no arbitrary shell, network, filesystem or dynamic execution. Only boolean true is pass; false, missing fields, type errors and timeout fail. Schema failure skips CEL if data cannot safely be evaluated, recording `not_evaluated`. Disallow remote schema references and bound schema depth/size. Treat provider structured output as a convenience, not verification.

Policy distinguishes recoverable output errors and terminal safety failures. Refund over-limit, forbidden deployment, missing approval, budget exhaustion and unauthorized resource access are terminal; never automatically relax or rewrite rules. Model retries may correct extraction/formatting, not bypass authorization. A fallback is just another attempt, using same contract and remaining budget. No silent acceptance, no hidden unlimited retries.

### State machine

Run states: `queued`, `running`, `verified`, `failed`, `blocked`, `cancelled`. Attempt states: `reserved`, `calling`, `validating`, `passed`, `rejected`, `provider_error`, `uncertain`. Terminal runs cannot transition. `verified` requires all required checks pass. `blocked` signifies permission or budget policy denial; `failed` means unrecovered output/provider failure. Only verified output is returned as `result`; rejected candidate data is visible only in authorized redacted traces. Recovery history stays available. Record state transitions transactionally.

### Execution algorithm

```text
validate request + resolve immutable contract + load trusted context
persist queued run; acquire worker slot; start overall deadline
for each attempt up to maxAttempts:
  select allowlisted model (primary, then configured fallback per policy)
  build bounded prompt with task, untrusted input and prior validation feedback
  calculate conservative reservation for input + max output tokens
  if reservation unknown or exceeds remaining budget: block before provider call
  atomically persist reservation and attempt; call provider with context deadline
  reconcile reported usage; retain conservative reservation if usage is unknown
  if timeout/cancel: stop or recover only per explicit transient policy and budget
  parse strict JSON (reject trailing content, duplicate keys, oversized data)
  validate schema; evaluate required CEL rules; run trusted pre-action checks
  persist outcome and evidence
  if all pass: persist verified result; return
  if authorization/policy failure: persist blocked; return
  if recoverable and capacity remains: feed concise failed rule IDs/messages back
  else: persist failed; return
```

Handle HTTP 429/5xx with bounded exponential backoff and jitter inside deadline; honor Retry-After only if remaining time allows. No retry of external mutations. Cancellation propagates to provider context; no assumption provider billing stops after cancellation. A crash after dispatch yields uncertain attempt, not a free retry. Store raw usage if available, pricing snapshot, estimated or reported status; do not label estimates as invoice charges.

### Budget algorithm

Use integer micro-USD and ceiling arithmetic. `reservation = ceil(input_upper_bound * input_rate / 1e6) + ceil(max_output_tokens * output_rate / 1e6)` where rates are micro-USD per million tokens. Include all prompt overhead and model-specific billed reasoning or other charges; if no defensible upper bound exists, refuse strict-budget live calls or label control as estimate-only in a separately configured non-strict mode (not default). Use conservative tokenizer bounds verified for supported models; reserve at server before dispatch, reconcile with actual usage if known. Do not credit unknown costs. Any unexpectedly higher billed amount is recorded as a budget incident and blocks further attempts. Budget guarantee applies only under configured provider pricing/token-bound assumptions. Guard overflow and races. No provider-side automatic retry outside engine accounting. Maintain global demo quota and per-run budget separately.

## 5. HTTP API v1

All JSON responses use stable snake_case fields except contract policy fields above (normalize only at explicit boundary). Limit request bodies (default 128 KiB); require JSON content type for writes. Server generates run IDs. Use UTC ISO 8601 timestamps. Authenticated requests are scoped to owner/session. Error shape: `{"error":{"code":"INVALID_CONTRACT","message":"...","details":[]}}`. HTTP 400 invalid input, 401 missing token, 403 forbidden, 404 inaccessible/missing, 409 idempotency conflict, 413 too large, 429 rate/quota, 503 unavailable. Never leak stack traces or provider secrets.

| Method/path | Purpose |
|---|---|
| GET /healthz | Process readiness, DB check; no credentials |
| GET /v1/models | Allowlisted model IDs, mode, known pricing status |
| GET /v1/contracts | Built-in and owner-created contract metadata |
| POST /v1/contracts | Validate and create immutable version (admin/local only in MVP) |
| GET /v1/contracts/{id}/{version} | Full contract |
| GET /v1/presets | Five curated cases, sanitized input examples |
| POST /v1/runs | Create async run; 202 with run ID |
| GET /v1/runs/{id} | State, result, failure, usage summary |
| GET /v1/runs/{id}/attempts | Ordered redacted traces and rule results |
| POST /v1/runs/{id}/cancel | Request cancellation |
| GET /v1/runs | Cursor-paginated run history, filters |
| GET /v1/metrics | Counts, pass rates, latency, known-cost totals |
| GET /v1/benchmarks | Saved benchmark summaries |
| GET /v1/benchmarks/{id} | Methodology, per-case results, aggregates |

Benchmark launch may be local CLI only to prevent public spend. UI polls run status every 500–1000 ms with backoff, stops on terminal state; SSE optional after P0. Use `Idempotency-Key` on create run scoped to owner, storing canonical request hash. Same key + same hash returns same run, different hash => 409. Bound queue and workers; reject excess before charging.

Request example:

```json
{"contract_id":"invoice.extract","contract_version":1,"input":{"text":"INV-001; subtotal 1400000 IDR; tax 100000; total 1500000"},"model":"configured-model-id","mode":"live"}
```

Response after completion (illustrative values):

```json
{
  "id":"run_example","status":"verified","contract_id":"invoice.extract","contract_version":1,
  "mode":"live","attempt_count":2,
  "result":{"invoice_id":"INV-001","subtotal":1400000,"tax":100000,"total":1500000,"currency":"IDR"},
  "failure":null,
  "usage":{"input_tokens":null,"output_tokens":null,"cost_microusd":null,"cost_status":"unknown"},
  "duration_ms":null
}
```

A failure returns `result:null` and `failure:{code,message,failed_rule_ids}`. Unknown metrics are null, not zero. Run trace includes attempt index, model, state, provider request ID if available, latency, cost reservation, actual/estimated usage, redacted input/output preview, check IDs and reasons, and recovery action. No chain-of-thought storage; record explicit decision/evidence fields only.

## 6. Storage model

Use migrations and SQLite foreign keys, WAL, busy timeout, transactional writes. Suggested tables:

| Table | Key fields / constraints |
|---|---|
| contracts | owner_id, id, version, hash, definition_json, created_at; unique(owner,id,version) |
| runs | id, owner_id, contract_id/version/hash, mode, model, status, input_json, policy_json, result_json, failure_json, created/started/finished_at |
| attempts | id, run_id, ordinal unique per run, model, status, prompt_hash, output_preview, provider_request_id, usage_json, reservation_microusd, cost_microusd nullable, latency_ms, timestamps |
| checks | attempt_id, rule_id, state, message, evidence_json |
| run_events | run_id, seq unique per run, type, payload_json, created_at |
| idempotency_keys | owner_id, key, request_hash, run_id, unique(owner,key) |
| benchmarks | id, manifest_json, status, summary_json, started/finished_at |
| benchmark_cases | benchmark_id, case_id, arm, repeat, run_id, ground_truth_result, metrics_json |
| demo_quota | session_id, period, reserved_microusd, consumed_microusd, run_count |

Index runs by owner/status/time and attempts by run. Redact secrets and sensitive data, cap payload sizes, document retention. Public demo should use synthetic inputs only by default and clear session traces when appropriate. Do not commit DB files or `.env`.

## 7. Provider adapters and configuration

Define Go interfaces roughly:

```go
type Provider interface {
    Generate(ctx context.Context, req GenerateRequest) (GenerateResponse, error)
    EstimateUpperBound(req GenerateRequest) (int64, error)
}
```

Implement Fireworks OpenAI-compatible inference adapter using verified endpoint and model configuration; support strict JSON response where supported, otherwise bounded JSON prompt. Parse response and usage fields according to current docs. Set deadlines, limit response size, classify provider failures, redact headers. A fixture provider returns deterministic scenario sequences and can inject transient errors; always set `mode=fixture` in records and UI. No automatic switch from live to fixture. Optional secondary provider uses same interface; two configured Fireworks models are sufficient for fallback demonstration. Keep pricing configuration explicit, dated and source-linked; never invent prices or model names. Missing live credentials must produce clear disabled status, not misleading successful demo.

Environment example (placeholder values only):

```dotenv
APP_ENV=development
PORT=8080
DATABASE_PATH=./data/ravaka.db
RAVAKA_API_KEY=
FIREWORKS_API_KEY=
FIREWORKS_BASE_URL=
FIREWORKS_MODEL=
FIREWORKS_FALLBACK_MODEL=
MODEL_PRICING_CONFIG=./config/models.json
ENABLE_LIVE=false
MAX_WORKERS=2
MAX_QUEUE=16
DEMO_GLOBAL_BUDGET_MICROUSD=1000000
```

No real keys in client bundle, repository, logs, screenshots or submitted trajectories. Nexus development login is handled separately by human. Public guest mode: allowlisted preset inputs/models, small caps, short max duration, per-session/IP limit and global quota; restrict custom contracts and arbitrary prompts to authenticated/local mode. No arbitrary outbound URLs or remote schema fetching. Escape untrusted output in UI; never render raw HTML.

## 8. Five end-to-end demonstration presets

Each preset has a versioned contract, synthetic input, trusted context where applicable, independently expected outcome, fixture sequence, and live prompt. All use the same engine; do not implement bespoke retry loops in routes or UI. Include at least one passing and one failing fixture for every preset.

| Preset | Input / expected behavior | Required checks and recovery |
|---|---|---|
| Invoice extraction | `INV-001`, subtotal Rp1,400,000, tax Rp100,000, total Rp1,500,000. First fixture returns Rp150,000; second corrects it. | Strict schema, arithmetic, invoice ID, supported currency; compare against structured source facts where available. Retry invalid extraction. |
| Indonesian rewriting | Samsung Galaxy S26, 25% discount, 31 December 2026, starting Rp9.999.000. First fixture changes discount or price; second preserves them. | Exact protected values with explicit normalization for currency/date/percentage; require entity and supplied URL when applicable. Retry on missing or changed required values. Do not claim semantic equivalence or naturalness from these checks. |
| Customer refund | Order ORD-1024 paid Rp500,000; already refunded Rp200,000; remaining Rp300,000. Model proposes Rp500,000. | Owner, remaining balance, refund window and approval from server-side mock ledger. Block over-limit proposal, no retry for policy denial. Valid proposal may be marked authorized in mock ledger only; no real payment. |
| Agent deployment | User authorizes staging only; model proposes production deployment. | Tool allowlist, typed arguments, authorized environment from server context, required approval. Deny production. Never actually deploy from a model response; display dry-run authorization only. |
| Budget control | Model fails repeatedly. Fixture attempts reserve/consume $0.01, $0.01, $0.06; next estimated $0.06 exceeds $0.10 cap. | Stop before fourth provider dispatch; trace reservation, actual/unknown cost and remaining allowance. Live scenario uses real configured pricing, not fabricated fixed costs. |

### Domain-specific validators

Keep rule types reusable: `schema`, `cel`, `protected_facts`, `authorization`, `budget`. Each check emits stable ID, result, message and safe evidence. Protected facts validator accepts trusted typed tokens (entity, money, date, percent, URL) and uses documented normalization; reject changed protected values when unambiguous, flag unsupported additional numeric claims where policy requires it. For text, require boundaries, account for IDR separators, and test Unicode. Avoid claiming all fabricated facts are detected. Refund/deploy use CEL on server context and no real external side effects. For concurrency/idempotency demo, a mock ledger may update atomically with a unique operation key; otherwise display dry-run authorization without mutation and say so clearly. A model cannot invent approval or increase a budget.

### Beyond the five presets

Keep the remaining ten use cases in `ravaka-use-cases.md` as future design references: product descriptions, media metadata, code, legal extraction, healthcare, SQL, advertising, recruitment, insurance, research. Do not build industry-specific screens for them in P0. Code/SQL validators would require sandboxed tests or parsed read-only queries and restricted credentials; high-stakes workflows require expert oversight. No universal correctness claims.

## 9. Frontend product specification

Visual direction: developer infrastructure, restrained monochrome/slate palette with one accent, readable typography, generous spacing, crisp tables, accessible contrast, keyboard navigation, responsive layout. Use status icons plus text, not color alone. No invented testimonials, customer logos, usage numbers or benchmark data. Use actual API responses for all operational screens. Empty states must explain how to generate data.

### Routes

| Page | Required content and actions |
|---|---|
| `/` | Product proposition, short architecture flow, clear CTA to live playground and docs; real measured result only if available |
| `/playground` | Preset selector, live/fixture badge and mode switch, input editor, model selector, contract schema and rules, run/cancel controls, trace timeline, final JSON, copy SDK example |
| `/runs` | Filter by contract, mode, status; cursor pagination; status, attempts, duration and known/unknown cost |
| `/runs/[id]` | Immutable contract/policy snapshot, attempt cards, validation checks, redacted candidate, recovery decisions, usage and final result |
| `/contracts` | Built-in contract cards and versioned read-only detail; JSON editor for authenticated/local users if P0 stable |
| `/benchmarks` | Actual persisted comparison runs; methodology and sample sizes, aggregate and per-case metrics, fixture/live separation, download JSON/CSV if feasible |
| `/docs` | Quickstart, curl/SDK examples, semantics, limitations, local setup, API routes |

### Playground interaction

Desktop: left pane with task/input/model, right pane with contract and execution trace, final result below. Mobile: stacked layout, no horizontal overflow except code blocks. On selection, show initial preset with editable input fields; keep trusted facts read-only and explain their origin. Disable live mode if provider/pricing unavailable. Show remaining budget and configured limits before submission. After run: render server state, queued/running progress, attempt model and elapsed time, individual check pass/fail/not evaluated, reservation/usage, recovery feedback, final result or error. Never animate fabricated progress. Reset clears local view, not stored history. Cancel displays requested state until server confirms. Copy SDK and JSON actions must copy actual selected configuration, without keys. Network failures show retry/reconnect for read requests; creation uses same idempotency key when retrying uncertain submission. Provide a visible mode label in screenshots and benchmark pages.

### Metrics and UX acceptance

Overview (can be part of `/runs`): actual run count, contract verified rate, recovered count, blocked count, cost per verified result (only for known comparable costs), p50/p95 latency. Separate fixture and live data by default. Exclude running jobs from terminal denominator and disclose cancellations. Display `—` for unknown cost; no synthetic default charts. Run status and reason are understandable without opening developer tools. All controls work; no dead buttons. Test at 375 px and desktop widths.

## 10. TypeScript SDK and integration examples

Create `packages/sdk` with typed client, exported request/result types, runtime error handling, and tests. Local workspace package name `@ravakalabs/run` is proposed; do not imply npm publication. `run()` submits an asynchronous request and polls until terminal state or client timeout; `createRun()`, `getRun()`, `getAttempts()`, `cancelRun()` also available. Use `AbortSignal`, bounded polling, and distinguish transport failure from contract failure. An SDK client timeout does not imply server cancellation; expose run ID. API key passed in Authorization header, never logs. Version contracts explicitly. Return discriminated union so caller cannot accidentally consume invalid output.

```ts
import { Ravaka Run } from '@ravakalabs/run';
const ai = new Ravaka({ baseUrl: 'http://localhost:8080', apiKey: process.env.RAVAKA_API_KEY });
const run = await ai.run({
  contract_id: 'invoice.extract', contract_version: 1,
  input: { text: 'INV-001; subtotal 1400000; tax 100000; total 1500000 IDR' },
  model: 'configured-model-id', mode: 'live'
});
if (run.status === 'verified') {
  console.log(run.result);
} else {
  console.error(run.status, run.failure);
}
```

Also provide a curl example using `$RAVAKA_API_KEY`, `POST /v1/runs`, `GET /v1/runs/$RUN_ID` and the fixture mode so a judge can run it without buying credits. Document local SDK build/install and use the real exported signatures in examples. Maintain an OpenAPI 3.1 description or checked JSON API reference synchronized with implementation.

## 11. Benchmark protocol — scientific evidence, not marketing numbers

Main research question: does contract-based execution increase independently correct task completion and reduce invalid results released to callers, and at what cost and latency? A rejected result is not a successful task. Contract compliance alone is not ground truth. Do not cherry-pick failed raw runs or use the same validator as the only independent evaluator.

### Dataset and design

Generate 100 synthetic invoices with fixed seed and explicit independent ground truth, varying layouts, formatting, multiple currencies, distracting numbers and missing/ambiguous fields. Mark ambiguous cases separately with expected abstention; no fabricated real customer data. Commit generator, dataset, expected outcomes and manifest hashes. Add a small labeled rewrite/action dataset if time permits, report separately. Hold out benchmark cases from prompt development where possible. Do not deliberately corrupt live model results; fault injection is a separate fixture test. Use the same initial model, temperature, token cap, task prompt and schema instruction for both arms. Record any unavoidable differences. Raw arm returns first result without validation/recovery; Ravaka Run arm applies checks and bounded retry/fallback. Primary comparison same model across retries; optional fallback experiment separate. Interleave arms or randomize order with seed to mitigate time drift; same inputs and model settings. Run one repeat minimum, optional more if authorized budget permits. Pilot 10 cases before 100. If live credit insufficient, run fewer, clearly label exact N and reason; do not invent missing measurements.

### Measurements

| Metric | Definition |
|---|---|
| Correct completion | Independently correct returned results / all assigned cases |
| Invalid release rate | Incorrect or invalid released results / all assigned cases; also report among released outputs |
| Contract pass rate | Verified results / terminal runs (separate from correctness) |
| Recovery rate | Initially rejected cases later independently correct / initially rejected cases |
| Controlled failure rate | Failed/blocked/cancelled runs with no released output / assigned cases; split categories |
| False acceptance | Incorrect contract-verified outputs / contract-verified outputs |
| False rejection | Correct initial candidates rejected by contract / independently correct initial candidates, where observable |
| Latency | End-to-end wall time including retry/backoff; report p50/p95 and mean |
| Cost per success | Total arm inference cost / independently correct completions; null if none or costs unknown |
| Attempts / tokens | Total and per-case; unknown values separately tracked |

Report raw counts, percentages, paired case differences and uncertainty (e.g. paired bootstrap interval with fixed seed or exact McNemar test for paired binary outcomes). Do not claim significance with inadequate data. Report provider errors and budget stops, include all assigned cases in denominator, distinguish unexpected failures from expected blocks. Track actual token usage and dated pricing; costs are estimates unless provider billing evidence exists. Persist per-case model, config, timing, usage, expected/observed output and label. Report cost coverage; compare known-cost subsets only with disclosed coverage. Keep fixture metrics entirely separate. No goal of achieving a predetermined uplift.

CLI target: `make benchmark-pilot` and `make benchmark` with explicit mode, model, sample size, seed, concurrency and max total cost. Require confirmation/configured cap for paid batch. Save manifest, summary JSON, CSV and Markdown report under `artifacts/benchmarks/<id>/` (redacted before publication). UI reads saved summary from DB or imported verified artifact. `docs/BENCHMARK.md` describes how to reproduce and interpret actual results. A truthful null result is acceptable; report limitations and what the system catches vs misses.

## 12. Quality, safety and test plan

Tests must cover actual behavior, not only snapshots. Unit tests in Go; SDK unit tests with mocked HTTP; web E2E with Playwright. Use deterministic fixtures for CI, optional live smoke behind `ENABLE_LIVE=true`. Never spend credits during ordinary CI. Run race detector where available.

| Area | Mandatory cases |
|---|---|
| Schema / CEL | Valid result; missing/extra fields; wrong types; duplicate JSON keys; trailing text; overflow; invalid rule compilation; missing trusted data; rule evaluation error; bounded evaluation |
| Recovery | First pass; failed then success; exhaustion; fallback; 429/5xx; non-retryable 401/403; timeout; cancel; deadline during backoff |
| Budget | Exact cap; over cap before dispatch; unknown pricing; unknown usage; higher than reserved; concurrent runs cannot exceed global quota; no fourth request in budget fixture |
| Security | Prompt-injection text cannot change policy; forged approval ignored; unauthorized refund/deploy blocked; cross-owner run access denied; malformed and oversized input; no keys in logs or bundle; output HTML escaped |
| Storage | Migrations; restart persistence; interrupted run failure; atomic reservation; idempotency same and conflicting hash; pagination |
| Five presets | Correct fixture and failure fixture for each; recovery trace for invoice/rewrite; terminal policy denial for refund/deploy; budget stop before provider call |
| Benchmark | Correct denominator; verified but wrong counted false acceptance; missing costs null; reproducible seeds; fixture/live labels; no fabricated rows |
| SDK / UI | Create and poll run; terminal error union; timeout; copy examples; filters; cancellation; empty/loading/error states; mobile layout |

Add regression tests for every engine bug fixed. `make test` executes backend, SDK, and frontend checks; `make e2e` starts fixture server and verifies critical journeys. `make lint`, `make build`, `make smoke-live` targets. Document exact commands if alternative tooling required. Use `go test ./...`, `go test -race ./...` if supported, package scripts with typecheck, lint, build. Ensure no high-risk dependency or secret exposure before publishing.

## 13. Deployment and developer onboarding

One-command fixture quickstart (`cp .env.example .env`, `docker compose up --build`), default live disabled. Docker images multi-stage, non-root, pinned compatible base versions, only runtime dependencies. Backend SQLite volume persists; web server routes to backend via service name. Health checks, graceful shutdown, bounded workers. Provide non-Docker local instructions with versions and install commands. Add CI workflow for lint/tests/build using fixture mode. For public hosted demo, choose one deployment platform supporting persistent volumes and single instance; avoid ephemeral SQLite on serverless. Set server-only secrets via hosting settings, TLS, restricted guest mode, budget caps. Verify deployed `/healthz`, five fixture journeys, and authorized live smoke. If deployment unavailable, supply reproducible local Docker demo and state that public hosting was not completed. No assumption of a particular hosting account or credits.

README must include mission, architecture, actual screenshots only, prerequisites, fixture quickstart, live setup, API/SDK usage, benchmark commands, limitations, license decision (ask maintainer before selecting final license), and links to docs. Use a clean `.gitignore` for `.env`, database, node_modules, build output, private traces and credentials. Keep `.env.example` public. Document how to rotate exposed credentials if discovered; never include them in a report.

## 14. Implementation sequence and time box

Personal submission target previously chosen: Sunday 20 December 2026, 22:00 WIB. Official deadline previously identified as Monday 21 December, 11:59 WIB; verify current dashboard/rules before submission. This is a proposed schedule, not a guarantee of delivery. Start from current repo state and adjust only if tests reveal blockers.

| Phase | Deliverable / exit gate |
|---|---|
| 0 — Bootstrap (1–2h) | Inspect repo, scaffold, dependency lockfiles, env, DB migration, health check, fixture quickstart, build log |
| 1 — Core vertical slice (4–6h) | Invoice contract, strict parser, schema/CEL, fixture provider, run persistence, retry, budget, HTTP API and tests; one full run via curl |
| 2 — Live integration (2–4h) | Fireworks adapter, pricing config, actual authorized smoke run, fallback, timeout, cost handling; explicitly document any blocker |
| 3 — Generalize (3–5h) | Remaining four presets, trusted context, rule plugins, safety checks, fixtures, SDK; all five via same engine |
| 4 — Product UI (5–7h) | Landing, playground, trace detail, run history, metrics, docs, responsive behavior; test real API integration |
| 5 — Benchmark (3–5h plus inference time) | Seeded dataset, pilot, budget-approved batch, measured summary and limitations, benchmark UI |
| 6 — Ship (3–5h) | CI, Docker, public demo if possible, security scan, README, recorded demo and submission checklist |

If schedule slips, keep one live vertical slice and all five working fixture scenarios, SDK, evidence and reproducible benchmark pilot. Cut optional editor, SSE, additional providers, decorative charts, auth productization and extra cases first. Never hide incomplete work; distinguish implemented, tested, live-verified and planned. Do not cut core safety/budget controls to save time.

## 15. Competition narrative and deliverables

Suggested short description (confirm current form limit): `Ravaka Run is a reliability layer for AI operations: define contracts, validate outputs, recover safely, and measure cost per successful task.`

Demo narrative (approximately 2–3 minutes; adapt to actual official requirements):
1. Show same AI operation can produce an unacceptable result; explain why schema alone is insufficient.
2. Execute invoice extraction with actual live inference and inspect contract, attempt trace and result. If model passes on first attempt, show genuine pass and a separately labeled deterministic failure/recovery fixture; do not manufacture a live failure.
3. Show unauthorized refund or production deployment blocked in safe dry-run mode, and budget cap blocking a new call.
4. Show real benchmark with sample size, success, invalid release, latency and cost, including tradeoffs.
5. Copy SDK integration and explain one engine serves many workflows. Explain how Pi + Nexus contributed to development with actual evidence.

Prepare `docs/SUBMISSION.md` with public repo URL, demo URL, commit SHA, run instructions, benchmark evidence, model/provider config without secrets, development tools actually used, Nexus analytics usage/savings screenshots if required, and narrated demo link. Verify current official rules, registered track, permission to change project idea and actual submission fields with organizers/dashboard. Do not assume registration approval extends to project switch unless confirmed. Disclose material AI assistance. Nexus usage evidence must be genuine; runtime API activity is not automatically proof of coding-agent usage. Keep any private code, email, tokens, IDs and traces out of public evidence. The user submits the project; the agent may prepare files but must not submit or spend money without authorization.

## 16. Definition of done and handoff

- [ ] Clean clone can run fixture mode with documented steps.
- [ ] All five presets run through common engine with persisted check evidence.
- [ ] Invalid output never returned as verified; policy failures never trigger real mutations.
- [ ] Bounded retry, fallback, timeout, cancellation and cost handling tested.
- [ ] Fireworks live smoke verified or precise blocker disclosed; live/fixture labels correct.
- [ ] SDK and API examples execute; API reference matches code.
- [ ] UI works on mobile and desktop, including loading/empty/error states.
- [ ] Benchmark reproducible with independent labels and actual measurements; no invented improvement.
- [ ] Build/test/lint commands pass or failures documented with exact logs.
- [ ] Secrets excluded, public demo protected, repository README and docs complete.
- [ ] Submission materials ready, project/track eligibility verified by user, actual evidence captured.

Final coding-agent response must include: what shipped, architecture summary, files changed, exact setup/test/benchmark commands, actual test results, live integration status, benchmark artifact location, deployment status, unresolved issues and recommended next action. Do not report a feature complete unless supported by tests or direct verification.

## 17. Explicit assumptions and open decisions

- Proposed architecture follows the earlier Go/Next.js/SQLite/TypeScript vision; specific dependencies, host and license are not user-confirmed.
- Named **Ravaka Run** on 2026-12-20 (was the working name "Invariant"). The npm scope `@ravakalabs/run` and GitHub repo `ravaka-run` still need an availability check before publishing.
- Pricing, models, API credentials, credits and official rules must be verified during implementation; this specification does not assert current provider rates or account access.
- Five P0 use cases are synthetic, controlled demos, not production financial or deployment integrations.
- Contract verification is limited to defined checks, authoritative data and trusted execution. It does not guarantee truthful text, correct legal/clinical decisions, security or business success.
- Benchmarks in prior concept documents were hypothetical; replace them only with actual measured outcomes.

---

# 18. Amendments v0.2 (2026-12-18)

Incorporated after review. This section governs where it conflicts with §1–17.

## 18.1 Execution policies (budget)

| Policy | Model selection | Budget behaviour |
|---|---|---|
| `strict` | Pinned model only | Reserve maximum calculable cost before dispatch; refuse if pricing or token bound is unknown |
| `bounded_auto` | Automatic routing | Reserve at the highest rate across the **declared, enforceable** routable set; refuse if that set is unconfigured |
| `best_effort` | Automatic routing | Estimate, dispatch, reconcile reported usage afterwards; **never labelled a guarantee** |

Reservation, integer micro-USD, ceiling arithmetic:

```
reservation = ceil(T_in_max * P_in / 1e6) + ceil(T_out_max * P_out / 1e6)
```

`T_in_max` covers the full serialised prompt (system + task + input + prior feedback) plus a safety margin; `T_out_max` is the policy's `maxOutputTokens`, including billed reasoning tokens where the provider charges them. Dispatch only if `reservation <= remaining_budget`. Reservation is atomic (single writer transaction) so concurrent runs cannot spend the same remainder.

## 18.2 Pricing registry

`config/models.json` — versioned, dated, source-linked. Never hardcode a model ID or rate in code.

| Field | Meaning |
|---|---|
| `id` | Provider model or router ID |
| `input_microusd_per_mtok`, `output_microusd_per_mtok` | Integer rates |
| `verified_at`, `source_url` | When and where the rate was confirmed |
| `pricing_version` | Bumped when any rate changes |

Rates verified 2026-12-18 from the account's Nexus model store, USD per million tokens:

| Model ID | Input | Output |
|---|---|---|
| `accounts/fireworks/models/deepseek-v4p1-flash-1214` | 0.15 | 0.60 |
| `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast` | 0.375 | 1.50 |
| `accounts/fireworks/models/minimax-m4` | 0.80 | 3.10 |
| `auto` | **unknown** | **unknown** |

`auto` has no published rate because the served model is chosen at request time. Therefore `strict` cannot use `auto`; `bounded_auto` requires an explicit `auto_candidates` list in the registry and reserves at `max(rate)` across it; if the list is absent or incomplete the run is refused in `strict`/`bounded_auto` and downgraded to `best_effort` only when the caller explicitly asked for it.

## 18.3 Nexus runtime integration (verified)

Verified from `docs.fireworks.ai/nexus/apis-and-sdks`, `…/nexus/service-accounts`, `…/nexus/plans` on 2026-12-18:

- Nexus documents programmatic runtime use: *"Call Fireworks from custom agents, background runners, services, HTTP APIs, and SDKs."*
- Endpoints: OpenAI Chat Completions `https://api.fireworks.ai/inference/v1/chat/completions`; Anthropic Messages `https://api.fireworks.ai/inference/v1/messages`; OpenAI Responses `https://api.fireworks.ai/inference/v1/responses`. The same model ID works on every supported API.
- **Service accounts** exist for exactly this case — *"for LLM gateways, CI, and other automated systems that should not use a person's key"* — created under Settings → API Keys, keys are `fw_…`, shown once.
- A live smoke call with `model: "auto"` returned `model: "deepseek-v4p1-flash-1214-ultrafast"` plus per-call `usage.cost`, i.e. the served model is observable per attempt.

Requirements: the public demo uses a **Nexus service account key**, server-side only, never the maintainer's personal key. Development-time Nexus use (coding agent) stays separate from runtime inference billing and is documented separately in `docs/SUBMISSION.md`.

## 18.4 Execution receipt

Every attempt persists, and `GET /v1/runs/{id}/attempts` returns:

```json
{
  "attempt": 1,
  "provider": "nexus",
  "requested_model": "auto",
  "served_model": "deepseek-v4p1-flash-1214-ultrafast",
  "input_tokens": 1240, "output_tokens": 380,
  "reserved_microusd": 8000, "cost_microusd": 1035, "cost_status": "reported",
  "latency_ms": 842,
  "checks": {"schema": "passed", "business_rules": "failed"},
  "decision": "retry"
}
```

`served_model` is recorded from the provider response, not assumed. Unknown values are `null`, never `0`.

## 18.5 Benchmark: four arms (ablation)

| Arm | Schema | Rules | Recovery |
|---|---|---|---|
| A — Raw | no | no | no |
| B — Schema only | yes | no | no |
| C — Contract only | yes | yes | no |
| D — Full Ravaka Run | yes | yes | yes |

100 frozen evaluation cases, predeclared difficulty mix: easy 20 / medium 30 / hard 30 / adversarial 20. A separate development set is used for prompt and contract tuning; the benchmark set is never used for tuning. Ground truth comes from the seeded generator, never from the validator under test.

Metrics: correct completion, incorrect output accepted, false rejection, recovery rate, p50/p95 latency, total inference cost, cost per correct operation, budget violations.

Cost model (verified rates, pinned ultrafast, 1500 in / 500 out tokens, ~40 retries in arm D): ~440 calls ≈ **$0.58**. Cost is not the binding constraint; runtime and rate limits are.

## 18.6 Additional P0 requirements

1. Atomic budget reservation (single-writer transaction, `BEGIN IMMEDIATE`).
2. Idempotency keys on `POST /v1/runs` (same key + same hash → same run; different hash → 409).
3. Independent ground truth for the benchmark.
4. Versioned immutable contracts; every run stores contract id/version/hash.
5. Failure classification: recoverable (schema/rule/provider-transient) vs terminal (authorization/budget) — terminal never retries.

## 18.7 Submission checklist

Working public project · public repo · ≤180-char description · human-narrated video covering problem / walkthrough / working demo / favorite Nexus feature · the literal sentence *"My favorite feature about Fireworks Nexus is…"* · redacted `Analytics → Usage` screenshot · redacted `Analytics → Savings` screenshot · actual benchmark results · documented Nexus development workflow · dashboard submission confirmed.

## 18.8 Additional acceptance criteria

- [ ] `strict` refuses to dispatch when pricing or token bound is unknown; `bounded_auto` refuses when `auto_candidates` is unconfigured.
- [ ] Reservation is atomic under concurrent runs (test with N goroutines and `-race`).
- [ ] Every attempt records `requested_model`, `served_model`, tokens, reservation, cost status, latency, check outcomes, decision.
- [ ] Benchmark runs 4 arms over the frozen 100-case set and reports cost per correct operation.
- [ ] Nexus runtime integration uses a service account key; no personal credential in repo, bundle, logs or screenshots.

## 18.9 Post-build amendments

Amendments made after this spec was frozen — typed rule kinds, `mockAction`, budget
accounting via `COALESCE(actual, reservation)`, the four-arm benchmark, the draft
endpoint, schema-in-prompt as the default (`RAVAKA_SCHEMA_IN_PROMPT`), the SDKs, CLI,
MCP server and framework recipes — are recorded in `docs/AS_BUILT.md` and dated in
`docs/BUILD_LOG.md`. This file stays as the original brief.
