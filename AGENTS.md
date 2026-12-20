# AGENTS.md — Ravaka Run coding agent instructions

Build Ravaka Run v0.1, a contract-based reliability layer for AI operations.

## Read first

1. `docs/ravaka-build-spec.md` — authoritative MVP specification, acceptance criteria, API and implementation sequence.
2. `docs/ravaka-product-vision.md` — product vision and positioning.
3. `docs/ravaka-use-cases.md` — fifteen use cases; five P0 demos only for the buildathon.

Inspect the existing repo, preserve unrelated work, and record progress in `docs/BUILD_LOG.md`. Start with the smallest working invoice vertical slice (fixture provider → schema/CEL → bounded recovery → persistence → HTTP API). Then integrate Fireworks live inference, generalize five presets, build SDK/UI, benchmark and ship. Use the same engine across presets. Do not build a mock-only product and call it finished.

## Non-negotiable rules

- Never return unverified results as verified. Contract pass does not establish universal factual truth.
- Treat model output as untrusted. Server controls trusted context, permissions, prices and budgets. No real refunds or deployments in demos.
- Bound attempts, time, concurrency and cost before dispatch; unknown pricing fails closed in strict live mode.
- Separate fixture mode from live mode everywhere. Never invent model calls, usage, metrics, screenshots or benchmark outcomes.
- Never expose keys, confidential source code or private traces. Do not alter global Pi settings. Do not spend money or submit competition entries without authorization.
- Run tests after each vertical slice; fix regressions. Do not silently change scope or weaken validators to make tests pass.

## Delivery

Prioritize P0 and cut optional polish before safety/testing. Provide one-command fixture startup, authorized live smoke, five demos, SDK, reproducible benchmark, docs, and deployment instructions. At the end report actual commands/results, remaining blockers and next steps. See the specification's Definition of Done.

## Building contracts for users

When asked to enforce a reliability check on an AI operation, use the skill in
`skills/ravaka-contracts/SKILL.md` (also `CLAUDE.md`). Prefer
`POST /v1/contracts/draft` for a sentence-level request, or compose the SDK
primitives `createContract`, `createRule.*`, `createPolicy`, `createRunner`.
The whole API is in `GET /llms.txt`.
