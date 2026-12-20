// The docs content, in one place. Pages and the markdown export read from here.

export type Primitive = {
  slug: string;
  name: string;
  group: string;
  oneLiner: string;
  what: string;
  code: string;
  useIt: { title: string; body: string }[];
  options?: { name: string; type: string; note: string }[];
  signature?: string;
};

export const GROUPS = [
  "Client",
  "Contract",
  "Rules",
  "Policy",
  "Running",
  "Evidence",
  "Operate",
] as const;

export const PRIMITIVES: Primitive[] = [
  {
    slug: "create-client",
    name: "createClient",
    group: "Client",
    oneLiner: "The client. One base URL, optional API key, and the polling defaults.",
    what:
      "Every other primitive needs a client. It speaks the HTTP API (POST /v1/runs, GET /v1/runs/{id}, /attempts, /contracts) and nothing else — no hidden calls, no telemetry.",
    signature: "createClient({ baseUrl, apiKey?, pollIntervalMs?, timeoutMs? })",
    code: `import { createClient } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });
// with an application token:
// createClient({ baseUrl, apiKey: process.env.RAVAKA_API_KEY })`,
    useIt: [
      { title: "Point it at the server", body: "baseUrl is the only required option. apiKey is sent as Authorization: Bearer." },
      { title: "Polling is fast-start", body: "runs are polled from 50 ms and back off to 150 ms, so a 500 ms run is noticed in ~40 ms." },
    ],
    options: [
      { name: "baseUrl", type: "string", note: "required, e.g. http://localhost:8080" },
      { name: "apiKey", type: "string?", note: "application token (RAVAKA_API_KEY)" },
      { name: "pollIntervalMs", type: "number?", note: "max poll interval, default 150" },
      { name: "timeoutMs", type: "number?", note: "client-side wait, default 60 000" },
    ],
  },
  {
    slug: "create-contract",
    name: "createContract",
    group: "Contract",
    oneLiner: "Define a contract in code. Validated locally before it reaches the server.",
    what:
      "A contract is what you enforce on every run: the shape of the answer, the rules it must satisfy, and the limits it runs under. createContract checks the obvious mistakes immediately and reports every problem at once, so a typo fails at definition time instead of at 2am.",
    signature: "createContract<T>({ id, version, task, outputSchema, rules, policy })",
    code: `const Refund = createContract<{ action: string; amount: number }>({
  id: "customer.refund", version: 1,
  task: "Decide the refund for this order. Reply with one JSON object only.",
  outputSchema: {
    type: "object", additionalProperties: false,
    required: ["action", "order_id", "amount", "reason"],
  },
  rules: [
    createRule.authorization("within_remaining", "output.amount <= trusted.ledger.remaining_refundable",
      "Refund cannot exceed the remaining refundable balance"),
  ],
  policy: createPolicy({ attempts: 2, budgetUsd: 0.01, mode: "strict" }),
});`,
    useIt: [
      { title: "Name the operation", body: "id + version are immutable. A changed definition is a new version — the server returns 409 if you reuse a version with a different body." },
      { title: "Describe the shape", body: "outputSchema is JSON Schema. additionalProperties: false keeps the model honest about fields." },
      { title: "Add rules", body: "Start with the one thing that must never be wrong. See Rules below." },
      { title: "Bound it", body: "createPolicy sets attempts, timeout, budget and the model cascade." },
    ],
  },
  {
    slug: "create-rule-cel",
    name: "createRule.cel",
    group: "Rules",
    oneLiner: "A deterministic expression over output, input and trusted.",
    what:
      "A source rule: the answer must match the record you gave. On failure the engine retries once with the failed rule and the model's own previous answer — never the expected value.",
    signature: "createRule.cel(id, expr, message?)",
    code: `createRule.cel("source_total", "output.total == trusted.source.total",
  "Total must match the invoice record")`,
    useIt: [
      { title: "Write it over output / input / trusted", body: "CEL expressions; compiled once at contract load; bounded evaluation cost." },
      { title: "On failure", body: "retried with feedback (class: source)." },
    ],
  },
  {
    slug: "create-rule-consistency",
    name: "createRule.consistency",
    group: "Rules",
    oneLiner: "A document invariant — the numbers inside the answer must agree with each other.",
    what:
      "Same expression language as cel, different meaning: if a consistency rule fails while every source rule passes, the extraction was faithful and the document (or your record) is broken. Retrying cannot fix that, so the run is escalated instead.",
    signature: "createRule.consistency(id, expr, message?)",
    code: `createRule.consistency("balanced_total",
  "output.total == output.subtotal + output.tax",
  "Total must equal subtotal plus tax")`,
    useIt: [
      { title: "Use it for arithmetic", body: "total == subtotal + tax, remaining == paid - refunded, and similar invariants." },
      { title: "On failure", body: "escalated as source_inconsistent when no source rule failed; otherwise retried." },
    ],
  },
  {
    slug: "create-rule-authorization",
    name: "createRule.authorization",
    group: "Rules",
    oneLiner: "A permission rule. Failure blocks the run and is never retried.",
    what:
      "Money, deployments, access. A model cannot talk its way past an authorization rule and a retry cannot grant permission, so this is the one class that stops immediately.",
    signature: "createRule.authorization(id, expr, message?)",
    code: `createRule.authorization("within_remaining",
  "output.amount <= trusted.ledger.remaining_refundable",
  "Refund cannot exceed the remaining refundable balance")`,
    useIt: [
      { title: "Put permissions here, not in the prompt", body: "the rule is evaluated by the engine against your facts." },
      { title: "On failure", body: "status blocked, failure code authorization_denied, 1 attempt." },
    ],
  },
  {
    slug: "create-rule-protected-facts",
    name: "createRule.protectedFacts",
    group: "Rules",
    oneLiner: "Named values that must survive a rewrite: price, discount, date, link.",
    what:
      "For text generation where meaning matters: the model may rephrase anything except the facts you protect. Normalises formatting (Rp9.999.000 / Rp 9.999.000) and can reject invented extra percentages or amounts.",
    signature: "createRule.protectedFacts(id, { field, tokens, forbidExtra })",
    code: `createRule.protectedFacts("protected_values", {
  field: "rewrite",
  tokens: "trusted.protected",
  forbidExtra: ["percent", "money"],
})`,
    useIt: [
      { title: "Declare the tokens in trusted", body: '{ type: "percent", value: 25 }, { type: "money", value: 9999000 }, { type: "date", value: "2026-12-31" }, { type: "entity" }, { type: "url" }.' },
      { title: "On failure", body: "retried with feedback (class: source)." },
    ],
  },
  {
    slug: "create-policy",
    name: "createPolicy",
    group: "Policy",
    oneLiner: "Limits in human units — USD and milliseconds, converted to wire units.",
    what:
      "The policy is the contract's budget and patience: how many attempts, how long, how much money, which model, and what to do when the price is unknown.",
    signature: "createPolicy({ attempts, timeoutMs, budgetUsd, maxOutputTokens, mode, fallbackModel, retryOn })",
    code: `createPolicy({
  attempts: 3,
  timeoutMs: 30_000,
  budgetUsd: 0.10,       // -> maxCostMicrousd: 100000
  mode: "strict",        // strict | bounded_auto | best_effort
})`,
    useIt: [
      { title: "strict needs a pinned model", body: "the price must be known before dispatch; unknown price → refused (budget_policy_unknown)." },
      { title: "The worst case is reserved first", body: "a finished attempt releases the difference between reservation and reconciled cost." },
    ],
    options: [
      { name: "attempts", type: "1–5", note: "maxAttempts" },
      { name: "timeoutMs", type: "number", note: "wall clock for the run" },
      { name: "budgetUsd", type: "number", note: "hard cap per run" },
      { name: "mode", type: '"strict" | "bounded_auto" | "best_effort"', note: "how pricing is resolved" },
      { name: "models", type: "string[]", note: "cascade: attempt n uses models[n-1]" },
    ],
  },
  {
    slug: "run",
    name: "ai.run",
    group: "Running",
    oneLiner: "Submit a contract and wait for a terminal state.",
    what:
      "run() posts the run, then polls until verified / failed / blocked / cancelled. Only status === 'verified' carries a result — the union type makes you check.",
    signature: "ai.run(contract, { input, trusted, mode, model }, { idempotencyKey })",
    code: `const run = await ai.run(Refund, {
  input:   { text: "My order arrived damaged…" },
  trusted: { order, ledger },
  mode:    "live",
}, { idempotencyKey: stepKey("ticket-4412", "decide") });

if (run.status === "verified") use(run.result);
else console.error(run.status, run.failure);   // result is null here`,
    useIt: [
      { title: "trusted comes from your system", body: "never from the model. Without it, rules that read trusted fail closed." },
      { title: "One key per logical step", body: "the same key + same body returns the same run; a different body is 409 IDEMPOTENCY_CONFLICT." },
    ],
  },
  {
    slug: "create-runner",
    name: "createRunner",
    group: "Running",
    oneLiner: "Bind a client + contract + defaults once, then call run(input).",
    what:
      "The ergonomic form: defaults (mode, model, trusted, idempotency key builder) live in the runner instead of at every call site.",
    signature: "createRunner(client, contract, defaults)",
    code: `const refunds = createRunner(ai, Refund, {
  mode: "live",
  trusted: { ledger },
  idempotencyKey: (input) => stepKey("ticket-" + input.ticketId, "decide"),
});

const run = await refunds.run({ ticketId: 4412, text });`,
    useIt: [{ title: "One per operation", body: "a runner is a contract plus how you call it." }],
  },
  {
    slug: "create-receipt",
    name: "createReceipt",
    group: "Evidence",
    oneLiner: "One object to log: served models, reserved vs cost, failed rules.",
    what:
      "The receipt is what you put in a log line or a UI: which model actually served each attempt, what was reserved before dispatch, what it cost after, and which rules failed.",
    signature: "createReceipt(run, trace?)",
    code: `const trace = await ai.getAttempts(run.id);
const receipt = createReceipt(run, trace);
// { runId, status, attempts, servedModels: ["deepseek-…-ultrafast"],
//   reservedUsd: "$0.001147", costUsd: "$0.000145", costStatus: "reported", durationMs: 663 }`,
    useIt: [
      { title: "Unknown is null, never 0", body: "cost_status is reported | estimated | unknown." },
      { title: "Per attempt", body: "trace.attempts carries served_model, reservation, cost, checks and decision." },
    ],
  },
  {
    slug: "step-key",
    name: "stepKey",
    group: "Running",
    oneLiner: "A stable idempotency key for one logical step of a workflow.",
    what:
      "run:8f2:step:3 — derived from the workflow id and the step, so a retried loop replays completed steps instead of re-billing them.",
    signature: "stepKey(runId, step)",
    code: `stepKey("run_8f2c1", 3)      // "run:run_8f2c1:step:3"
stepKey("run_8f2c1", "decide") // "run:run_8f2c1:step:decide"`,
    useIt: [
      { title: "Compute it before the first attempt", body: "a key generated inside the retry loop gives no protection." },
      { title: "Reuse on retry, new key for a new step", body: "that is the whole rule." },
    ],
  },
  {
    slug: "explain",
    name: "ai.explain",
    group: "Evidence",
    oneLiner: "One sentence explaining what happened, for logs or a UI.",
    what:
      "verified on the first attempt · verified after 2 attempts (the earlier answer was rejected and corrected) · blocked: … a permission rule failed; retrying cannot grant permission.",
    signature: "ai.explain(run)",
    code: `ai.explain(run);
// "blocked: 1 rule(s) failed: [within_remaining] [within_remaining] — a permission rule failed; retrying cannot grant permission"`,
    useIt: [{ title: "Same words everywhere", body: "the UI, the CLI and the log line use the same sentence." }],
  },
  {
    slug: "insights",
    name: "insights",
    group: "Operate",
    oneLiner: "Learn the cascade and the rules from the ledger you already write.",
    what:
      "Two commands over the same database: per (contract, model) pass@1 and cost per success → a suggested policy.models cascade; per rule checks / passed / failed with flags for never-failed and never-passed.",
    signature: "go run ./cmd/insights -db ./data/manual.db   ·   GET /v1/insights/routing · /v1/insights/rules",
    code: `$ go run ./cmd/insights -db ./data/manual.db
ROUTING — learned from the ledger
invoice.cascade  minimax-m4         pass@1 100%  cost/success $0.000439
invoice.cascade  deepseek-…-ultrafast pass@1 67% cost/success $0.000325
SUGGESTED CASCADES
  invoice.cascade  deepseek-…-ultrafast → minimax-m4
RULES
  invoice.extract  source_total  45% failed
  invoice.extract  invoice_id_present 0% — never failed`,
    useIt: [
      { title: "Cheapest capable first", body: "models with pass@1 ≥ 50% ordered by cost per success; the rest as escalation." },
      { title: "Dead weight detection", body: "a rule that never failed is either always satisfied or unnecessary." },
    ],
  },
];

// Two different things, and the docs say so:
//   SDK       — one per LANGUAGE (install one)
//   Framework — a recipe for one FRAMEWORK, written with that language's SDK
export const SDKS = [
  {
    lang: "TypeScript",
    pkg: "@ravakalabs/run",
    install: "npm install @ravakalabs/run",
    published: "npm install @ravakalabs/run",
    importLine: 'import { createClient, createContract, createRule, createPolicy } from "@ravakalabs/run";',
    client: 'const ai = createClient({ baseUrl: "http://localhost:8080" });',
  },
  {
    lang: "Python",
    pkg: "ravaka_run",
    install: "pip install ravaka-run",
    published: "pip install ravaka-run",
    importLine: "from ravaka_run import create_client, create_contract, create_rule, create_policy",
    client: 'ai = create_client("http://localhost:8080")',
  },
  {
    lang: "Go",
    pkg: "github.com/davidwinalda/ravaka-run/packages/sdk-go",
    install: "go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0",
    published: "go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0",
    importLine: 'import "github.com/davidwinalda/ravaka-run/packages/sdk-go"',
    client: 'client := ravaka.New("http://localhost:8080", "")',
  },
];

export const FRAMEWORKS = [
  { name: "Next.js", sdk: "TypeScript", file: "examples/frameworks/nextjs-route.ts", note: "App Router route handler; the browser only receives verified results." },
  { name: "Express", sdk: "TypeScript", file: "examples/frameworks/express.mjs", note: "One POST /refunds handler, 409/402/422 on failure." },
  { name: "FastAPI", sdk: "Python", file: "examples/frameworks/fastapi_app.py", note: "uvicorn fastapi_app:app --port 3040" },
  { name: "Flask", sdk: "Python", file: "examples/frameworks/flask_app.py", note: "python3 flask_app.py → :3041" },
  { name: "OpenAI tools", sdk: "Python", file: "examples/frameworks/openai_tools.py", note: "Expose a contract as a tool an agent can call." },
  { name: "LangChain", sdk: "Python", file: "examples/frameworks/langchain_tool.py", note: "StructuredTool.from_function(refund_decision)" },
];

// Not frameworks — other ways an agent or a caller reaches Ravaka Run.
export const AGENT_SURFACES = [
  { name: "MCP server", file: "packages/mcp/server.mjs", note: "claude mcp add ravaka -- node packages/mcp/server.mjs" },
  { name: "HTTP API", file: "backend/internal/api", note: "any language: POST /v1/runs, poll GET /v1/runs/{id}" },
  { name: "CLI", file: "packages/cli/bin/ravaka.mjs", note: "ravaka init · serve · demo · run" },
];

export const GUIDES = [
  {
    slug: "retry-feedback",
    title: "What a retry actually is",
    oneLiner: "The model is told which rule it broke and what it wrote — never the expected answer.",
    body: `When a check fails, the engine retries with **new information**: the failed rule id, its message, and the model's own previous answer. Never the expected value.

    TASK: …
    INPUT: { "question": "Show total revenue for December 2026" }

    PREVIOUS ATTEMPT WAS REJECTED. Fix exactly these problems and return the full JSON object again:
    - 1 rule(s) failed: [has_limit]
    - has_limit: Every query must end with a LIMIT (you returned sql=SELECT SUM(amount) AS total_revenue FROM transactions WHERE month = '2026-12')
    You returned:
    {"sql":"SELECT SUM(amount) AS total_revenue FROM transactions WHERE month = '2026-12',"explanation":"…"}

A live run, two attempts:

    att 1  rejected  failed=['has_limit']   SELECT id, customer, … FROM transactions;
    att 2  passed    failed=[]              SELECT id, customer, … FROM transactions LIMIT 100;

Which failures retry at all:

| Failure | Retried? | Why |
|---|---|---|
| schema_invalid · rule_failed (source) · provider_transient | yes | the model can fix it with the right information |
| authorization_denied | **no** | a retry cannot grant permission |
| budget_exceeded · budget_policy_unknown | **no** | the next call is refused before dispatch |
| source_inconsistent | **no** | the facts contradict each other |
| no-progress (same answer twice) | **no** | another retry carries no new information |`,
  },
  {
    slug: "budget",
    title: "Budget, reserved before dispatch",
    oneLiner: "The worst case is reserved first; a finished attempt releases what it did not use.",
    body: `reservation = ceil(T_in_max × P_in / 1e6) + ceil(T_out_max × P_out / 1e6)

    attempt 1  reserved $0.000233  cost $0.000045 reported
    attempt 2  reserved $0.000295  cost $0.000062 reported
    next attempt would be $0.000295, remaining $0.000000 → blocked
    failure: budget_exceeded — reserved 107 + new 295 > cap 400 (micro-USD)

Unknown price fails closed in strict mode. DEMO_GLOBAL_BUDGET_MICROUSD caps a whole day.`,
  },
  {
    slug: "preflight",
    title: "Pre-flight: decide before calling the model",
    oneLiner: "Rules that read only trusted run before any dispatch — a failure costs $0.",
    body: `Before the first model call the engine evaluates every rule that does not reference \`output\`.

    frozen account    → blocked · attempts 0 · authorization_denied [account_not_frozen] · cost: none
    ledger ≠ paid−…   → failed  · attempts 0 · source_inconsistent [ledger_consistent] · cost: none

Same outcome as after a call, without the call.`,
  },
  {
    slug: "cascade",
    title: "Model cascade",
    oneLiner: "policy.models: cheap first, escalate on failure — and learn the order from the ledger.",
    body: `    "policy": { "models": ["cheap-model", "strong-model"] }

Attempt 1 uses models[0], attempt 2 models[1], the last entry repeats, bounded by maxAttempts.

\`go run ./cmd/insights\` reads the ledger and suggests the order: capable models (pass@1 ≥ 50%)
by lowest cost per success first, the rest as escalation.

    invoice.cascade  deepseek-…-ultrafast  pass@1 67%  $0.000325/success
    invoice.cascade  minimax-m4            pass@1 100% $0.000439/success
    → suggested: deepseek-…-ultrafast → minimax-m4`,
  },
  {
    slug: "limits",
    title: "Limits",
    oneLiner: "What the contract does not establish.",
    body: `- Contract acceptance is not truth: it verifies defined checks against trusted facts.
- Trusted facts come from your system — if the app sends a wrong number, the contract verifies it
  (we added ledger_consistent to catch exactly that).
- Recovery is directional, not proven (4/7 then 1/8 across runs).
- SQLite, single instance; no Postgres yet.
- Not for chatbots / summarisers — no side effect, a retry is harmless.`,
  },
];

export const NAV: { group: string; items: { label: string; href: string }[] }[] = [
  {
    group: "Overview",
    items: [
      { label: "Get Started", href: "/docs" },
      { label: "Quick Start", href: "/docs#quick-start" },
      { label: "Frameworks", href: "/docs/frameworks" },
      { label: "Agents", href: "/docs/agents" },
    ],
  },
  {
    group: "Primitives",
    items: [
      { label: "All primitives", href: "/docs/primitives" },
      ...PRIMITIVES.map((p) => ({ label: p.name, href: `/docs/primitives/${p.slug}` })),
    ],
  },
  {
    group: "Guides",
    items: GUIDES.map((g) => ({ label: g.title, href: `/docs/guides/${g.slug}` })),
  },
  {
    group: "Reference",
    items: [
      { label: "HTTP API", href: "/docs/api" },
      { label: "llms.txt", href: "/llms.txt" },
      { label: "Benchmark", href: "/benchmarks" },
    ],
  },
];

export const QUICKSTART_PROMPT = (framework: string, sdk: string) => {
  const where = framework ? `this ${framework} project` : `this ${sdk} project`;
  const install =
    sdk === "TypeScript" ? "npm install @ravakalabs/run"
    : sdk === "Python" ? "pip install ravaka-run"
    : "go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0";
  const build =
    sdk === "TypeScript" ? "createContract + createRule + createPolicy"
    : sdk === "Python" ? "create_contract + create_rule + create_policy"
    : "an ravaka.Contract (Rules, Policy)";
  const call =
    sdk === "TypeScript" ? "ai.run(contract, { input, trusted })"
    : sdk === "Python" ? "ai.run(contract, params={...})"
    : "client.Run(ctx, ravaka.Request{...})";
  return `Set up Ravaka Run in ${where} (${sdk} SDK).

1. Install the ${sdk} SDK — one SDK per language:
     ${install}
2. Start the server (fixture mode, no key needed, $0):
     npx @ravakalabs/cli serve          # downloads the server binary and starts it
     or: docker compose up --build -d
     or: cd backend && go run ./cmd/server
3. Read GET /llms.txt on the running server. It is the whole API.
4. Add a contract with ${build},
   register it with POST /v1/contracts, then call:
     ${call}
5. Treat only status === "verified" as a result.
   Branch on failure.code: authorization_denied and budget_exceeded
   are terminal — do not retry them.
6. Read skills/ravaka-contracts/SKILL.md for the rule kinds.`;
};

export const AGENT_PROMPT = `You are integrating Ravaka Run into an application.

1. Read {base}/llms.txt — the whole API in one file.
2. GET {base}/api/v1/contracts lists the existing contracts.
3. Pick a contract id + version, or POST /api/v1/contracts to create
   a new immutable one.
4. Always pass \`trusted\` facts from your own system, never from the model.
5. POST /api/v1/runs with an Idempotency-Key derived from the logical
   step (e.g. "run:{workflowId}:step:{n}"). Reuse it on retry.
6. Poll GET /api/v1/runs/{id} until terminal. Only \`verified\` carries
   a result.
   Branch on failure.code: authorization_denied and budget_exceeded are
   terminal — do not retry them.
7. GET /api/v1/runs/{id}/attempts gives the evidence: served_model,
   reservation, cost, checks, decision.`;
