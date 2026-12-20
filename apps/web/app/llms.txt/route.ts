import type { NextRequest } from "next/server";

// Machine-readable description of Ravaka Run for agents, in the llms.txt
// convention: one plain-text file an agent can read before writing code.
export const dynamic = "force-dynamic";

function body(base: string): string {
  return `# Ravaka Run

> Contract-based execution for AI operations. You declare what a result must
> satisfy, which source of truth to compare against, and what the engine may do
> when the answer fails. It returns a verified result or a controlled failure —
> never an unchecked one.

Base URL: ${base}
Docs:     ${base}/docs
Presets:  ${base}/api/v1/presets

## The one rule

Only a run with status "verified" carries a result. Every other terminal status
("failed", "blocked", "cancelled") has result: null and a failure { code, message, failed_rule_ids }.

## How a run works

1. Resolve an immutable contract: outputSchema (JSON Schema) + rules + policy.
2. Reserve the maximum possible cost BEFORE dispatch. Unknown price => refuse (strict).
3. Call the model, record requested vs served model, tokens, cost.
4. Validate: strict JSON, JSON Schema, then rules (cel | protected_facts | authorization).
5. Recoverable failure (schema_invalid, rule_failed, provider_transient) => retry with
   the failed rule ids + the model's previous answer as feedback, bounded by maxAttempts.
   If two attempts produce the same answer with the same failed rules the engine stops
   (no-progress stop, policy.stopOnNoProgress). policy.models is a cascade: attempt n
   uses models[n-1], last entry repeats.
   Terminal failure (authorization_denied, budget_exceeded, budget_policy_unknown,
   source_inconsistent) => stop immediately, never retry.
6. Persist evidence: per-attempt checks, reservation, reconciled cost, decision.

## HTTP API

POST   ${base}/api/v1/runs                     create a run (202) — Idempotency-Key honoured
GET    ${base}/api/v1/runs/{id}                state, result, failure, usage
GET    ${base}/api/v1/runs/{id}/attempts       attempts + checks + events
POST   ${base}/api/v1/runs/{id}/cancel         cancel a queued/running run
GET    ${base}/api/v1/runs?limit=&cursor=      history, newest first
GET    ${base}/api/v1/contracts                contract metadata
POST   ${base}/api/v1/contracts                create an immutable version
GET    ${base}/api/v1/contracts/{id}/{version} full contract (schema, rules, policy, hash)
POST   ${base}/api/v1/contracts/draft          { description } -> a validated contract drafted by the model
GET    ${base}/api/v1/presets                  curated cases (input + trusted + expected)
GET    ${base}/api/v1/models                   models, pricing status, live flag
GET    ${base}/api/v1/metrics                  counts, recovered, known cost
GET    ${base}/api/v1/insights/routing         per (contract, model): pass@1, cost per success -> cascade
GET    ${base}/api/v1/insights/rules           per rule: checks, passed, failed, never-failed / never-passed
GET    ${base}/api/v1/benchmarks[/{id}]        saved benchmark summaries / per-case rows
GET    ${base}/healthz                         readiness

Create a run:

curl -s -X POST ${base}/api/v1/runs \\
  -H 'Content-Type: application/json' \\
  -H 'Idempotency-Key: ticket-4412' \\
  -d '{
    "contract_id": "invoice.extract",
    "contract_version": 1,
    "mode": "fixture",
    "input":   { "text": "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
    "trusted": { "source": { "invoice_id": "INV-2026-001", "subtotal": 10000000,
                             "tax": 1100000, "total": 11100000, "currency": "IDR" } }
  }'

## Error codes (HTTP)

INVALID_REQUEST 400 · UNAUTHORIZED 401 · NOT_FOUND 404 · IDEMPOTENCY_CONFLICT 409
TOO_LARGE 413 · QUEUE_FULL 429 · LIVE_DISABLED 503 · INVALID_CONTRACT 400 · CONTRACT_CONFLICT 409

## Run failure codes

schema_invalid · rule_failed · provider_transient · provider_rate_limited ·
provider_terminal · authorization_denied · budget_exceeded · budget_policy_unknown ·
source_inconsistent · deadline_exceeded · cancelled · interrupted

## Install (one SDK per language)

    npm install @ravakalabs/run          # TypeScript
    pip install ravaka-run               # Python  (import ravaka_run) — until PyPI publish: pip install ./packages/sdk-python
    go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0   # Go

Start the server (fixture mode, $0):  npx @ravakalabs/cli serve
CLI:  npx @ravakalabs/cli init | serve | demo | contracts | run

An SDK is per language. A framework (Next.js, Express, FastAPI, Flask, OpenAI tools,
LangChain) is a recipe that uses an SDK — see /docs/frameworks. Go has an SDK, no
framework recipe. MCP, the HTTP API and the CLI are other surfaces, not frameworks.

## SDK (@ravakalabs/run)

import { createClient, createContract, createRule, createPolicy, createRunner, createReceipt } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "${base}" });

const Invoice = createContract({
  id: "invoice.extract",
  version: 1,
  task: "Extract the invoice fields exactly.",
  outputSchema: { type: "object", required: ["invoice_id", "subtotal", "tax", "total", "currency"] },
  rules: [
    createRule.consistency("balanced_total", "output.total == output.subtotal + output.tax"),
    createRule.cel("source_total", "output.total == trusted.source.total"),
  ],
  policy: createPolicy({ attempts: 3, timeoutMs: 30000, budgetUsd: 0.10, mode: "strict" }),
});

const run = await ai.run(Invoice, { input: { text }, trusted: { source } });
if (run.status === "verified") console.log(run.result);
else console.error(ai.explain(run));

Primitives:
  createClient(opts)                     the client
  createContract({id, version, task, outputSchema, rules, policy})  validated locally
  createRule.cel / .consistency / .authorization / .protectedFacts   one rule each
  createPolicy({attempts, timeoutMs, budgetUsd, mode})               human units -> wire units
  createRunner(client, contract, defaults)                           bound run(input)
  createReceipt(run, trace)                                          one loggable object
  stepKey(runId, step)                                               stable idempotency key
  ai.explain(run)                                                    one sentence

## SDK in Python (@ravakalabs/run equivalent: ravaka_run)

from ravaka_run import create_client, create_contract, create_rule, create_policy, create_receipt, step_key

ai = create_client("${base}")
Invoice = create_contract(id="invoice.extract", version=1, task="Extract the invoice fields.",
    output_schema={"type": "object", "required": ["invoice_id", "subtotal", "tax", "total", "currency"]},
    rules=[create_rule.consistency("balanced_total", "output.total == output.subtotal + output.tax")],
    policy=create_policy(attempts=3, budget_usd=0.10, mode="strict"))
run = ai.run(Invoice, params={"input": {"text": text}, "trusted": {"source": src}})
print(run["result"] if run["status"] == "verified" else ai.explain(run))

## SDK in Go (packages/sdk-go)

client := ravaka.New("${base}", "")
run, err := client.Run(ctx, ravaka.Request{
    ContractID: "invoice.extract", ContractVersion: 1,
    Input:   map[string]any{"text": text},
    Trusted: map[string]any{"source": src},
}, ravaka.WithIdempotencyKey(ravaka.StepKey("job-1", 1)))
if run.Verified() { var out Invoice; run.DecodeResult(&out) }
else { fmt.Println(ravaka.Explain(run)) }

## The tasks (GET /api/v1/presets)

invoice.extract   numbers add up + match the invoice record
invoice.audit     printed numbers copied exactly; a self-contradicting document is escalated, never retried
content.rewrite   price, discount, date, link unchanged after a rewrite
customer.refund   refund <= remaining refundable; over-limit is blocked, never retried
agent.deploy      allowlisted tool + authorised environment; production needs approval
budget.execute    three attempts consume the cap; the fourth is refused before dispatch
ticket.triage     urgent tickets must be flagged for a human
expense.approve   amount within the policy limit, category reimbursable
access.grant      resource allowlisted; production needs a human approval
quote.check       unit price x quantity, tax, and the total matches the record
email.reply       order number, amount and date preserved; no invented numbers

## Ask, don't hand-write

A developer can describe the contract in one sentence and let the model draft it:

curl -s -X POST ${base}/api/v1/contracts/draft \
  -H 'Content-Type: application/json' \
  -d '{"description":"A refund must never exceed what the customer can still get back"}'

It returns {"valid":true,"hash":"...","contract":{...}} after the draft passes the same
parser a submitted contract goes through (rejected drafts are fed back once for repair).
Then POST /api/v1/contracts to register it, or run it immediately.

## Prompt for an agent

You are integrating Ravaka Run into an application. Steps:
1. GET ${base}/api/v1/contracts and ${base}/api/v1/presets to see existing contracts.
2. Pick a contract id+version, or POST /api/v1/contracts to create a new immutable one
   (id, version, task, outputSchema, rules[{id,kind,expr|params}], policy).
3. Always pass trusted facts from your own system — never from the model.
4. POST /api/v1/runs with an Idempotency-Key derived from the logical step
   (e.g. "run:{workflowId}:step:{n}" or "ticket:{id}:decide"). Reuse it on retry.
5. Poll GET /api/v1/runs/{id} until status is terminal. Treat only "verified" as a
   usable result. Branch on failure.code: authorization_denied / budget_exceeded are
   terminal — do not retry them; rule_failed / schema_invalid already retried inside.
6. For evidence, GET /api/v1/runs/{id}/attempts: per attempt you get served_model,
   reservation_microusd, cost_microusd, checks[] and decision.
7. Never invent a model price: prices live in config/models.json; strict mode refuses
   unknown prices by design.
`;
}

export async function GET(req: NextRequest) {
  const base = process.env.PUBLIC_BASE_URL ?? new URL(req.url).origin;
  return new Response(body(base), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
