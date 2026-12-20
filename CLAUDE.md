# CLAUDE.md

Read `AGENTS.md` first — it is the project's engineering instruction.

## Building contracts for a user

When the user asks for a reliability check on an AI operation ("make sure the
refund can't exceed the balance", "the rewrite must keep the price"), use the
skill in `skills/ravaka-contracts/SKILL.md`. In short:

1. Prefer `POST /v1/contracts/draft` with the user's sentence — it drafts and
   validates the contract for you.
2. Or compose it from the SDK primitives: `createContract`, `createRule.cel` /
   `.consistency` / `.authorization` / `.protectedFacts`, `createPolicy`,
   `createRunner`.
3. The full API is in `GET /llms.txt` on the running server (or `docs/`).

Rules you must not break: only `status === "verified"` carries a result;
authorization and budget failures are terminal and never retried; `trusted`
facts come from the caller's system, never from the model.
