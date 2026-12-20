# Submission — Fireworks Ultra-fast Buildathon (Indie track)

Status: prepared, **not submitted**. The maintainer submits.

## Checklist

| Item | State | Notes |
|---|---|---|
| Public GitHub repository | ☐ | push this repo as `ravaka-run`, verify no `.env`, `*.db`, keys |
| Name availability | ☐ | check npm scope `@ravakalabs/run` / `@ravakalabs/cli`, PyPI `ravaka-run`, GitHub `ravaka-run` before publishing |
| Project description (≤180 chars) | ☑ draft | 153 chars, see below |
| Human-narrated demo video | ☐ | script in `docs/DEMO_SCRIPT.md` |
| Literal sentence in the video | ☐ | "My favorite feature about Fireworks Nexus is…" |
| Redacted `Analytics → Usage` screenshot | ☐ | capture from the maintainer's Nexus account |
| Redacted `Analytics → Savings` screenshot | ☐ | same |
| Benchmark results published | ☑ | `docs/BENCHMARK.md` + `artifacts/proof/` |
| Documented Nexus development workflow | ☑ | see "Development tooling" below |
| Dashboard submission confirmed | ☐ | maintainer only |

## Project description (153 chars)

```
Ravaka Run: contract-based execution for AI operations. Define success, verify every result, recover when allowed, block permission and budget violations.
```

## What was built during the build period

All of it. Repository created 2026-12-18; the earlier `poc/` directory contains
experiments from the same day (idempotency ledger, socket-cut tests) that were
kept as evidence and are not part of the product.

| Part | Files |
|---|---|
| Contract engine (JSON Schema + CEL + typed rules) | `backend/internal/contracts`, `backend/internal/validation` |
| Pricing registry + reservation math + budget policies | `config/models.json`, `backend/internal/policy` |
| Execution engine (bounded attempts, recovery, terminal denials) | `backend/internal/engine` |
| Providers: deterministic fixture + Fireworks/Nexus adapter | `backend/internal/providers` |
| Store (SQLite WAL, atomic reservation, idempotency, mock actions) | `backend/internal/store` |
| HTTP API | `backend/internal/api` |
| Benchmark harness + statistics | `backend/cmd/proof`, `backend/internal/stats` |
| Live smoke | `backend/cmd/livesmoke` |
| UI (landing, playground, docs, apps, runs, benchmarks) | `apps/web` |
| SDKs | `packages/sdk` (TypeScript, 19 tests) · `packages/sdk-python` (12) · `packages/sdk-go` (9) |
| CLI · MCP server | `packages/cli` · `packages/mcp` (4 tools) |
| Framework recipes + demo apps | `examples/frameworks/` (6) · `examples/{invoice-intake,sql-guard,support-app,ad-copy}` |

## Development tooling — Nexus usage (honest)

- Development ran in **Pi connected to Fireworks Nexus** with `Nexus Auto`
  (`auto`), which routed development turns to
  `deepseek-v4p1-flash-1214-ultrafast`. No global Pi configuration was modified.
- Runtime inference in this project uses the **Fireworks inference API**
  (`https://api.fireworks.ai/inference/v1`) with a **pinned** model
  (`accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`) under the
  strict budget policy. `auto` is supported at runtime but refused under strict
  pricing because the served model is not known before dispatch — that is a
  design decision, documented in `docs/ravaka-build-spec.md` §18.
- Nexus documentation was checked for programmatic runtime use
  (`docs.fireworks.ai/nexus/apis-and-sdks`) and for service accounts
  (`…/nexus/service-accounts`). The public demo must use a **service account
  key**, never a personal key.
- Development-time Nexus usage and runtime inference billing are separate.

## AI assistance disclosure

The implementation was written by an AI coding agent (Pi + Nexus Auto) under
the maintainer's direction, with the maintainer reviewing decisions, running the
live smoke and recording the demo. No benchmark number, screenshot or model call
in this repository was fabricated; every number in `docs/BENCHMARK.md` and
`artifacts/` comes from a recorded run.

## Verified before submission

```bash
cd backend && go test ./... && go test -race ./...
cd packages/sdk && npm test
cd packages/sdk-python && python3 -m unittest discover -s tests
cd packages/sdk-go && go test ./...
cd apps/web && npx tsc --noEmit && npm run build
docker compose up --build -d && curl -s localhost:8080/healthz
```

## Known gaps (state these in the video if asked)

- Recovery effect is directional, not significant (p = 0.125, n = 100).
- Trusted source facts are supplied by the harness.
- SQLite, single instance. Cancellation is cooperative (`POST /v1/runs/{id}/cancel`);
  a dispatch already in flight may still be billed.
- Blocked-path presets (refund over limit, production deploy, budget cap) are
  demonstrated with fixtures; the live model obeyed the contract on the happy
  path.
- License: MIT. Published 2026-12-20: npm `@ravakalabs/run` / `@ravakalabs/cli` /
  `@ravakalabs/mcp`, Go module `v0.1.0`; PyPI `ravaka-run` still to upload — see `docs/PUBLISH.md`.
- Renamed from "Invariant" to **Ravaka Run** on 2026-12-20; the npm scope `@ravakalabs/run`,
  PyPI name `ravaka-run` and GitHub repo `ravaka-run` have not been checked for availability yet.
