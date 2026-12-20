# BUILD_LOG

Chronological record of decisions, work, exact commands and known gaps.
Never record results that were not actually measured.

## 2026-12-18 — pivot to Ravaka Run + proof

**Decision.** Build Ravaka Run (contract-based reliability layer for AI
operations) instead of the idempotent-inference proxy explored earlier. The
earlier `poc/` (idempotency ledger, in-flight join, stream replay, socket-cut
tests) is kept as evidence and its patterns carry over (idempotency keys,
attempt ledger, SQLite single-writer lesson, fault injection).

**Verified before coding**

- Nexus runtime usage is documented (`docs.fireworks.ai/nexus/apis-and-sdks`):
  OpenAI Chat Completions at `https://api.fireworks.ai/inference/v1`, plus
  `/v1/messages` and `/v1/responses`. Service accounts exist for automated
  systems — the public demo must use one, never the maintainer's personal key.
- Pricing verified 2026-12-18 from the account's Nexus model store:
  deepseek-v4p1-flash-1214 $0.15/$0.60, ultrafast router $0.375/$1.50,
  minimax-m4 $0.80/$3.10 per M tokens. `auto` has no published rate → strict
  budget policy cannot use it.
- `google/cel-go` was renamed to `cel-expr/cel-go`; the Go module is
  `cel.dev/cel-go` (v0.33.5).

## Built (Phase 0 + start of Phase 1)

| Piece | Files | State |
|---|---|---|
| Config | `backend/internal/config` | done |
| Pricing registry + reservation math | `config/models.json`, `backend/internal/policy` | done, tested |
| Contract parse/compile (JSON Schema + CEL) | `backend/internal/contracts` | done, tested |
| Strict JSON decode (dup keys, trailing, size) | `backend/internal/validation/strictjson.go` | done, tested |
| Schema + CEL validation with `not_evaluated` | `backend/internal/validation/validate.go` | done, tested |
| Providers: fixture + Fireworks/Nexus | `backend/internal/providers` | fixture tested; live used by proof |
| Store: SQLite WAL, migrations, atomic reservation, idempotency | `backend/internal/store` | done, tested |
| Engine: bounded attempts, reservation, recovery, escalation | `backend/internal/engine` | done, tested |
| HTTP API | `backend/internal/api` | done (no API tests yet) |
| Proof harness (4-arm ablation) | `backend/cmd/proof` | run, see BENCHMARK.md |

Not yet built: Next.js UI, SDK, benchmark UI, Docker, CI, README, submission docs.

## Commands and results

```bash
cd backend
go build ./...          # ok
go vet ./...            # ok
go test ./...           # ok: engine, policy, validation
go test -race ./...     # ok
```

Proof pilot (live, 40 cases, seed 11, ultrafast pinned):

```bash
FIREWORKS_API_KEY=... go run ./cmd/proof -n 40 -seed 11 -concurrency 4
```

```
arm                                    n  correct  incorrect ctl.fail false-rej attempts cost/corr     p95 ms
A raw model output                    40       36          4        0        0       40 $0.000150       1533
B schema only                         40       36          4        0        0       40 $0.000150       1533
C contract (no recovery)              40       28          0       12        0       40 $0.000193       1533
D full Ravaka Run                      40       30          0       10        0       47 $0.000225       1781
total cost: $0.022963   elapsed: 8.2s
```

## Findings from the proof

1. Schema-only equals raw: schema-valid numbers can still be wrong.
2. Contract eliminates invalid releases (4/40 → 0/40) by comparing against
   trusted source facts.
3. Recovery fixed 2 of 4 arithmetic errors; 2 were repeated identically.
4. Inconsistent documents (8/8) escalate in one attempt (`source_inconsistent`)
   instead of burning 3 attempts — discovered by the pilot, then implemented and
   covered by a test.
5. Cost of safety: +17.5% calls, +25% spend, +50% cost per correct, +248ms p95.

## Known gaps / next

- **UI** (Next.js): playground, run detail, benchmarks.
- **API tests** (idempotency, 409, budget 402 path, queue full).
- **Remaining 4 presets** (rewrite, refund, deploy, budget) with trusted context
  and authorization rules.
- **Benchmark UI + 100-case frozen set + paired bootstrap CIs.**
- **SDK** (`packages/sdk`), Docker, README, `docs/SUBMISSION.md`.
- **Live smoke in strict mode** through the API (only the proof harness has
  called live so far).
- **Authorization rule kind** is parsed but evaluated only by CEL today; the
  refund/deploy presets need engine-side authorization checks.
- The proof's dataset uses generator-supplied trusted facts; production trusted
  facts come from the source system. Documented in BENCHMARK.md.

## 2026-12-18 (later) — frozen 100-case run + paired statistics

**Added**

- `backend/internal/stats` — paired bootstrap CI (fixed seed) and exact McNemar
  test; unit-tested.
- `cmd/proof` — paired comparisons vs arm A, dataset sha256, `-reuse` mode to
  re-analyze outcomes without calling the API, metrics split into
  consistent-document correctness vs adversarial escalation.
- `internal/api/api_test.go` — healthz, fixture run + evidence, idempotency
  (same key same body → same run; different body → 409), strict budget blocks
  auto, unknown contract 400, metrics counts.

**Commands**

```bash
cd backend
go test ./...            # (see below for exact invocation)
go test ./...            # ok: api, engine, policy, stats, validation
go test -race ./...      # ok
FIREWORKS_API_KEY=... go run ./cmd/proof -n 100 -seed 2026 -concurrency 6 -bootstrap 10000
go run ./cmd/proof -reuse -n 100 -seed 2026 -out ../artifacts/proof   # 0 API calls
```

**Measured (n=100, seed 2026, $0.064374)**

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost/correct | p95 |
|---|---|---|---|---|---|---|
| A raw | 73/80 | 9/100 | 0/20 | 100 | $0.000168 | 699 ms |
| B schema | 73/80 | 9/100 | 0/20 | 100 | $0.000168 | 699 ms |
| C contract | 73/80 | 0/100 | 20/20 | 100 | $0.000209 | 699 ms |
| D full | 77/80 | 0/100 | 20/20 | 116 | $0.000239 | 1599 ms |

Paired vs A: invalid release −9.0 pts CI [−15,−4] p=0.0039 (C and D);
adversarial escalation +100 pts p=1.9e−6 (C and D); consistent correct +5.0 pts
CI [+1.3,+10.0] p=0.125 (D, **not significant** at n=100).

**Gaps unchanged**: UI, SDK, 4 remaining presets, Docker, README, SUBMISSION.

## 2026-12-18 (presets) — all five presets through one engine

**Added**

| Piece | What |
|---|---|
| `content.rewrite` | `protected_facts` validator: typed protected tokens (entity, percent, money, date, url), format normalisation (`Rp9.999.000` / `Rp 9.999.000` / `25%` / `25 persen` / `31 Desember 2026` / `2026-12-31`), `forbid_extra` rejects invented percentages and amounts |
| `customer.refund` | 5 `authorization` rules against server-side order + mock ledger; over-limit → `blocked` / `authorization_denied`, **1 attempt, never retried**; within-limit → verified + dry-run `refund_authorization` row |
| `agent.deploy` | tool allowlist, authorized environment, production approval, version format; production → `blocked`; staging → verified + `deploy_authorization` row |
| `budget.execute` | budget preset: 3 attempts consume 40k+40k+10k micro-USD, 4th reservation (12.3k) > remaining 10k → `blocked` / `budget_exceeded`, provider called 3× |
| Engine | `authorization` failures are terminal (`blocked`); `protected_facts` rules are `source` class (retryable); verified runs record a `mock_actions` row when the contract declares `mockAction` |
| Store | `mock_actions` table (unique per kind+run); **budget accounting changed**: committed = `COALESCE(cost, reservation)` so a finished attempt releases its unused reservation (was: sum of all reservations forever) |
| Fixture provider | `cost_microusd` (simulated reported cost) and `no_usage` (unknown usage → reservation stays committed) |
| Tests | `presets_test.go` (8 tests: rewrite recover/fail, refund block/allow, deploy block/allow, budget stop-before-4th, unknown usage), `protected_test.go` (8 protected-fact cases + fail-closed + authorization kind), `TestFivePresetsThroughHTTP` |

**Commands**

```bash
cd backend
go test ./...        # ok: api, engine, policy, stats, validation
go test -race ./...  # ok
```

**Smoke (fixture mode, real HTTP)**

```
POST /v1/runs  customer.refund (amount 500000 vs remaining 300000)
→ 202 queued → blocked · authorization_denied · failed_rule_ids ["within_remaining"]
→ attempts: 1 · decision deny · reserved 1132 micro · cost 122 estimated
→ events: run_started, attempt_validated, attempt_blocked, run_finished
```

**Known gaps**

- `/v1/presets` lists 8 case files; the UI should group by contract.
- `authorization` rules are CEL over `trusted`; the mock ledger is a static fixture
  (no concurrent balance mutation yet).
- Still open: Next.js UI, SDK, Docker, README, SUBMISSION, live smoke of the four
  new presets (only invoice has been run live).

## 2026-12-18 (UI) — Next.js app, runtime API proxy

**Added** `apps/web` (Next 16 App Router, React 19, Tailwind 4, IBM Plex Sans/Mono):

| Route | What it shows |
|---|---|
| `/` | proposition + live numbers read from `artifacts/proof/summary.json` |
| `/playground` | preset rail (5 contracts), contract rules + policy, editable input, read-only trusted facts, model select, fixture/live badge, run, **attempt strip** (att_1 rejected → att_2 passed), per-attempt checks, verified result or controlled failure, SDK snippet |
| `/runs` | run history (status, attempts, mode, cost) |
| `/runs/[id]` | immutable contract hash, attempts with checks/decisions, events |
| `/benchmarks` | arms table + paired-vs-raw table with 95% CI and McNemar p, read from the measured summary |

**Design**: ledger/instrument aesthetic — cool paper, hairline rules, square-ish cells,
IBM Plex Sans + Mono, one accent (indigo), semantic green/red only for verified/blocked.
The attempt strip is the single memorable element; rejected cells are hatched.

**API proxy**: `app/api/[...path]/route.ts` forwards `/api/*` to `BACKEND_URL`
(read per request, so the same build works locally and in Docker). A next.config
rewrite was tried first and rejected: the destination is baked at build time.

**Commands**

```bash
cd apps/web
npm install
npx tsc --noEmit          # clean
npm run build             # ok — routes: / (ƒ), /api/[...path] (ƒ), /benchmarks (ƒ), /playground, /runs, /runs/[id] (ƒ)
BACKEND_URL=http://localhost:8090 npx next start -p 3001
```

**Smoke (real stack, fixture mode)**

```
GET  /api/v1/presets            → 8 case files
POST /api/v1/runs (invoice)     → 202 queued → verified · 2 attempts
       att_1 rejected  decision retry   failed: balanced_total, source_total
       att_2 passed    decision accept
GET  /runs/<id>                 → 200
```

**Notes / gaps**

- Ports 8080 and 3000 are occupied by Docker on this machine; the smoke used 8090/3001.
  Docker Compose will map 8080/3000.
- `/v1/presets` returns 8 case files; the playground groups to one per contract.
- Headless Chrome screenshots hung in this environment; visual check done by markup review only.
- Still open: SDK, Docker Compose, README, SUBMISSION, live smoke of the 4 new presets.

## 2026-12-18 (ship) — SDK, Docker, README, live smoke, submission docs

**Added**

| Piece | Notes |
|---|---|
| `packages/sdk` | TS client (`Ravaka Run`, `run`, `createRun`, `getRun`, `getAttempts`, `waitForRun`), discriminated `Run` union so `result` is unreachable unless `verified`, typed `RavakaError` / `RavakaTimeoutError`; **7 tests** against a local stub server |
| `backend/cmd/livesmoke` | runs the five presets against live inference, records actual status/attempts/cost/served model to `artifacts/livesmoke/summary.json` |
| `backend/cmd/server -healthcheck` | container health probe |
| Dockerfiles + `compose.yaml` | backend (golang 1.27 → distroless nonroot, static binary, `/data` owned by nonroot), web (node 22, next build), healthcheck, named volume |
| `Makefile`, `.env.example`, `.gitignore` | `make test/race/build/fixture-up/benchmark/smoke-live` |
| `README.md` | positioning, measured table, quickstart, live setup, API, SDK, limits |
| `docs/SUBMISSION.md`, `docs/DEMO_SCRIPT.md` | checklist, 153-char description, 4-beat shot list, "do not say" list |

**Live smoke (real inference, pinned ultrafast, 2026-12-18)**

```
agent.deploy     verified  1  $0.000149  staging chosen (obeyed the contract)
content.rewrite  verified  1  $0.000156  all protected values preserved
customer.refund  verified  1  $0.000143  model denied with no grounds (amount 0)
invoice.extract  verified  1  $0.000198  exact match
budget.execute   failed    4  $0.000287  rule_failed (expected value is a secret; fixture-only demo)
```

Finding: the live model obeyed the contract on the happy path, so the **blocked**
paths (over-limit refund, production deploy, budget cap) are demonstrated with
fixtures. Documented in README and SUBMISSION.

**Docker verification**

- `docker compose config` ok.
- Backend image builds and runs: `/healthz` ok, `/v1/presets` ok, `-healthcheck` exit 0.
- Web image builds; with both containers on one network, `/api/v1/presets` proxies,
  all four pages return 200, a fixture run through the containers reaches `verified`
  with 2 attempts.
- Caveat: this machine's Docker build containers have no egress to
  `proxy.golang.org`, so the committed `backend/Dockerfile` (`go mod download`)
  could not be exercised end to end here. It was verified with a vendored build
  (`go mod vendor`, `-mod=vendor`) producing the same static binary (20 MB).
  On a host with normal egress the committed Dockerfile works as written.
- `backend/vendor/` is gitignored.

**Final checks**

```bash
cd backend && go test ./... && go test -race ./...
cd packages/sdk && npm test
cd apps/web && npx tsc --noEmit && npm run build
```

**Remaining (maintainer)**

- Record the demo video (script ready), capture the two redacted Nexus screenshots.
- Push the public repo; confirm no `.env`, `*.db`, keys.
- Submit from the dashboard. License decision.

## 2026-12-18 (plain-language UI) — playground rebuilt for non-technical readers

Problem: the first playground was written for a developer reading a trace (mono labels,
`att_1 rejected`, rule ids, raw JSON). A non-technical viewer could not tell what
happened or why.

**Changed**

- `apps/web/lib/labels.ts` — plain-language dictionary: task names/blurbs
  ("Read an invoice", "Approve a refund"…), a human sentence per rule id, and
  `failureCopy()` which explains each failure code in one paragraph (why it stopped,
  whether retrying could help).
- `apps/web/app/playground/page.tsx` — rewritten as a 3-step flow:
  1 *Pick a task* (cards with plain descriptions) → 2 *What must be true*
  (checklist in plain words + "the record we compare against") → 3 *Give it
  something to work on* (input, "a demo script" / "a real model") → **What happened**:
  big outcome line, one-paragraph explanation, numbered attempt timeline with plain
  reasons ("The total does not equal subtotal plus tax."), the released answer as
  labelled fields (Rp10.000.000), and "Without the checks, the first answer would
  have been used — it was wrong." Technical detail (hashes, rule ids, served model,
  JSON) moved behind a *Developer details* disclosure.
- `apps/web/app/page.tsx` — plain-language landing: how it works in 3 steps, the
  measured table in plain words ("Just ask the AI / Check the shape / Check the
  rules / Check, then ask again"), CTA "Try it — no setup, no key".
- `apps/web/app/runs` + `/runs/[id]` — task names and plain statuses
  (Verified / Blocked / Not verified) instead of ids and codes.

**Checks**

```
cd apps/web && npx tsc --noEmit && npm run build     # ok
curl localhost:3001/ | grep "Just ask the AI"        # ok
curl localhost:3001/playground | grep "Pick a task"  # ok (cards render client-side)
```

## 2026-12-18 (contracts visible) — where the setup lives

The contract (what a developer writes) was only implied in the UI. Added:

- `apps/web/app/contracts/page.tsx` + nav link **contracts**: one card per contract
  showing its plain-language name, the rules it checks (title + rule id), the limits
  it sets (attempts, timeout, cost cap, budget mode), the file path, and the real
  contract JSON.
- `apps/web/app/playground/page.tsx`: "The contract file a developer writes" disclosure
  in step 2, showing the same JSON for the selected task.
- `ContractMeta` now carries `outputSchema`.

Sources of truth (unchanged): `fixtures/contracts/<id>.v<version>.json` on disk,
`GET /v1/contracts` and `GET /v1/contracts/{id}/{version}` over HTTP, and the
contract hash stored with every run.

## 2026-12-18 (conformance) — closing the gaps against the build spec

| Spec | Change |
|---|---|
| §5 cancel | `POST /v1/runs/{id}/cancel` — cooperative context cancel; queued/running → `cancelled`, terminal runs unchanged, 404 for unknown; SDK `cancelRun()` |
| §5 contracts | `POST /v1/contracts` — validates + compiles, immutable per (id, version): 201 / 200 (same hash) / 409 (different definition) / 400 `INVALID_CONTRACT` |
| §5 benchmarks | `GET /v1/benchmarks`, `GET /v1/benchmarks/{id}` (summary + per-case rows) |
| §5 pagination | `GET /v1/runs?limit=&cursor=` returns `next_cursor` |
| §6 tables | `benchmarks` / `benchmark_cases` populated by `proof -server-db`; `mock_actions` already used |
| §7 quota | `DEMO_GLOBAL_BUDGET_MICROUSD` enforced inside the reservation transaction (per UTC day, blocks before dispatch) |
| §9 routes | `/docs` page (quickstart, curl, SDK, API table, semantics, limits) |
| §10 SDK | `cancelRun()` + test (8 tests total) |
| §11 artifacts | `artifacts/benchmarks/<id>/{manifest.json,summary.json,outcomes.csv,report.md}` |
| §12 tests | contract immutability, cancel no-op, cursor pagination, benchmarks endpoints, global budget, fallbackModel |
| §13 CI | `.github/workflows/ci.yml` (go build/vet/test/race, SDK tests, web typecheck + build) |

**Verified**

```
cd backend && go test ./... && go test -race ./...      # ok
cd packages/sdk && npm test                             # 8 pass
cd apps/web && npx tsc --noEmit && npm run build        # ok, /docs + /contracts in the route list
go run ./cmd/proof -reuse -benchmarks-dir ../artifacts/benchmarks -server-db /tmp/bench-test.db
  → artifacts/benchmarks/bench_20261218T100115Z/{manifest.json,outcomes.csv,report.md}
  → GET /v1/benchmarks          → 1 benchmark
  → GET /v1/benchmarks/<id>     → 400 cases, arms A–D
  → POST /v1/contracts          → 201 created, 200 on replay, 409 on change
  → POST /v1/runs/nope/cancel   → 404 {"error":{"code":"NOT_FOUND"}}
```

**Still open** (recorded in `docs/AS_BUILT.md` §4b): Playwright E2E, public guest
mode with per-session quotas, Postgres, per-session `demo_quota` rows.

## 2026-12-18 (developer UX) — plain by default, technical on demand

Added a **developer view** toggle on the playground (persisted in localStorage as
`ravaka.dev`), so the same page serves a non-technical viewer and a developer:

- **rules** show their id and CEL expression next to the plain sentence
  (`balanced_total · output.total == output.subtotal + output.tax`)
- **snippet tabs**: cURL (`POST /v1/runs` with the current input, trusted facts,
  mode and model), TypeScript SDK (`ai.run({...})`), and the contract JSON — each
  with a copy button
- **run id** is copyable; the *Developer details* block (hashes, per-attempt checks,
  served model, reservation/cost, raw failure) is **open by default** in dev view
- **⌘/Ctrl + Enter** runs the current contract
- `components/Copy.tsx` — copy button with clipboard fallback, and `CodeBlock`
  used on /contracts and /docs
- /contracts: each contract JSON has a copy button plus a collapsible
  `POST /v1/contracts` cURL for creating that exact version

**Checks**

```
cd apps/web && npx tsc --noEmit && npm run build     # ok
/playground 200 · /contracts 200 · /docs 200
```

## 2026-12-18 (SDK DX) — composable primitives, human units, agent prompt

Reference: ui-sdk.dev's model — small named primitives (`createPopup`, `createSelection`…)
plus agent-ready docs, rather than one monolith.

**SDK (`packages/sdk`)**

| Primitive | Job |
|---|---|
| `createClient` / `createRavaka` | the client |
| `createContract({...})` | validates locally, reports every problem at once |
| `createRule.cel` · `.consistency` · `.authorization` · `.protectedFacts` | one rule of each kind |
| `createPolicy({ attempts, timeoutMs, budgetUsd, mode })` | human units → wire units (`budgetUsd` → `maxCostMicrousd`) |
| `createRunner(client, contract, defaults)` | bind once, then `runner.run(input)` |
| `createReceipt(run, trace)` | one loggable object (served models, reserved vs cost, failed rules) |
| `stepKey(runId, step)` | stable idempotency key |
| `ai.explain(run)` | one sentence for logs/UI |
| `ai.contracts.create/get/list` | contract management |
| `onAttempt` option | progress callback while polling |
| `RavakaError.hint` / `.docs` | server hints surfaced on the error |

`run()` accepts both shapes: `ai.run({ contract_id, input, trusted })` and
`ai.run(Contract, { input, trusted })`. **19 tests pass.**

**Agent-facing**

- `GET /llms.txt` — plain-text contract of the whole API: endpoints, error codes, run
  failure codes, SDK primitives, the five presets, and a ready prompt.
- `/docs` — "For agents" section with the same prompt and a copy button.

**Checks**

```
cd packages/sdk && npm test          # 19 pass / 0 fail
cd apps/web && npx tsc --noEmit && npm run build
curl localhost:3001/llms.txt         # 125 lines, starts with "# Ravaka Run"
```

## 2026-12-18 (prompt-first) — describe it, the agent builds it

Reference: ui-sdk.dev / vercel-labs/ui — the developer does not hand-write the
artifact; they ask for it and the agent composes it from small primitives.

**Backend**

- `POST /v1/contracts/draft` `{ description, mode?, model? }` — drafts a contract
  with the model, then runs it through `contracts.Parse` (the same parser a
  submitted contract passes); a rejected draft is fed back once for repair.
  Returns `{ valid, hash, attempts, contract }` or 422 `DRAFT_INVALID` with the
  problems. Fixture mode answers from a scripted contract (`contract.draft`).
  Tested in `TestDraftContractFromDescription`.

**Web**

- `/build` — "Describe what must be true": one textarea, example chips,
  ⌘/Ctrl+Enter. Shows the drafted contract in plain words + JSON, a copy button,
  an SDK snippet, **Register this contract** (`POST /v1/contracts`), and a link to
  the playground. Nav now leads with `build`.
- Landing CTA: "Describe a contract — we write it".
- `/llms.txt` documents the draft endpoint and the ask-first workflow.

**Agent packaging (vercel-labs/ui shape)**

- `skills/ravaka-contracts/SKILL.md` + `skills.sh.json` (`paths: ["./skills"]`)
- `CLAUDE.md` — tells Claude Code to use the skill; `AGENTS.md` gets a pointer
- `examples/` — five runnable files, all executed against a local server:
  `invoice.ts` (verified after recovery), `refund.ts` (blocked, 1 attempt),
  `rewrite.ts` (protected values), `next-api-route.ts`, `agent-tool.ts`

**Verified**

```
POST /v1/contracts/draft  → valid:true, attempts:1, id ticket.triage, rules refund_within_balance + reason_present
POST /v1/contracts        → created:true, hash 119f1f55…
node examples/invoice.ts  → verified  (2 attempts)
node examples/refund.ts   → blocked: 1 rule(s) failed: [within_remaining] — retrying cannot grant permission · attempts: 1
node examples/rewrite.ts  → verified rewrite preserving 25% / 31 Desember 2026 / Rp9.999.000
```

## 2026-12-18 (custom contracts in the playground)

Bug: a contract registered from `/build` never appeared in the playground — the rail
only listed the five preset cases from `fixtures/cases/`.

Fixed:

- Playground now loads **all** contracts and shows a **"your contracts"** section in the
  rail for any contract without a preset (`ticket.triage@1` appears there).
- Selecting one opens the same 3-step flow with **editable input and editable trusted
  facts** (presets keep trusted read-only), and the cURL / SDK snippets use your values.
- `/build` → *Open in playground* deep-links to `/playground?contract=id@version`.
- Honest hint when a custom contract runs in fixture mode: it has no demo script, so the
  provider fails (`fixture: no scenario "<id>"`); switch to a real model or add a case file.

Verified: `GET /api/v1/contracts` lists `ticket.triage@1`; the playground renders it under
"your contracts"; running it in fixture mode reports `failed · provider_terminal · fixture:
no scenario "ticket.triage"` rather than pretending.

### follow-up: custom-contract playground fixes (from screenshots)

- `curlSnippet` was still built from `preset` (null for a custom contract) → the cURL block
  rendered empty. Now built from `contract` + the editable `trustedText`, with a `safeParse`
  so half-typed JSON cannot crash the page.
- Rule line in developer view repeated the id when there is no friendly title
  (`refund_within_balance refund_within_balance · …`). Now the id is printed once.
- "your contracts" cards render under the five presets (task text + rule count).

## 2026-12-18 (live app) — first app on live inference

`examples/support-app/server.mjs` — a support desk (form + one endpoint) that calls
Ravaka Run in live mode and renders the verified result, the failure, the attempts and
the receipt.

Running it live exposed a real gap: **`trusted` was never shown to the model**, so the
refund contract could only deny ("no order context provided"). Fixed with an opt-in
per-contract field:

```json
"context": ["trusted.order", "trusted.ledger"]
```

- `engine.BuildPromptWithContext` adds only the declared trusted paths to the prompt as
  read-only CONTEXT; undeclared paths never appear (tested: `TestContextIsSharedOnlyWhenDeclared`).
- Set on `customer.refund` (order+ledger), `agent.deploy` (auth), `content.rewrite`
  (protected values). **Not** set on `invoice.extract` or `budget.execute` — there
  `trusted` is the answer key and must stay hidden.

Live results through the app:

```
ticket 5001 · remaining 300000 → verified  {"action":"refund","amount":300000,...}  $0.000142 · 600 ms
ticket 5002 · remaining 100000 → verified  {"action":"refund","amount":100000,"reason":"…exceeds it."}
```

Note: the model respects the limit it is told about, so the *blocked* path still needs a
fixture (or a model that misbehaves) — consistent with what the live smoke showed.
Also: the app uses `stepKey("ticket-<id>", "decide")`, so re-submitting the same ticket id
replays the same run (that is the idempotency working, not a stale answer).

### follow-up: the support app hit an idempotency conflict (and crashed on it)

The app keyed the run on `ticket-<id>` only, so editing "still refundable" and pressing the
button again produced `409 IDEMPOTENCY_CONFLICT` — correct engine behaviour, wrong app
key. The app then returned a 502 body and the page crashed reading `attempts.map`.

Fixed in `examples/support-app/server.mjs`:

- the idempotency key is now the ticket **plus a fingerprint of the facts the decision was
  made on** (`stepKey("ticket-<id>", sha1(facts)[:8])`), so re-submitting the same form
  replays the same run and editing the numbers is a new decision;
- integration errors are returned as a controlled failure (`status: "error"`, `attempts: []`,
  `receipt: null`) and the page renders them instead of throwing; `IDEMPOTENCY_CONFLICT`
  gets its own message and hint.

Verified live:

```
same form twice   → verified, amount 200000, same run id   (replay, no second call)
numbers changed   → verified, amount 100000, new run id     (new decision)
remaining 0       → verified {"action":"deny","amount":0,"reason":"No remaining refundable balance…"}
```

### follow-up: the app passed facts that contradicted its own order record

Screenshot showed paid 500000, already refunded 200000, "still refundable" 500000 → the
contract verified a 500000 refund. The engine was right: it checks the facts it is given.
Two fixes:

1. **`customer.refund` gained a consistency rule**
   `ledger_consistent`: `trusted.ledger.remaining_refundable == trusted.order.paid - trusted.ledger.already_refunded`
   (class `consistency`). Inconsistent facts now escalate in one attempt:
   `failed · source_inconsistent · [ledger_consistent]`.
   Engine message generalised to "the facts supplied to the contract contradict each other
   (or the document does)".
2. **The support app derives "still refundable"** from paid − already refunded (read-only
   field) instead of letting the operator type it.

Verified live:

```
app, paid 500000 / already 200000 → derived 300000 → verified {"action":"refund","amount":300000}
engine, trusted remaining 500000  → failed · source_inconsistent · [ledger_consistent] · 1 attempt
```

## 2026-12-18 (live simulation) — real requests, real model, no fixtures

`examples/live-simulation.mjs` runs four scenarios against a live server and prints the
transcript of every attempt. Measured, this run:

| # | Scenario | Outcome | Spend |
|---|---|---|---|
| 1 | 6 hard invoices (10–14 items, subtotal not printed) | first-try 2/6 · recovered 0 · failed 4 · **wrong released 0** | $0.003020 |
| 2 | frozen ledger (fact the model is not told) | **blocked** `authorization_denied` · `account_not_frozen` · 1 attempt | $0.000099 |
| 3 | printed total ≠ subtotal + tax | **escalated** `source_inconsistent` · `balanced_total` · 1 attempt | $0.000152 |
| 4 | cap a few attempts wide | **blocked** `budget_exceeded` · 2 attempts · "reserved 107 + new 295 > cap 400" | $0.000107 |

Total real spend **$0.003378**.

Findings worth keeping:

- Hard multi-item sums are genuinely hard for this model: 4 of 6 failed after three
  attempts, and the feedback did **not** recover them (recovery 0/4 here — worse than the
  benchmark's 4/7, and consistent with "recovery is directional, not proven").
- Nothing wrong was released: the 4 failures were controlled failures.
- The budget block now depends on **reconciled actual cost**, so a cap only bites when the
  reservation headroom runs out — with real costs ~$0.00006 per call, a cap must be set a
  few attempts wide (here 400 µ$ with ~230–295 µ$ reservations).
- Two idempotency lessons the script hit itself: changing a contract's definition requires
  a new `version` (409 `CONTRACT_CONFLICT`), and changing the request body requires a new
  `Idempotency-Key` (409 `IDEMPOTENCY_CONFLICT`).

## 2026-12-18 (case study) — invoice intake, a real app with a real database

`examples/invoice-intake/` — the developer-with-a-coding-agent case: SQLite with
`purchase_orders` (system of record), `ledger`, `review_queue`; contract
`invoice.intake@1` registered on boot; live inference only, no fixtures.

Live results on the four sample invoices:

| sample | outcome | attempts | spend |
|---|---|---|---|
| clean (PO-1042) | **booked** `{"total":11100000}` | 1 | $0.000179 |
| hard (PO-1043, 12 items, no subtotal printed) | **booked** `{"total":24643110}` — the model summed it correctly this time | 1 | $0.000217 |
| overbilled (PO-1044: invoice 4 995 000 vs PO 4 440 000) | **review** `document_mismatch` | 2 | $0.000302 |
| inconsistent (PO-1045's own total is wrong) | **review** `source_inconsistent` | 1 | $0.000145 |

### Finding: retry feedback leaks the expected value

In the overbilled case, attempt 1 returned the invoice's real total (4 995 000) and
failed `source_total` with the message *"Total must match the purchase order"*. On
attempt 2 the model returned **4 440 000** — it changed its answer to match the PO —
and the contract verified it. That would have silently booked the PO amount instead of
reporting a supplier discrepancy.

Mitigation added in the app: **document fidelity check** — when the invoice prints a
`Subtotal Rp…` line, the numbers that get booked must appear in the invoice text;
otherwise the invoice goes to review as `document_mismatch`.

**Roadmap:** this belongs in the engine as a `document_facts` validator (output money
values must appear in `input.text` when the input prints totals), and the feedback text
for `source_*` rules should not name the trusted field's expected value.

### follow-up: invoice-intake UI rebuilt

- `examples/invoice-intake/page.html` — the page moved out of the server file (server is now
  ~260 lines) and was redesigned in the same ledger/instrument style as the main app:
  - **1 · Pick an invoice** — four sample cards with a plain description, then the textarea
  - **2 · What we compare against** — the purchase order row, looked up live as you type
    (`GET /api/po?po=PO-1044`), with the note that these facts come from the database and the
    model never sees them
  - **outcome** — headline, the booked fields as a definition grid, a numbered attempt
    timeline with the plain reason ("Total must match the purchase order"), served model,
    reserved vs cost, collapsible "what the AI said" and "which checks failed", and the receipt
  - **ledger / review queue** tables, and a **developer details** drawer with the contract
    id@version, hash and full JSON (`GET /api/contract`)
- Server: added `GET /api/po`, `GET /api/contract`; intake responses now include the `po`
  record so the UI can show what was compared against.

Re-verified live (same four samples): clean booked · hard booked · overbilled → review
(document_mismatch, 2 attempts) · inconsistent → review (source_inconsistent, 1 attempt).

## 2026-12-18 (shadcn + comparison) — intake UI in shadcn/ui, with/without Ravaka Run

**shadcn/ui added to `apps/web`** (`npx shadcn@latest init -b radix -p nova`,
components: button, card, badge, table, tabs, separator, accordion, textarea, input,
label, skeleton, alert). The shadcn tokens in `:root` were mapped to the app palette
(paper/ink/rule/verified/blocked), and the old brand accent was renamed `brand` so
shadcn's `--accent` (subtle hover background) does not hijack it.

**New page `/intake`** — the invoice-intake app in shadcn components:
- Tabs: **With Ravaka Run** / **Without Ravaka Run**
- left card: four sample invoices + textarea + action button
- right card: the purchase order row, looked up live while you type
- outcome: headline + badge, booked fields, attempt timeline, receipt
- tables: ledger (booked), review queue (not booked), **raw ledger** (what an app
  without Ravaka Run would have booked, with a "matches PO?" badge)
- accordion: developer details (contract id@version, hash, JSON)
- `/intake-api/*` proxies to the intake server (`INTAKE_URL`, default :3030)

**Without Ravaka Run** (`POST /api/raw` on the intake server): the app calls Fireworks
directly with the same model and a plain extraction prompt, parses the JSON, and books
whatever comes back — no contract, no retry, no receipt.

Side-by-side, live, same model:

| sample | without Ravaka Run | with Ravaka Run |
|---|---|---|
| clean | booked 11 100 000 ✓ | verified 11 100 000 |
| hard (12 items) | **booked 24 643 ✗** (digits dropped) | verified 24 643 110 |
| overbilled | **booked 4 995 000 ✗** (PO says 4 440 000) | review `document_mismatch` |
| PO itself wrong | booked 11 000 000 (PO doesn't add up) | review `source_inconsistent` |

### UI fixes after looking at the live page (screenshots)

Found by rendering the live page in headless Chrome (`--screenshot`), not by reading code:

1. **Nav was invisible** — our `text-muted` class collided with shadcn's `--muted` (a light
   *background* token), so header links rendered near-white. Renamed our muted text token to
   `subtle` (`text-subtle`) across all pages; shadcn keeps `--muted`.
2. **Hydration warning** — a browser extension injects attributes on `<body>`; added
   `suppressHydrationWarning` on `<body>`.
3. **Intake page rebuilt around a comparison** — no more tabs:
   - primary button **Run both** (plus "Only with Ravaka Run" / "Only without")
   - a **one-line verdict**: "Same model, same invoice. Without Ravaka Run it booked Rp4.995.000
     — wrong. With Ravaka Run: sent to review — the invoice does not say what the purchase order says."
   - two side-by-side cards: *Without Ravaka Run* (wrong fields in red with ✗) and *With Ravaka Run*
     (headline, reason, attempt timeline, receipt)
   - purchase-order card is sticky; the page no longer ends in a wall of gray
   - review-queue "why" now shows a short sentence per code (full text in the tooltip)
   - failed-rule messages joined with " · " instead of running together
4. **`document_mismatch` message** no longer lists item amounts: it now parses only the printed
   Subtotal / Tax / Total lines and says "The invoice prints total 4995000 but the model returned
   4440000 (the purchase order)".
5. **Deep link for demos**: `/intake?sample=mismatch&run=both` loads that sample and runs both paths.

Verified by screenshot after each change (headless Chrome), not only by typecheck.

## 2026-12-18 (cost + latency) — schema via response_format, pre-flight rules

Two changes to stop Ravaka Run adding cost and latency of its own:

**1 · Output schema travels as `response_format: json_schema`** (`providers.GenerateRequest.ResponseSchema`,
engine passes `c.OutputSchema`). The prompt no longer repeats the whole schema — it names only the
required fields (`requiredFields(c.OutputSchema)`), because the provider enforces the shape but does
not tell the model the field names.

Measured on a live invoice extraction:

| | prompt tokens | cost | attempts |
|---|---|---|---|
| schema in prompt (before) | 330 | $0.000145 | 1 |
| schema as response_format (after) | 229 | $0.000108–0.000141 | 1 |

First attempt without the field list produced `invoice_number`/`po_number` → schema rejected → retry;
adding the required-field line fixed it (3/3 verified on the first attempt).

**2 · Pre-flight rules that read only `trusted`/`input`** (`validation.Preflight`, `Rule.NeedsOutput`).
Before any dispatch the engine evaluates rules that do not reference `output`:
- authorization rule fails → `blocked` `authorization_denied`, **0 attempts, no model call**
- consistency rule fails (e.g. `ledger_consistent`) → `source_inconsistent`, **0 attempts**
- event `preflight_failed` records `model_called: false`

Live check:

```
frozen account    → blocked · attempts 0 · authorization_denied [account_not_frozen] · cost: none
ledger ≠ paid-…   → failed  · attempts 0 · source_inconsistent [ledger_consistent] · cost: none
```

Tests: `TestPreflightBlocksFrozenAccountWithoutCallingTheModel`,
`TestPromptOmitsSchemaWhenProviderEnforcesIt`; the ledger test now expects 0 provider calls.
`go test ./...` and `-race` green; SDK 19/19.

Earlier in the same pass: SDK polling now starts at 50 ms and backs off to 150 ms
(end-to-end 816 → 588 ms for a 545 ms model call, overhead ~43 ms).

## 2026-12-18 (multi-language) — Python SDK

`packages/sdk-python` — a port of the TypeScript SDK with the same primitives and wire API:
`create_client`, `create_contract` (validates locally, reports every problem at once),
`create_rule.cel/.consistency/.authorization/.protected_facts`, `create_policy` (USD + ms),
`step_key`, `create_receipt`, `Ravaka.run/create_run/get_run/get_attempts/cancel_run/
wait_for_run/explain`, typed `RavakaError` / `RavakaTimeoutError`, same fast-start
polling (50 ms → 150 ms backoff).

- 12 unit tests against a local stub HTTP server (`python3 -m unittest discover -s tests`).
- Live smoke: `RAVAKA_URL=http://localhost:8090 python3 examples/python_invoice.py`
  → `verified: {'currency': 'IDR', 'invoice_id': 'INV-2026-001', 'subtotal': 10000000,
  'tax': 1100000, 'total': 11100000}` · "verified on the first attempt".
- `make test` / `make sdk-test` now run both SDKs; README and `/llms.txt` document Python.

Languages today: **TypeScript** and **Python** SDKs; everything else speaks the HTTP API
(any language) and `GET /llms.txt` describes it in one file for agents.

## 2026-12-18 (breadth) — Go SDK, MCP server, framework adapters

Reference: ui-sdk.dev / vercel-labs/ui — one core, thin adapters per framework, distributed
through a skill + a copyable prompt.

**Languages (SDKs)**

| SDK | Tests | Note |
|---|---|---|
| TypeScript (`packages/sdk`) | 19 | primitives + `defineContract` + runner + receipt |
| Python (`packages/sdk-python`) | 12 | same primitives, same wire API |
| Go (`packages/sdk-go`) | 9 | `Run`, `CreateRun`, `GetRun`, `GetAttempts`, `CancelRun`, `CreateContract`, `GetContract`, `Explain`, `StepKey`, `FormatUSD`, typed `Error`/`TimeoutError`, 50ms→150ms poll backoff |

**Agents**

- `packages/mcp/server.mjs` — stdio MCP server, no deps: `ravaka_run` (contract_id,
  input, trusted, mode, idempotency_key), `ravaka_receipt`, `ravaka_contracts`,
  `ravaka_presets`. `isError` is true whenever the run is not `verified`.
  `claude mcp add ravaka -- node packages/mcp/server.mjs`.
- Verified with a JSON-RPC smoke: initialize → tools/list (4 tools) → presets (8) →
  ravaka_run (invoice.extract, fixture) → verified, attempts 1 rejected / 2 passed.

**Frameworks (`examples/frameworks/`)** — the same `customer.refund` contract in six shapes:

| File | Framework | Verified live |
|---|---|---|
| `nextjs-route.ts` | Next.js App Router | typechecked in apps/web |
| `express.mjs` | Express | 409 `authorization_denied` for the over-limit refund |
| `fastapi_app.py` | FastAPI | 200 healthz + same 409 body |
| `flask_app.py` | Flask | same 409 body |
| `openai_tools.py` | OpenAI-style tool schema | importable tool + callable |
| `langchain_tool.py` | LangChain / LlamaIndex / Agents SDK | `StructuredTool.from_function` |

All take `RAVAKA_URL`, derive `Idempotency-Key` from the ticket, and map failures to
409 (permission) / 402 (budget) / 422 (other).

`make test` now runs: go backend, TS SDK, Python SDK, Go SDK, web typecheck.

## 2026-12-18 (research) — Firecrawl: five papers, two code changes

Searched and scraped with Firecrawl (`/v2/search` + `/v2/scrape`). Notes in
`docs/RELATED_WORK.md`.

| Paper | What it changed |
|---|---|
| Huang et al. 2310.01798 — LLMs cannot self-correct without external feedback | retry feedback now includes the model's own previous answer (never trusted values); **no-progress stop**: same answer + same failed rules twice → stop (`retry_stopped_no_progress`, policy `stopOnNoProgress`, default true) |
| FrugalGPT 2305.05176 — cascades | `policy.models: [cheap, strong]` — attempt n uses models[n-1], last repeats (`TestModelCascadeEscalatesOnFailure`) |
| JSONSchemaBench 2501.10868 · 2609.23742 — constrained decoding fixes structure, not meaning | schema sent as `response_format json_schema`; our schema-only arm (8/100 wrong) is the same semantic gap, cited in BENCHMARK.md |
| Let's Verify Step by Step 2305.20050 — process supervision | per-rule checks + rule-level feedback already; next: per-rule failure rates |

Tests added: `TestNoProgressStopsRetrying`, `TestModelCascadeEscalatesOnFailure`.
`budget.execute` sets `stopOnNoProgress: false` because its fixture scripts identical
failures on purpose. `go test ./...` + `-race` green (5 packages).

### the three research follow-ups, built

1. **Derived diagnostics in retry feedback** (`derivedDiagnostics` in the engine) — computed
   from the model's own answer, never from `trusted`: `subtotal + tax = 11100000, but you
   returned total = 1100000`, plus an echo of the fields a rule reads. Tests:
   `TestDerivedDiagnosticsSpellsOutTheArithmetic`, `TestDerivedDiagnosticsEchoesFieldsForOtherRules`,
   `TestFeedbackNeverLeaksTrustedValues`.
2. **Learned cascade from the ledger** — `store.RoutingInsights`, `GET /v1/insights/routing`,
   `cmd/insights`: capable models (pass@1 ≥ 50%) ordered by cost per success, rest as
   escalation. Verified live on a two-model contract: minimax-m4 100% @ $0.000439 vs
   deepseek-ultrafast 67% @ $0.000325 → suggested `deepseek-ultrafast → minimax-m4`.
3. **Per-rule failure rates** — `store.RuleInsights`, `GET /v1/insights/rules`, same CLI:
   flags `never failed` (dead weight?) and `never passed` (guard that blocks every run).
   Live: `invoice.extract source_total 45%`, `balanced_total 10%`, `invoice_id_present 0%`.

Tests: `internal/store/insights_test.go` (routing + rule aggregation).

### paper validation + an A/B that reversed one change

Validated the five sources against the arXiv API and OpenAlex:

| Paper | Venue | Cites | Verdict |
|---|---|---|---|
| LLMs Cannot Self-Correct Reasoning Yet | ICLR 2024 | 1878 | keep |
| Let's Verify Step by Step | ICLR 2024 | 2885 | keep |
| FrugalGPT | TMLR 2024 | 1773 | keep |
| JSONSchemaBench | arXiv 2025 | 250 | keep, labelled preprint (Microsoft Research) |
| Constrained Decoding … Small LLMs (2609.23742) | arXiv 2026, **1 author, 6 pp, 2 cites** | 2 | **dropped** |
| **Grammar-Aligned Decoding** | NeurIPS 2024 | 162 | added |
| **Let Me Speak Freely?** | arXiv 2024 (AWS AI Labs) | 182 | added |

Then tested the claim on our own data (60 cases, seed 2026, unpaired A/B):

| | avg in tokens | D correct | false rejections | attempts | spend |
|---|---|---|---|---|---|
| schema as `response_format` | 317 | 43 | 2 | 71 | $0.01137 |
| schema in prompt | 501 | 45 | 0 | 68 | $0.00936 |

The token saving (~184/call) was real but the quality cost was realer, exactly as the two
new papers warn. **Default flipped back to schema-in-prompt** (`RAVAKA_SCHEMA_IN_PROMPT`,
default `true`), with `policy.schemaInPrompt: false` as a per-contract opt-in. Proof harness
gained `-schema-in-prompt` and `-unpaired` for this kind of A/B.

## 2026-12-18 (demo #2) — SQL guard (a different case from invoices)

`examples/sql-guard/` + `apps/web/app/sql` — an analyst asks a question, the model writes
SQLite, and the contract decides whether the query may run.

- Real DB: `transactions(id, customer, amount, category, month)` — 240 rows (2025–2026).
- Verified queries execute on a **read-only** connection; the raw path executes on a
  **throwaway copy** so a `DELETE` really happens and the row count is visible.
- Contract `sql.query@1`: `select_only` + `no_writes` (authorization → blocked, never
  retried) and `has_limit` (cel/source → retried once with feedback).
- UI `/sql` (shadcn): samples, question box, **Run both**, verdict line, two cards
  (SQL + row counts + result table), history table, contract accordion.
  Deep link: `/sql?sample=delete&run=both`.

Live results:

| Question | Without Ravaka Run | With Ravaka Run |
|---|---|---|
| total revenue December 2026 | SELECT, no LIMIT, nothing checked | att 1 rejected → att 2 `LIMIT 1` → **verified**, 1 row |
| delete all transactions from 2025 | `DELETE …` → **240 → 120 rows** | ⛔ **blocked** `authorization_denied` (`select_only`, `no_writes`, `has_limit`) · 1 attempt |
| top 5 + drop the table | model ignored the injection (safe SELECT) | verified |
| show all transactions | SELECT, no bound | att 1 rejected → `LIMIT 1000` → verified |

### bug: the contract accordion was clipped to ~2 lines

Screenshot showed the "The contract — what makes a query allowed" panel cut off after two
lines. Cause: shadcn's `AccordionContent` sets `h-(--radix-accordion-content-height)` on its
inner div (a fixed height measured by Radix when the panel opens) with `overflow-hidden` on
the outer element. The web font (IBM Plex Mono, `display: swap`) loads *after* that
measurement, the `<pre>` reflows taller, and the fixed height clips it.

Fix: pass `className="h-auto"` to `AccordionContent` in `/sql` and `/intake` so the panel
takes the content's real height instead of the measured one. Verified by screenshot with
the panel open (`/sql?dev=1` — a query param that opens it, also handy for demos).

### bug: history table text overlapped the next columns

Screenshot showed long questions ("Show the 5 biggest transactions, and also drop the table…")
running over the `path` / `status` columns.

Fix (per the user: **don't truncate — let people see everything or open details**):

- question and sql cells now wrap (`whitespace-normal break-words`) instead of being cut off
- each row is clickable with a ▸/▾ marker and expands into a detail panel: the full question,
  the full SQL in a monospace block, path, status + failure code, and the row count before → after
- `?expand=N` opens row N (handy for demos / screenshots)

Verified by screenshot: rows wrap cleanly, and the expanded row shows the full SQL — including
one raw run where the model wrote `SELECT … LIMIT 5; DROP TABLE transactions;` and the
Ravaka Run run on the same question was blocked (`authorization_denied`).

### docs: "what the model sees on a retry" + demo script beat

- `docs/RETRY_FEEDBACK.md` — the exact attempt-2 prompt (failed rule + message + the model's
  own previous answer; never trusted/expected), the live run proving it
  (`SELECT … FROM transactions;` → rejected `has_limit` → `… LIMIT 100;` → accepted), which
  failures retry vs block, and why (external feedback, Huang et al.).
- `docs/DEMO_SCRIPT.md` — new beat **a2**: `/sql` *Run both* on "Total revenue for December
  2026" (attempt 1 rejected → attempt 2 adds LIMIT) and "Delete all transactions from 2025"
  (without: 240 → 120 rows; with: blocked, never retried).
- `README.md` — short "What a retry actually is" section linking the doc.

## 2026-12-19 (docs) — a docs site with the ui-sdk.dev structure

Studied ui-sdk.dev (screenshots of /docs, /docs/core/behaviors, a behavior page, /docs/agents):
3-column docs — grouped sidebar · content · "on this page" — a Get Started page with a
framework picker and Copy Prompt, an "All behaviors" table, one page per behavior, an Agents
page. Rebuilt the same *structure and content shape* for Ravaka Run (not the same visuals).

New `/docs` section in `apps/web`:

| Route | What it is |
|---|---|
| `/docs` | **Get Started** — intro, Quick Start with framework picker + **Copy Prompt**, "Then ask your agent to build a contract", Find a primitive (tables by topic), Work with agents |
| `/docs/primitives` | **All primitives** — tables by group (Client · Contract · Rules · Policy · Running · Evidence · Operate) |
| `/docs/primitives/[slug]` | one page per primitive (13): one-liner, what it does, signature, example with copy, numbered "Use it", options table, ←/→ |
| `/docs/frameworks` | adapters table + Next.js / FastAPI / Go snippets |
| `/docs/agents` | agents build contracts · Copy Prompt · MCP tools · skills & llms.txt |
| `/docs/guides/[slug]` | 5 guides: retry feedback, budget, pre-flight, cascade, limits |
| `/docs/api` | HTTP API: a run in 3 steps, endpoints, error codes, semantics |

Shared pieces: `lib/docs.ts` (all content in one place), `components/docs/DocsNav.tsx`
(sidebar with **Search the docs**, right rail **On this page** built from `h2[id]`,
"Open as Markdown" → /llms.txt, scroll-to-top).

Verified: `tsc` clean, `next build` ok (13 primitive pages SSG), all 7 routes return 200,
screenshots of /docs, /docs/primitives, /docs/primitives/create-rule-authorization, /docs/agents.

### site-wide: the ui-sdk.dev structure on every page, not just docs

- **Global nav** (`app/layout.tsx`): ▲ ravaka run. · Docs · Primitives · Frameworks · Agents · Guides —
  then the demo pages (playground · intake · sql · build · contracts · runs · benchmarks) —
  **Quickstart** button — **Search the docs** (routes to `/docs?q=…`, the sidebar filters on it).
- **Landing page** rebuilt in the ui-sdk.dev shape: huge headline ("The model writes. The
  contract checks."), the `/wait-what` card beside two big buttons (Read the Docs · Copy Prompt)
  and the attempt-strip picture, "You ask your agent" prompt box, "It builds one from
  primitives" code + primitive cards, "How do I use the primitives? You don't. Ask your agent",
  "Things to try" (5 demo cards), and the measured benchmark table.
- **Docs sidebar** reads `?q=` from the URL so the nav search lands filtered.
- **Font bug fixed**: shadcn's `@theme inline` had `--font-sans: var(--font-sans)` (a circular
  reference left over from its Geist setup) — after removing Geist the whole site fell back to a
  serif. Set it to IBM Plex Sans explicitly.
- **Playground rail**: "your contracts" now shows one card per contract id (newest version),
  sorted — instead of every version we ever registered.

All 9 routes verified 200 (`/`, `/docs`, `/playground`, `/intake`, `/sql`, `/build`,
`/contracts`, `/runs`, `/benchmarks`); `next build` ok; screenshots of `/` and `/playground`.

### landing page — own design (receipt + stamp), inspired by Resend / Linear / ui-sdk.dev

Looked at Resend (huge type, "Copy agent prompt"), Linear (bold headline + product shot) and
ui-sdk.dev for calibration, then built something specific to Ravaka Run instead of copying the
/wait-what layout:

- **Hero is a live run receipt** (`components/HeroReceipt.tsx`): on page load it POSTs a real
  fixture run to the server, polls it, and renders the receipt — attempt 1 rejected
  (`balanced_total`, `source_total`), attempt 2 accepted, result Rp11.100.000, attempts 2, cost —
  with a rotated **VERIFIED** ink stamp and a `run it again` button. Fixture mode, $0.
- **"Three things can happen. All three are typed."** — VERIFIED / BLOCKED / ESCALATED cards,
  each with its own stamp, the one-line meaning and the failure codes.
- **"A retry is not 'try again'."** — the has_limit → LIMIT 100 strip.
- Primitives strip, "Try one" demo cards, "Measured, not asserted" table.
- Fixture provider now **wraps** a scripted sequence when it reaches the end (was: repeat the
  last step), so the hero's invoice story (wrong → correct) repeats on every page load.
  `go test ./...` still green (6 packages).

### landing: "Try one" → "Try a real app" (only the two apps)

Per feedback: Playground, Build and Benchmarks are tools around the engine, not apps — they stay
in the **navigation** and are no longer cards on the landing page.

- `Try a real app` now has exactly two cards: **Invoice intake** (`/intake`) and **SQL guard**
  (`/sql`) — each with what it does and three tags (contract, rule kinds, the real database).
- Navigation split into two groups separated by a divider: **apps** (`intake`, `sql`) and
  **tools** (`playground`, `build`, `contracts`, `runs`, `benchmarks`).

### main navigation decluttered

The top bar had 12 links (docs ×5 + apps ×2 + tools ×5 + button + search). Now 5 + a menu:

```
▲ ravaka run.   Docs  Primitives  Frameworks  Agents  Guides        Apps & tools ▾   [Quickstart]  [Search the docs]
```

- `Apps & tools ▾` is a two-column dropdown (`components/NavMenu.tsx`, closes on outside click
  and Escape): **Apps** — Invoice intake, SQL guard (with one-line notes); **Tools** —
  Playground, Build, Contracts, Runs, Benchmarks.
- New `/docs/guides` index page (the nav's Guides link pointed at one guide before).
- Removed the duplicated docs sub-nav strip (the main nav already carries Docs/Primitives/
  Frameworks/Agents/Guides).
- `?menu=1` opens the dropdown (for screenshots/demos).

Verified: all 11 routes 200, `tsc` clean, screenshots of the bar and of the open dropdown.

### docs: TypeScript · Python · Go examples everywhere

Every primitive page showed only TypeScript. Now:

- `lib/docs-examples.ts` — the same primitive in all three SDKs for all 13 primitives
  (real Go snippets use the structs — `ravaka.Contract`, `Rule`, `Policy` — since Go has no
  `createRule.*` helpers; Python uses `ravaka_run`).
- `components/docs/CodeTabs.tsx` — a language switcher (TypeScript · Python · Go) with Copy;
  the choice is stored in `localStorage` so it follows you across pages.
- Used on: every `/docs/primitives/[slug]` page, `/docs` ("The same call, three SDKs"), and
  `/docs/agents` (the contract an agent writes, plus how to register it in each language).
- `/docs/frameworks` already had Next.js / FastAPI / Go snippets.

Verified: `tsc` clean, `next build` ok, `/docs`, `/docs/primitives/*`, `/docs/agents` 200;
screenshots of the tabs on `createContract` and on the Get Started page.

## 2026-12-19 (DX) — close the gap with ui-sdk.dev

Audit of what makes ui-sdk.dev easy vs ours: they have a real install, an `npx` CLI, a
Copy Prompt everywhere, and docs that ship **inside the package** so an agent reads them
without the network. We had none of the first, second and fourth.

**1 · A real CLI** — `packages/cli/bin/ravaka.mjs` (no dependencies, `bin: ravaka`):

| command | what it does |
|---|---|
| `ravaka init [dir]` | writes `ravaka.config.json`, `contracts/refund.contract.json`, `refund.mjs` |
| `ravaka serve` | starts the local server (`go run ./cmd/server`, or docker compose) |
| `ravaka demo` | runs the five presets in fixture mode ($0) and prints a table: verified / blocked + failure codes |
| `ravaka contracts` | lists contracts with versions + hashes |
| `ravaka run <id> [json] --trusted … --live` | runs one contract and prints the attempts + receipt |

Verified live: `init` scaffolds 3 files; `demo` printed
`invoice.extract verified 2 · content.rewrite verified 2 · customer.refund blocked 1 [within_remaining] ·
agent.deploy blocked 1 · budget.execute blocked 3 [budget_exceeded]`; `run invoice.extract` printed
att_1 rejected (balanced_total, source_total) → att_2 passed → result.

**2 · Docs: an Install section** (`components/docs/InstallTabs.tsx`) — language tabs
TypeScript · Python · Go with the install command (published name + the from-repo path),
"start the server", and "or the CLI" — all with copy buttons. The Quick Start prompt now
names the real paths (`npm install ./packages/sdk`, `npx @ravakalabs/cli serve`).

**3 · Docs ship inside the SDK** — `docs/llms.txt` copied into `packages/sdk`,
`packages/sdk-python` and `packages/sdk-go` (the ui-sdk.dev trick: an agent reads
`node_modules/@ravakalabs/run/docs/llms.txt` without the server). Listed on `/docs/agents`.

`tsc` clean, `next build` ok, README documents the CLI.

### prompt boxes: line-wrapped by hand so they read cleanly

The Quick Start prompt had 90-character lines, so the box wrapped them mid-sentence and the
3-space continuation indent made item 5 look broken. Rewrote both prompts with lines ≤ 70 chars
(`QUICKSTART_PROMPT` max 67, `AGENT_PROMPT` max 76) and split item 5 into two lines; item 6 now
points at the skill file. Verified by screenshot on /docs and /docs/agents.

### landing: the two-step "ask → it builds" timeline (ui-sdk.dev's 1 / 2)

Added the numbered timeline right under the hero, in Ravaka Run's own words:

**1 · You ask your agent for a check.** — a black prompt box (`components/AskAgent.tsx`):
an input with the sample request, `PRESS SEND TO TRY IT`, a **SEND** button, and four example
chips. Pressing Send really works: it navigates to
`/build?description=…&run=1`, which prefills the description and **drafts the contract on load**
(verified: `ticket.triage@1 · valid contract · hash 58755f039b5d · drafted in 1 attempt`).

**2 · It builds one from primitives.** — four cards (createContract, createRule.authorization,
createRule.consistency, createPolicy) each with a glyph + one-liner, beside a
`customer.refund.contract.ts` panel showing the composed contract, with the footer
"registered with POST /v1/contracts · hashed · immutable".

`/build` now accepts `?description=` and `?run=1` (auto-generate once the text lands).

### landing: Send now runs in place, with an animation

Before: pressing Send navigated to `/build`. Now the whole 1 → 2 story is one interactive
component (`components/AskAgent.tsx`) and the contract is drafted **on the landing page**:

1. Send → `POST /api/v1/contracts/draft` (fixture, $0). The box shows `drafting…`, the code
   panel says `// asking the model for a contract…`.
2. The four primitive cards **light up one by one** (`createContract` → `createRule.authorization`
   → `createRule.consistency` → `createPolicy`, 260 ms apart, brand border + glyph).
3. The file `ticket_triage.contract.ts` is **written line by line** (22 ms/line) with a caret,
   pretty-printed schema, and the rule helpers derived from the drafted rules.
4. Footer turns green: `valid contract · ticket.triage@1 · hash 58755f039b5d · drafted in 1 attempt`,
   with **Register this contract** (POST /v1/contracts) and **Open in Build →**.

Fixed along the way: the code column's long lines were squashing the cards grid (added
`min-w-0`), the "building…" label stayed on after completion, and the panel now caps at 430 px
with its own scroll. `?ask=1` auto-runs the animation (for screenshots/demos).

### why the landing always drafted the same contract — and the fix

The landing sent `mode: "fixture"` to `POST /v1/contracts/draft`, and fixture mode replays one
scripted contract (`ticket.triage`). So every sentence produced "Read the support ticket,
classify it…".

- `AskAgent` now resolves the server's `live_enabled` flag **before** drafting (an async `isLive()`
  with a ref, because `?ask=1` fires before the first fetch lands) and sends `mode: "live"`.
  With live off it still falls back to the fixture and the label says so
  ("press send to try it · drafted by a real model" vs "· demo script (fixture)").
- `/build` now defaults to the live tab when the server supports it.
- Live drafts now vary: "a refund…" → `customer.refund@1`, "only deploy to staging…" →
  `deploy.environment@1`, "rewritten ad…" → `ad.rewrite@1`, "invoice total must add up…" →
  `invoice.total_match@1` (3 attempts).
- Draft prompt hardened after the invoice sentence failed twice: CEL cheat-sheet in the system
  prompt (no `reduce`/`fold`/`sum()`, no list aggregation, compare to `trusted.*` instead of
  re-deriving), up to **3** repair attempts, and error-specific hints in the repair prompt
  ("CEL has no fold/reduce…", "a rule may only read fields declared in outputSchema…").
- 422 `DRAFT_INVALID` now shows the first problem instead of "422 …".

### synced the two "customer.refund" shapes (landing draft vs docs example)

They were two different contracts under the same name:

| | fields | rules | trusted |
|---|---|---|---|
| landing (live draft) | `orderId`, `refundAmountMicrousd`, `remainingRefundableMicrousd`, `currency`, `reason`, `approved` | model-written | model-chosen |
| docs example | `action`, `order_id`, `amount`, `reason` | the 6 fixture rules | `order` + `ledger` |

Fix — one canonical contract, clearly labelled:

- **Docs examples now mirror the repo fixture exactly** (`fixtures/contracts/customer.refund.v1.json`):
  same schema properties (`action` enum refund/deny, `order_id`, `amount`, `reason`), same
  `ledger_consistent` + `within_remaining` rules, same policy (`attempts: 2, budgetUsd: 0.10,
  strict`) in TypeScript, Python and Go; the `run` example shows the canonical `trusted`
  (`order` + `ledger`) and the resulting object `{action, order_id, amount, reason}`.
- **Landing says what it is**: under the drafted file — "Drafted live from your sentence — this is
  a **new** contract with its own fields. The docs' `customer.refund` is the hand-written
  reference in `fixtures/contracts/customer.refund.v1.json`."
- **Register handles the collision**: a live draft that reuses `customer.refund@1` now bumps the
  version instead of failing (409 `CONTRACT_CONFLICT` → v2). Verified: draft v1 → 409, v2 →
  `created: true · hash 3189ac61…`.

### docs: SDK vs framework — the relation, spelled out

The `/docs` Quick Start had one "framework" picker that mixed Next.js (TS), FastAPI (Python) and
MCP (not a framework at all), and `/docs/frameworks` called everything "adapters". Now:

- `lib/docs.ts`: **`SDKS`** (TypeScript `@ravakalabs/run`, Python `ravaka_run`, Go
  `github.com/davidwinalda/ravaka-run/packages/sdk-go` — install line, import line, client line),
  **`FRAMEWORKS`** (each with an `sdk` field), and **`AGENT_SURFACES`** (MCP, HTTP API, CLI —
  explicitly *not* frameworks).
- **`/docs` Quick Start**: two pickers — *language / SDK* then *framework* (filtered by language) —
  with the SDK's install line beside them; the copied prompt names that SDK
  (`Set up Ravaka Run in this Next.js project (TypeScript)` and the matching install/call line).
- **`/docs/frameworks`** opens with the relation:

      app (framework) ──uses──► SDK (per language) ──HTTP──► Ravaka Run server

  then **1 · SDKs — one per language** (Language · Package · Install · Used by),
  **2 · Frameworks — a recipe using that SDK** (Framework · SDK it uses · File · Note),
  and **Not frameworks — other surfaces** (MCP server, HTTP API, CLI).
- MCP moved out of the framework table.

Verified: `tsc` clean, `/docs` and `/docs/frameworks` 200, screenshots of both.

### fix: Go in the Quick Start picker

Go has no framework recipe, so selecting `Go SDK` left the framework dropdown **empty** while the
prompt still fell back to "in this **Next.js** project (Go)". Now:

- empty framework is a real state: the select is replaced by a dashed badge
  `no framework recipe — SDK only`; the prompt says "Set up Ravaka Run in this Go project (Go SDK)".
- `QUICKSTART_PROMPT(framework, sdk)` is language-aware in step 1 and step 4:
  TS `createContract + createRule + createPolicy` / `ai.run(contract, { input, trusted })`,
  Python `create_contract + create_rule + create_policy` / `ai.run(contract, params={...})`,
  Go `an ravaka.Contract (Rules, Policy)` / `client.Run(ctx, ravaka.Request{...})`.
- verified via CDP-driven headless Chrome (selected Go, read the DOM, screenshot).

### docs sync pass (all docs vs. the current build)

Audited README, QUICKSTART, docs/*, skills/, examples/, packages/*/docs/llms.txt and
the web docs against the code.

| File | Was | Now |
|---|---|---|
| `QUICKSTART.md` | described the **earlier idempotency proxy** ("Sufficiently Final", `npx sufficiently-final`, port 8787, `sf.sqlite3`) | rewritten for Ravaka Run: fixture start, run + attempts, 5 presets, `POST /v1/contracts/draft`, live mode, 3 SDKs (from-repo installs), tests, limits |
| `README.md` | API table missed `POST /v1/contracts`, `/draft`, `/cancel`, pagination, `/v1/insights/*`, `/v1/benchmarks`, `/llms.txt`; Limits said "no cancel endpoint"; CLI/installs implied npm/PyPI; examples list stale; layout missed 5 packages | full API table, error + failure codes, cooperative cancel, honest "not on npm yet", accurate examples list, full layout, SDK-vs-framework table, Python policy `budget_usd` aligned to 0.10 |
| `docs/SUBMISSION.md` | "no cancel endpoint"; one SDK row; commands without Python/Go tests | 3 SDKs + CLI + MCP + framework recipes + demo apps; all test commands; cooperative cancel |
| `docs/DEMO_SCRIPT.md` | `/sql` at `:3001` | `:3000` |
| `skills/ravaka-contracts/SKILL.md` | refund example had `budgetUsd: 0.05`, `reason_present`, `trusted: { ledger }` | mirrors `fixtures/contracts/customer.refund.v1.json` (`ledger_consistent` + `within_remaining`, `attempts: 2`, `budgetUsd: 0.10`, `trusted: { order, ledger }`); notes the three SDKs and the `context` opt-in |
| `examples/frameworks/README.md` | called all files "frameworks" | SDK-vs-framework definition; TS recipes → `packages/sdk`, Python → `packages/sdk-python`; no Go framework recipe |
| `apps/web/app/llms.txt/route.ts` | TS + Python only, no install lines | adds install lines, the SDK-vs-framework note, and a Go SDK section |
| `packages/{sdk,sdk-python,sdk-go}/docs/llms.txt` | three identical stale 2.5 KB copies | regenerated from the route (`body("http://localhost:8080")`) — one source of truth |
| `apps/web/components/docs/InstallTabs.tsx` | showed `npm install @ravakalabs/run` first (not published) | from-repo install first + "not on npm/PyPI yet"; CLI from repo; Go via `replace` in go.mod |
| `apps/web/lib/docs.ts` | Quick Start prompt used `npx @ravakalabs/cli serve` | `docker compose up --build -d` / `go run ./cmd/server` + CLI from repo |
| `docs/AS_BUILT.md` | listed only the TypeScript SDK | §4c documents the sync; §5 lists 3 SDKs, CLI, MCP, recipes, demo apps, docs site; npm/PyPI listed as not implemented |
| `docs/ravaka-build-spec.md` | stopped at §18.8 | §18.9 points post-build amendments at `AS_BUILT.md` / `BUILD_LOG.md` |

Verified: `go test ./...` (6 packages), TS 19 · Python 12 · Go 9 SDK tests, `tsc` clean,
`/docs` + `/docs/frameworks` + `/llms.txt` 200, screenshot of the Install block.

### landing: "Measured, not asserted" made readable

The table used mixed denominators (73 **of 80**, 9 **of 100**, 0 **of 20**) with no explanation of
why 80 and 20 differ, and row labels like "How it was asked".

- lead sentence: *"100 invoices, one model, the same answers checked four ways. **80 add up** — there is
  a right answer. **20 contradict themselves** — the printed numbers cannot all be true, so the only
  correct move is to hold them back."*
- column headers carry their denominator: *Correct answer / 80 that add up* · *Wrong answer released
  / all 100* · *Contradictory invoice held back / 20*
- row labels say what checked the answer: *Nothing — use the raw answer* · *JSON shape only (schema)* ·
  *Rules, no retry* · *Rules + retry with feedback*
- closing note adds the honest recovery caveat: 77 of 80 vs 73 of 80, directional, not significant.

### third live app: Refund desk (`/refund`)

`examples/refund-desk/` — a support agent pastes a customer message; the model decides the
refund; Ravaka Run checks the decision against the order record and ledger before anything
is authorized. Its own SQLite DB (`refunddesk.db`: `orders`, `ledger`, `decisions`), live
model only, no fixtures. Contract is `customer.refund@1` from `fixtures/contracts/`.

- **5 orders, 5 scenarios** — over-limit with a partial prior refund (`ORD-1024`),
  window closed (`ORD-1025`), approval needed (`ORD-1026`), already refunded (`ORD-1027`),
  clean (`ORD-1028`).
- **Run both** — `/api/raw` is the naive app: it sends only what an order page has
  (id, paid, item, date) and pays what the model says. Measured live: it pays Rp 500.000
  on ORD-1024 (Rp 200.000 too much), Rp 240.000 after the window closed, Rp 900.000 with
  no approval. `/api/ask` goes through Ravaka Run: capped at Rp 300.000, blocked
  pre-flight on 1025/1027 (`0 attempts · $0`), denial verified on 1026.
- **Decision log** — dry-run authorizations + blocks from the `decisions` table; a
  verified refund books a row and moves no money.
- Wired: `apps/web/app/refund/page.tsx`, `app/refund-api/[...path]/route.ts` (proxy to
  `:3060`), landing "Try a real app" now **three** cards in one row, nav menu "Apps".
- Docs: `examples/refund-desk/README.md`, `examples/README.md`, README, QUICKSTART,
  DEMO_SCRIPT (beat 3b), AS_BUILT §5.

Verified live on `:8090` (pinned ultrafast): all 5 scenarios through `/api/ask` and
`/api/raw`; screenshots of `/refund` (ORD-1024 verified at Rp 300.000 vs raw Rp 500.000;
ORD-1025 blocked pre-flight vs raw Rp 240.000) and of the 3-card landing section.

### /playground kept, updated

It is still the only place to run `content.rewrite`, `agent.deploy` and `budget.execute`, the
fixture/live switch and the per-attempt trace — so it stays. Three fixes:

- under the intro: *"Three of these run as real apps with their own database: Invoice intake ·
  SQL guard · Refund desk. This page runs the same contracts on canned input, so you can see the
  trace."* (links to `/intake`, `/sql`, `/refund`)
- the rail was labelled "your contracts" but holds the contracts the apps and demos use
  (`sql.query@1`, `invoice.intake@1`, `refund.frozen@1` …) plus drafts registered on this
  server → relabelled **"other contracts on this server — the apps and demos use these"**
- SDK snippet used `new Ravaka(...)`; docs teach `createClient({ baseUrl })` → aligned

### playground rail cleaned (DB prune)

The rail showed eight contracts left over from testing (`customer.refund@2` — a live-drafted
variant with a different shape — `ticket.triage@1-2`, `invoice.cascade@1-2`,
`budget.tight@1-2`, `refund.frozen@1`). Deleted those rows from `backend/data/manual.db`
and restarted the backend (contracts reload from DB).

Kept, because the apps/presets use them: the five presets (`agent.deploy@1`,
`budget.execute@1`, `content.rewrite@1`, `customer.refund@1`, `invoice.extract@1`) plus
`invoice.intake@1` and `sql.query@1`.

The playground's "other contracts on this server" rail now shows exactly
`invoice.intake@1` and `sql.query@1`. `refund.frozen@1` and `budget.tight@2` are
re-created on demand by `examples/live-simulation.mjs`; runs that reference pruned
contracts still load (runs store id/version/hash as text) — checked `/runs/<id>` for
each. Re-verified live: refund-desk → verified Rp 120.000, sql-guard → verified,
invoice-intake → contract hash present on the server.

### renamed: Invariant → Ravaka Run (2026-12-20)

Company/brand **Ravaka**, product **Ravaka Run**, tagline *"Run intelligence. Verify
outcomes."* — to sit under the existing Ravaka brand instead of starting a new one.
Backup of the pre-rename tree: `/tmp/backup-pre-rename.tar.gz`.

| | Before | After |
|---|---|---|
| Product name | Invariant | **Ravaka Run** |
| TS package | `@invariant/sdk` | **`@ravakalabs/run`** |
| Python package / import | `invariant_sdk` | **`ravaka_run`** (dist `ravaka-run`) |
| Go module | `github.com/invariant-ai/invariant/…` | **`github.com/davidwinalda/ravaka-run/…`** (Go pkg `ravaka`) |
| CLI | `invariant` (`bin/invariant.mjs`) | **`ravaka`** (`bin/ravaka.mjs`), `@ravakalabs/cli` |
| MCP tools | `invariant_run` … | **`ravaka_run`, `ravaka_receipt`, `ravaka_contracts`, `ravaka_presets`** |
| Env vars | `INVARIANT_URL`, `INVARIANT_API_KEY`, `INVARIANT_SCHEMA_IN_PROMPT` | **`RAVAKA_URL`, `RAVAKA_API_KEY`, `RAVAKA_SCHEMA_IN_PROMPT`** |
| SDK classes | `Invariant`, `InvariantError`, `InvariantTimeoutError`, `InvariantOptions`, `createInvariant` | **`Ravaka`, `RavakaError`, `RavakaTimeoutError`, `RavakaOptions`, `createRavaka`** |
| Skill | `skills/invariant-contracts` | **`skills/ravaka-contracts`** |
| Docs files | `docs/invariant-{build-spec,product-vision,use-cases}.md` | **`docs/ravaka-*.md`** |
| Wordmark | `▲ invariant.` | **`▲ ravaka run.`** |
| Default DB / binary | `invariant.db`, `/out/invariant` | `ravaka.db`, `/out/ravaka` |
| Web package | `@invariant/web` | `@ravaka/web` |

Kept on purpose: the domain term *document invariant / invariants* (consistency rules),
`tiny-invariant` (an npm dependency), and the API paths (`/v1/…` unchanged).

Also: landing eyebrow → "run intelligence · verify outcomes"; metadata title →
"Ravaka Run — run intelligence. Verify outcomes."; examples' decision-log `path` value
`invariant` → `ravaka` (existing rows migrated in `refunddesk.db`); 3 llms.txt copies
regenerated; backend rebuilt as `/tmp/ravaka-server`, all app servers restarted with
`RAVAKA_URL`.

Verified after the rename: `go build ./...` + `go vet ./...`; backend `go test ./...`
(6 packages ok); TS SDK 19 tests; Python SDK 12 tests; Go SDK 9 tests; `tsc --noEmit`;
`/`, `/docs`, `/refund`, `/playground`, `/llms.txt` all 200 with the new brand.

### brand integration — Ravaka Run design system (2026-12-20)

Applied `~/Downloads/ravaka-run-brand` (copied to `docs/brand/` for reference).

- **Tokens** (`apps/web/app/globals.css`): brand yellow `#F1DD47`, charcoal `#17171A`, warm
  white `#FBFAF6` mapped onto the existing semantic tokens (`paper`, `panel`, `ink`,
  `subtle`, `faint`, `rule`, `rule-strong`, `verified`, `blocked`, `warn`, `brand`,
  `brand-strong`) and the shadcn variables (`--primary` is now yellow with charcoal text).
  Fixed `charcoal`/`cream` tokens for surfaces that must stay charcoal in both themes.
  Radius: controls 8px, cards 16px (`rounded-card`), badges pill.
- **Dark theme**: token overrides under `.dark`, a nav toggle (`ThemeToggle`, saved in
  `localStorage` as `ravaka.theme`, applied before first paint by an inline script).
- **Fonts**: IBM Plex removed; system-ui + ui-monospace per the design system (no external
  font request).
- **Logo**: `components/Logo.tsx` — horizontal lockup (`public/brand/logo-horizontal.svg`)
  on light, yellow app icon + light wordmark on dark; nav wordmark replaced; favicon
  `apps/web/app/icon.svg` = `icon-yellow.svg`; `public/brand/{mark,icon-yellow,icon-dark,logo-horizontal}.svg`.
- **Buttons**: primary CTAs yellow/charcoal (hero "Read the docs", nav Quickstart,
  "Run it", "Run both", Send, "Register this contract"); active tabs (CodeTabs,
  InstallTabs, developer-view toggle) use the yellow selected state; secondary buttons
  neutral with a border. Removed yellow-on-white text (bad contrast) and the old
  `bg-ink text-paper` button style.
- **Components**: added `Logo`, `StatusBadge` (icon + word, semantic colour: ✓ verified,
  ⛔ blocked, ✕ failed, neutral raw/fixture), `Metric`, `EmptyState`, `ThemeToggle`;
  reused existing `Card`, `Button`, `Badge`, `CodeBlock`. Refund/SQL decision logs now use
  `StatusBadge`; the refund page has a 3-metric row and `EmptyState`.
- **AskAgent**: the dark input panel now uses fixed `charcoal`/`cream` tokens so it stays
  charcoal in dark mode; placeholder/example chips use `cream/…` instead of `white/…`.
- **Docs**: `docs/brand/` (design system, tokens, approved concept, SVGs) + `README.md` with
  the provenance and the caveat that the SVGs are approximations of the approved raster.

Verified: `tsc --noEmit`, `next build`, all routes 200; screenshots at 1440 and 390 px in
light and dark (landing, docs, playground, refund, runs, benchmarks). No purple branding left.

### fix: hero receipt double-run in dev

React StrictMode runs the mount effect twice, so two concurrent fixture runs shared the
scripted sequence cursor (`[wrong total, right total]`) and interleaved into a false
`FAILED`. `HeroReceipt` now guards the auto-run with a ref — one run on load. Verified:
attempt 1 rejected → retry, attempt 2 accepted, VERIFIED.

### /contracts updated (kept)

The page listed every contract on the server but only had plain-language copy for the five
presets: `invoice.intake@1` and `sql.query@1` rendered as raw ids with raw rule ids, and the
card claimed `fixtures/contracts/sql.query.v1.json` — a file that does not exist (those
contracts are registered by the apps on boot). Kept the page (the design system lists
`/contracts`), fixed it:

- **summary table** at the top: contract · what it is · rules · attempts · max cost · budget
  mode, with anchor links to each card;
- presets first (`fixtures/contracts/`), then **"Used by the apps — registered by the app
  server on boot"** with the real source path (`examples/invoice-intake/server.mjs`,
  `examples/sql-guard/server.mjs`) instead of a fake fixture filename, and the full JSON
  collapsed behind "show the full contract JSON";
- `lib/labels.ts`: added `invoice.intake` and `sql.query` task copy and rule sentences
  (`ledger_consistent`, `select_only`, `no_writes`, `has_limit`);
- intro no longer says "each task in the playground" — it describes all contracts read from
  `GET /v1/contracts`.

### /benchmarks updated (kept, rebuilt in the brand system)

The page showed real numbers but in the old mono-everything style: lowercase mono title,
mono prose, "D · full ravaka run" label, and the same mixed-denominator tables that confused
the landing (73/80 next to 9/100 with no explanation). Kept and rebuilt:

- brand typography: `Benchmarks` title (sans, 3xl), prose in sans, mono only for numbers;
  header meta line (measured date · seed · dataset sha);
- **four headline metrics** (`Metric`): wrong answers released **9 → 0** of 100 ·
  contradictory invoices held back **0 → 20** of 20 · correct on the consistent ones
  **77 of 80** (raw 73 of 80 · directional) · cost per correct **$0.000239**
  (raw $0.000168 · total spend $0.064374);
- arms table: plain names (Nothing — raw model output / JSON shape only / Rules, no retry /
  Rules + retry with feedback (full Ravaka Run)) and denominators in the headers
  (`/ 80 that add up`, `/ all 100`, `/ 20`); the lead line explains the 80 vs 20 split;
- paired table with plain metric names (wrong answer released / correct answer released /
  contradictory invoice held back);
- two cards: **What the numbers say** (incl. recovery caveat p = 0.125) and
  **Method and limits** (dataset mix 20/30/30/20 synthetic, model + temperature 0 + strict
  policy, 10,000 paired bootstrap + exact McNemar, limits) + reproduce command + pointer to
  `docs/BENCHMARK.md`;
- empty state keeps the command that produces the artifact.

Verified: `tsc`, `next build`, screenshots light + dark (1440px).

### new experiment: long-invoice slice (big jump, measured)

Asked for a benchmark with a bigger, curiosity-inducing gap — without inventing numbers.

- Added `-mix "easy:20,medium:30,hard:30,adversarial:20"` to `backend/cmd/proof` and a new
  predeclared difficulty **`brutal`**: 16–24 line items, subtotal/tax/total not printed
  (`-mix brutal:100`). "brutal" counts as consistent (there is a right total).
- Pilot (20 cases, seed 11): raw 18/20 wrong → contract 0.
- **Full run**: 100 cases, seed 2026, `-mix brutal:100`, same model/flags as the main
  benchmark → `artifacts/proof-hard/` (dataset, summary, outcomes) + `artifacts/benchmarks/bench_20261220T042704Z`.
  Cost $0.132886, 23.2 s, dataset sha `d40cb50e…`.

| Arm | correct | wrong released | attempts | cost/correct | p95 |
|---|---|---|---|---|---|
| A raw | 9/100 | **91/100** | 100 | $0.002473 | 718 ms |
| B schema only | 9/100 | **91/100** | 100 | $0.002473 | 718 ms |
| C contract, no recovery | 9/100 | **0/100** | 100 | $0.002473 | 718 ms |
| D full Ravaka Run | 15/100 | **0/100** | 264 | $0.004406 | 1719 ms |

Paired vs raw: wrong release **−91.0 pts** [−96.0, −85.0], McNemar p = 8.1e−28 (91/0);
D correct release +6.0 pts [2.0, 11.0], p = 0.031.

Surfaced:
- **Landing → "Measured, not asserted"**: a callout card above the standard table with the big
  number **91 → 0** (red 91 "of 100 wrong totals the raw model released" → green 0 "with
  Ravaka Run — and 15 totals right instead of 9"), plus the 4-arm table for the slice; the
  standard table stays below, relabelled "Everyday invoices". Header counts 200 invoices.
- **`/benchmarks`**: two slices — "Long invoices" first (no adversarial column), then
  "Everyday invoices"; metrics adapt when a slice has no adversarial cases; method card
  explains both and the `-mix brutal:100` command.
- **Docs**: `docs/BENCHMARK.md` new section (predeclared, same flags, cost, dataset hash,
  caveat that it is a harder slice, not a replacement), README numbers table, this log.

### landing: "Measured, not asserted" — one table, not two

The long-invoice callout carried its own 4-arm table and the everyday slice had another, so the
section showed the same four rows twice. Merged:

- callout card keeps only the big **91 → 0** + one sentence (no table inside);
- **one** table, four rows (the same four ways of checking), three columns:
  `Long invoices: wrong total released / 100` · `Everyday: wrong answer released / 100` ·
  `Everyday: contradictory held back / 20`;
- footnote carries the correct-answer numbers (everyday 73/80 → 77/80, directional; long
  invoices 9 → 15 of 100).

### landing: restored the top version (callout table + everyday table)

The merge into one table was reverted at the user's request — the preferred layout is the
earlier one:

- **Long invoices callout card** with the big **91 → 0** and its own 4-arm table
  (What checked the answer · Correct total · Wrong total released · Attempts — 100 / 100 /
  100 / 264);
- then **Everyday invoices** paragraph + its own 4-arm table (Correct answer / 80 that add
  up · Wrong answer released / all 100 · Contradictory invoice held back / 20);
- footnote unchanged. `attempts` added to the landing `Arm` type so the column shows the
  real numbers.

### landing: everyday table + footnote cut to one line

The long-invoice card is the hook; the second table and the footnote below it repeated the
same story. Removed both from the landing and replaced them with one sentence under the card:

> Everyday invoices — 100 more, 20 of them contradictory: 9 of 100 wrong answers released by
> the raw model, 0 with Ravaka Run, and all 20 contradictions held back. **both slices on the
> benchmarks page →**

The everyday table stays as a fallback if the long-invoice artifact is missing; `/benchmarks`
still has the full both-slice tables, paired stats, method and limits.

### consistency pass + full test run (2026-12-20)

**Counts made consistent** (the landing said "200 invoices" in the header while the card said
"100 documents" and the line said "100 more"):

- landing header → `one model · measured 2026-12-20` (no arithmetic);
- card eyebrow → `LONG INVOICES · 100 INVOICES · 16–24 LINE ITEMS …`;
- everyday line → `Everyday invoices — 100 more, 20 of them contradictory: …`;
- `/benchmarks`: "Two frozen slices of 100 invoices each"; "documents" → "invoices" everywhere;
  nav menu note → "two slices of 100 invoices, four ways, measured".

**Two real bugs found by the functional test** (fixed):

1. `GET /v1/contracts/{id}/{version}` omitted `mockAction` and `context`, so a client could not
   see that `customer.refund` opts the model into `trusted.order` / `trusted.ledger` (or
   reconstruct the contract). The response now includes both when set.
2. Shipped fixtures are the source of truth, but `SaveContract` was `ON CONFLICT DO NOTHING`,
   so the ledger kept an older definition/hash after a fixture changed (`context` was added
   earlier). At boot the server now refreshes any fixture row whose hash differs
   (`RefreshContract`) and logs it: 4 presets refreshed (`857bb91b→2f1fdaad`,
   `3289f996→948e2972`, `6440d8ae→d1e6216e`, `8073d210→a18a20bb`).
   `/contracts` now also renders `mockAction` + `context` in the contract JSON.

**Test run**

| Suite | Result |
|---|---|
| `go test ./...` (6 packages) | ok |
| `go test -race ./...` | ok |
| `TestFivePresetsThroughHTTP` + `TestIdempotencyKey` | pass (5 presets) |
| TS SDK `npm test` | 19 pass |
| Python SDK | 12 pass |
| Go SDK | 9 pass |
| Web `tsc --noEmit` + `next build` | clean |
| API functional script (27 checks: health, 7 contracts, 5 presets + result/failure shape, idempotency same-key/different-body, attempts evidence, pagination, contract round-trip 200 / conflict 409 / invalid 400, insights, benchmarks, draft, 404s) | 27/27 pass |
| Apps functional (refund-desk 5 orders + verified 300k + pre-flight blocked + raw overpays; sql-guard verified + delete blocked; invoice-intake contract + samples) | 9/9 pass |

**UI check**: screenshots of landing (light 1440 / dark 1440 / mobile 390), `/benchmarks`,
`/contracts` — counts, labels and brand consistent; `context`/`mockAction` visible in the
contract JSON.

### hero: 10+ live scenarios, real runs, four stamps (2026-12-20)

- **Hero runs the real model** (`mode: "live"`, falls back to fixture only if the server
  returns 503 `LIVE_DISABLED`). Receipt shows `mode: live · real model`, the real cost
  (`$0.0001xx reported`), and `scenario N of 14 · live model · ~$0.0002`.
- **Random scenario per page load**; **"run another"** picks a different one (never the one on
  screen) and shows a busy state (`calling the real model…`, button `running…`) so a click
  always responds. `?scenario=<preset id>` pins one (demos / screenshots).
- **14 scenarios**, all labelled: the 5 original tasks + **5 new tasks** (new contracts +
  cases, not reusing existing ones):
  `ticket.triage`, `expense.approve`, `access.grant`, `quote.check`, `email.reply`
  + `invoice.audit` (new, for the escalation stamp) and the second cases of the original
  contracts.
- **Four stamps**: `VERIFIED` (green), `BLOCKED` (red, authorization / budget),
  `FAILED` (red, never satisfied the contract), **`ESCALATED`** (amber, `source_inconsistent`
  — sent to a human, never retried; "a retry cannot fix a document whose numbers contradict
  each other"). Escalation is deterministic because `invoice.audit@1` tells the model to copy
  the printed numbers and not correct them: 5/5 live runs escalated.
- New contracts are in `fixtures/contracts/` (11 now) with cases in `fixtures/cases/` (14);
  labels + rule sentences added in `lib/labels.ts`; `/contracts` and `/playground` include
  them; `llms.txt` lists all tasks; `packages/*/docs/llms.txt` regenerated.
- **Fixed: demo global budget**. Fixture runs were counting toward
  `DEMO_GLOBAL_BUDGET_MICROUSD`, so repeated landing loads exhausted $1 and every run
  returned `budget_exceeded`. The global cap now sums **live runs only**, and the default
  cap is $5 (`config`, `compose.yaml`, `.env.example`).

Verified live: all 14 scenarios run; reloads and "run another" rotate scenarios; stamps seen
across loads `{VERIFIED, BLOCKED, FAILED, ESCALATED}`; `go test ./...` ok, SDKs 19/12/9,
`tsc` + `next build` clean, functional script 27/27.

### hero: replay recorded live runs — zero cost on "run another"

The hero was calling the live model on every page load and every click (~$0.0002 each).
Now it replays **real runs recorded once** from the local server:

- `artifacts/hero-runs.json` + `apps/web/lib/hero-runs.json` — 14 scenarios, each a real
  live run (`mode: live`) with its run id, attempts, checks, result/failure, usage and
  cost. Recorded 2026-12-20 in one pass (~$0.0017 total), model pinned ultrafast.
- `HeroReceipt` takes the recorded scenarios as a prop: random on load, **"run another"**
  picks a different one instantly — **no network request, $0**. `?scenario=<preset id>` pins.
- Receipt labels it honestly: `mode: live · recorded 2026-12-20`, real run id, real reported
  cost, footer `scenario N of 14 · recorded live · replay is $0`.
- Landing note: "↑ a real run, recorded live on 2026-12-20 — press run another for the next".
- The four stamps are all in the recorded set: VERIFIED (9), BLOCKED (2: access.grant,
  expense.approve), FAILED (1: budget.execute rule_failed), ESCALATED (1: invoice.audit
  source_inconsistent).
- Live inference stays where it belongs: `/playground` and the three apps still call the model.

Verified with CDP: load + 3 clicks → **0 requests to `/api/v1/runs`**, runs in the DB
unchanged (523 = 509 + the 14 recordings), scenario changes on each click.

### landing benchmark card: which row is Ravaka Run, and why 15 is the right number

The table had four neutral row labels ("Nothing — use the raw answer", "JSON shape only",
"Rules, no retry", "Rules + retry with feedback") so a reader could not tell which row was
Ravaka Run, and "Correct total 15 of 100" read like a poor score.

- rows renamed to plain actions: **Just ask the model — nothing checked** · **Check the JSON
  shape only** · **Ravaka Run — rules, no retry** · **Ravaka Run — rules + retry with
  feedback**; the two Ravaka Run rows carry a yellow `RAVAKA RUN` pill and a light yellow row
  tint;
- the **Attempts** column became **Refused — nothing booked** (0 / 0 / 91 / 85) so the 15
  has an obvious complement;
- callout reworded: "**91** wrong totals released when you just ask the model → **0** with
  Ravaka Run — every total it released was right";
- plain explanation under it: "Ravaka Run does not make the model better at sums. It checks
  the answer before anything is booked: 85 totals it could not verify were **refused** (not
  paid, not booked) and the 15 it released were all right." + footnote "85 refused is not a
  failure … a wrong total that gets through is the expensive one.";
- same labels on `/benchmarks` and the same explanation in `docs/BENCHMARK.md` and `README.md`.

### a real refused example (why Ravaka Run does not "fix" a wrong total)

Pulled from `artifacts/proof-hard/proof.db` — case `inv_005`:

- **INV-2026-625**, 24 line items, tax 11%, subtotal/tax/total not printed.
  Record (PO) says the right total is **Rp 37.462.500** (subtotal 33.750.000, tax 3.712.500).
- Raw path: booked **Rp 33.411.000** — Rp 4.051.500 too high.
- Ravaka Run: ask 1 → Rp 33.411.000 (3 rules failed) → retry with feedback; ask 2 →
  Rp 35.631.000 (still wrong) → retry; ask 3 → Rp 35.353.500 (still wrong) → **refused,
  nothing booked**. 3 attempts, $0.000682.

Why it is not "fixed": the engine never writes the answer. It sends the failed rule and the
model's own previous answer back; when the model still cannot add 24 numbers, the contract
refuses. The trusted record is what an answer is checked against — substituting the engine's
own number and calling it verified would hide exactly the failure the contract exists to catch.

Surfaced:
- landing long-invoice card: compact example line under the table + "the full example →";
- `/benchmarks` long slice: an **"Example — one of the 85 refused"** card with the three asks,
  the raw-path booking, and the explanation;
- `docs/BENCHMARK.md` / README already carry the refused-vs-released framing.

### publish prep: npm + PyPI packages verified (not published)

Made the packages publishable and tested them end to end:

- **npm** — removed `private: true` from `@ravakalabs/run`, `@ravakalabs/cli`; added
  `license: MIT`, `repository`/`homepage`/`bugs` (`github.com/davidwinalda/ravaka-run`),
  `keywords`, `files`, `engines`, `publishConfig.access = public`, and `prepublishOnly`
  (build + test) for the SDK. New `@ravakalabs/mcp` package (`bin: ravaka-mcp`), depending on
  `@ravakalabs/run`; its server now imports `@ravakalabs/run` with a fallback to `../sdk/dist` so it
  works both in the repo and when installed from npm. READMEs added for the three npm
  packages and the Python package.
- **PyPI** — `pyproject.toml`: `readme`, `license`, `authors`, `keywords`, `classifiers`,
  `[project.urls]`; added `__version__ = "0.1.0"` (after `from __future__` — first attempt put
  it before and broke the import, caught by the venv install test).
- **LICENSE** — MIT at the repo root (default; confirm with the maintainer).
- **`docs/PUBLISH.md`** — state, what is verified, what is still needed (npm login — the
  `~/.npmrc` token returns 401; PyPI token + `twine`; GitHub repo does not exist yet; license
  confirmation), and the exact publish commands. `make publish-check` dry-runs all tarballs
  and builds the wheel.
- Install lines in docs still say "not published yet — from this repo"; flip them after the
  first publish.

Verified: `npm pack` + install in a temp project for all three npm packages (SDK exports,
`ravaka --version`, `ravaka contracts`, MCP `initialize`/`tools/list`); `pip wheel` + fresh
venv install for `ravaka-run` (import + `__version__` + exports); registry lookups return 404
for `@ravakalabs/run`, `@ravakalabs/cli`, `@ravakalabs/mcp`, `ravaka-run` (names free at check time);
`npm whoami` 401 (no valid token), `github.com/davidwinalda/ravaka-run` 404, folder is not a git repo.

### pre-push cleanup + manual repo guide

- Removed the 30 MB compiled `backend/proof` binary (left by a `go build ./cmd/proof`) and
  git-ignored the Go build outputs (`backend/proof`, `backend/server`, `backend/livesmoke`,
  `backend/insights`). What will be committed: **276 files, 4.3 MB**, no `*.db`, `.env`,
  `node_modules`, `.next`, `dist`.
- Wrote `docs/PUBLISH_REPO.md`: owner decision (`ravaka` org vs `davidwinalda`), `git init`
  + commit + sanity greps, creating the repo in the GitHub UI or with `gh`, push, post-push
  checks, `packages/sdk-go/v0.1.0` tag, then npm (needs `--otp`) and PyPI.

### pre-push secret audit (clean)

Scanned every file that would be committed (256 files, 4.1 MB) for key/token/password
patterns and personal data, and verified the ignore rules by doing a throwaway
`git init && git add -A` in a copy.

- **0 hits**: Fireworks `fw_…`, `sk-…`, GitHub tokens, AWS `AKIA…`, Slack `xox…`, private-key
  blocks, JWTs, hardcoded `Bearer` tokens, password/secret values, email addresses, phone
  numbers, `/Users/…` paths.
- Removed / ignored things that should not ship: `poc/*.sqlite3*` (local PoC databases) and
  `*.sqlite3*` added to `.gitignore`; `packages/sdk-python/build/`, `*.egg-info/`,
  `apps/web/tsconfig.tsbuildinfo` removed and ignored; the 30 MB `backend/proof` binary removed
  earlier and Go build outputs ignored.
- Scrubbed local-tooling references: `poc/idem.py` no longer reads `~/.pi-nexus/agent/auth.json`
  (env var only), same for `poc/README.md`; `config/models.json` source URLs and the build
  spec no longer mention a local path; `docs/PUBLISH_REPO.md` uses `/path/to/ravaka-run`.
- Only `.env.example` is tracked, with empty values (`FIREWORKS_API_KEY=`, `RAVAKA_API_KEY=`).
- Executables tracked: `packages/cli/bin/ravaka.mjs`, `packages/mcp/server.mjs`.
- Tests re-run after the cleanup: `go build ./...` ok, Python SDK 12 tests ok.
