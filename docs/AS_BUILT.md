# As built vs. the plan

The `docs/` folder holds three pre-implementation documents:

| Document | Level | Authority |
|---|---|---|
| `ravaka-product-vision.md` | concept + illustrative API sketches | **not** the spec — it says so itself ("proposed API design, not an existing package") |
| `ravaka-use-cases.md` | concepts (YAML sketches, 15 domains) | **not** the spec — "proposed functionality, not currently implemented" |
| `ravaka-build-spec.md` | the engineering brief | **authoritative**; §18 records amendments made during the build |

This file lists where the code differs from those documents and why.

## 1 · Where the documents disagree with each other

| Topic | Vision / use-cases say | Build spec says | What we built |
|---|---|---|---|
| How a caller invokes a contract | `ai.run({ task, schema, validate: ["total == subtotal + tax"], policy })` | `POST /v1/runs` with `contract_id` + `contract_version`; contracts are immutable server-side artifacts | build spec: `ai.run({ contract_id, contract_version, input, trusted })` |
| Contract file format | YAML (`operation:`, `rules: - total == subtotal + tax`) | JSON with `output`, `input`, `trusted` variables | build spec: JSON, expressions written `output.total == output.subtotal + output.tax` |
| Dashboard numbers | 12,840 operations, 99.2% verified | "no invented … usage numbers or benchmark data" | real numbers only: 100 invoices, 9 → 0 wrong releases |

## 2 · Amendments made during the build (recorded in build-spec §18)

| Change | Why |
|---|---|
| rules gained `kind` (`cel` · `protected_facts` · `authorization`), `class` (`source` · `consistency`) and `params` | protected facts and authorization cannot be expressed as a bare CEL expression; `class` decides retry vs escalate |
| policy gained `budgetPolicy` (`strict` · `bounded_auto` · `best_effort`) | `auto` routing has no price before dispatch, so strict mode must refuse it |
| `mockAction` on a contract + `mock_actions` table | verified refund/deploy runs record a dry-run authorization and nothing else |
| Budget accounting uses `COALESCE(actual, reservation)` | a finished attempt releases its unused reservation (was: sum of all reservations forever) |
| Benchmark is four arms, not two | ablation: schema-only vs rules vs recovery |
| `source_inconsistent` escalation | a document whose printed numbers contradict each other cannot be fixed by retrying |

## 3 · Budget preset numbers differ from build-spec §8

Spec: fixture attempts "reserve/consume $0.01, $0.01, $0.06; next $0.06 exceeds $0.10 cap".
As built: fixture costs **$0.04, $0.04, $0.01**, and the reservation for the next attempt
is **≈ $0.0124** (computed from `maxOutputTokens: 8192` × the real ultrafast rate
$1.50/M). Committed $0.09 → remaining $0.01 → the fourth dispatch is refused.

Why: reservations are computed from `config/models.json` and token bounds, never from
fixed numbers. The spec's figures were illustrative; the arithmetic had to follow the
real pricing registry.

**Known weakness:** `budget.execute`'s rule compares against a server-side secret the
model is never told, so the task can never pass — it is a rigged contract that exists
only to demonstrate the budget cap. In live mode it always ends `failed`.

## 4 · Spec items closed after the first review

| Spec item | State | How |
|---|---|---|
| `POST /v1/runs/{id}/cancel` + SDK `cancelRun()` | ✓ | cancels a queued/running run (cooperative context cancel), terminal runs unchanged; SDK test added |
| `GET /v1/benchmarks`, `/v1/benchmarks/{id}` | ✓ | `proof -server-db` persists manifest/summary/cases; API serves them |
| `POST /v1/contracts` | ✓ | validates + compiles the contract, immutable per (id, version): 201 created, 200 same hash, 409 different definition, 400 `INVALID_CONTRACT` |
| `DEMO_GLOBAL_BUDGET_MICROUSD` | ✓ enforced | per UTC day, checked inside the same transaction as the per-run reservation; blocks before dispatch (`budget_exceeded`) |
| `benchmarks` / `benchmark_cases` tables | ✓ used | populated by `proof -server-db` |
| `artifacts/benchmarks/<id>/` layout | ✓ | `manifest.json`, `summary.json`, `outcomes.csv`, `report.md` |
| `/docs` page | ✓ | quickstart, curl, SDK, API table, semantics, limits |
| CI workflow | ✓ | `.github/workflows/ci.yml`: go build/vet/test/race, SDK tests, web typecheck + build |
| `fallbackModel` | ✓ tested | attempt 2 uses the fallback model when attempt 1 fails |
| Cursor pagination on `GET /v1/runs` | ✓ | `limit` + `cursor`, returns `next_cursor` |

## 4b · Still not implemented

| Spec item | State | Note |
|---|---|---|
| Playwright E2E | ✗ | API-level E2E exists (`TestFivePresetsThroughHTTP`); no browser automation |
| Public guest mode / per-session quotas | ✗ | `RAVAKA_API_KEY` auth + global demo budget only; local single-user mode |
| Postgres | ✗ | SQLite, single instance |
| `demo_quota` per-session rows | ✗ | the table exists; the global cap is enforced via `attempts` |
| npm / Go publication | ✓ 2026-12-20 | npm `@ravakalabs/run` 0.1.3 · `@ravakalabs/cli` 0.1.3 · `@ravakalabs/mcp` 0.1.1 · Go module `…/packages/sdk-go@v0.1.0` · GitHub Release `v0.1.4` server binaries (so `ravaka serve` runs without the repo, and auto-updates) |
| PyPI publication | ✓ 2026-12-20 | `ravaka-run` 0.1.0 on PyPI (wheel + sdist, MIT, `requires-python >=3.9`); `pip install ravaka-run` verified in a clean venv |

## 4c · Documentation sync (2026-12-19)

- **SDK vs framework is now explicit** in the docs (`/docs`, `/docs/frameworks`),
  README, QUICKSTART, `examples/frameworks/README.md` and `GET /llms.txt`:
  an SDK is per language (TypeScript · Python · Go); a framework is a recipe that
  uses one (Next.js · Express · FastAPI · Flask · OpenAI tools · LangChain).
  MCP, the HTTP API and the CLI are listed as other surfaces, not frameworks.
  Go has an SDK and no framework recipe.
- **One canonical refund contract** everywhere: `fixtures/contracts/customer.refund.v1.json`
  (`action`/`order_id`/`amount`/`reason`; `ledger_consistent` + `within_remaining` …;
  `attempts: 2`, `budgetUsd: 0.10`, `strict`). The landing's live draft is labelled as a
  **new** contract, and registering a colliding id bumps the version (409 → v2).
- `QUICKSTART.md` rewritten — it still described the earlier idempotency proxy.
- README API table, limits, CLI/install lines and repository layout updated; cancel
  endpoint is documented as cooperative (no longer "no cancel endpoint").
- `packages/*/docs/llms.txt` is generated from `apps/web/app/llms.txt/route.ts`
  (single source) and now includes the Go SDK section and install lines.
- `docs/SUBMISSION.md` lists all three SDKs, CLI, MCP and the demo apps; verified
  commands include the Python and Go SDK tests.

## 4d · Brand integration (2026-12-20)

Ravaka Run brand package applied to `apps/web` (see `docs/brand/`):

- brand tokens — yellow `#F1DD47`, charcoal `#17171A`, warm white `#FBFAF6` — mapped onto
  the existing semantic tokens (`paper/panel/ink/subtle/faint/rule/verified/blocked/warn/brand`)
  and the shadcn variables, in `apps/web/app/globals.css`; both light and dark themes;
- system fonts only (IBM Plex removed) per the design system;
- logo: horizontal lockup in the nav (yellow app icon + light wordmark in dark mode),
  favicon `app/icon.svg` = `icon-yellow.svg`, assets in `public/brand/`;
- primary CTAs are yellow with a charcoal label (hero, Quickstart, Run, Run both, Send,
  Register); secondary buttons stay neutral with a border;
- new components: `Logo`, `StatusBadge` (icon + word, semantic colour), `Metric`,
  `EmptyState`, `ThemeToggle`; existing `Card`, `Button`, `Badge`, `CodeBlock` kept;
- dark mode: token overrides + a toggle in the nav, saved in `localStorage` and applied
  before first paint.

Known: the SVGs are approximations of the approved raster, not a pixel-perfect trace;
`logo-horizontal.svg` uses a system font for the wordmark. No purple branding remains.

## 5 · Spec items that are done

Contract engine (strict JSON, JSON Schema, CEL with cost limit, typed rule kinds,
rejected invalid contracts) · provider adapter (fixture + Fireworks/Nexus, live smoke
recorded) · bounded recovery with feedback · terminal authorization and budget blocks ·
pre-dispatch reservation with fail-closed pricing · evidence per attempt (requested vs
served model, tokens, reservation, reconciled cost, rule outcomes, decision) · five
presets through one engine · playground, runs, contracts, benchmarks pages · docs site
(`/docs`, primitives, guides, frameworks, agents, API) · three SDKs (TypeScript 19 tests,
Python 12, Go 9) · CLI · MCP server (4 tools) · six framework recipes · four demo apps ·
four-arm benchmark with paired statistics · three live demo apps on the landing
(`/intake`, `/sql`, `/refund`) · Docker Compose · Makefile · README · submission + demo-script docs.

## 6 · Known inaccuracies in the docs folder

- `ravaka-product-vision.md` §6 dashboard (12,840 / 99.2% / 1,428 / $0.0084) is
  labelled illustrative; it is not measured and must never be quoted as a result.
- `ravaka-use-cases.md` describes 15 domains; only 5 are implemented as presets.
- `ravaka-build-spec.md` §14's phase time boxes were estimates and did not hold
  (the build took one day, not the estimated 21–34 hours).
