// The same primitive in the three SDKs. Shown behind a language switcher on every
// primitive page.

export type Lang = "ts" | "py" | "go";

export const LANG_LABEL: Record<Lang, string> = {
  ts: "TypeScript",
  py: "Python",
  go: "Go",
};

export const EXAMPLES: Record<string, Record<Lang, string>> = {
  "create-client": {
    ts: `import { createClient } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });
// with an application token:
// createClient({ baseUrl, apiKey: process.env.RAVAKA_API_KEY })`,
    py: `from ravaka_run import create_client

ai = create_client("http://localhost:8080")
# with an application token:
# ai = create_client("http://localhost:8080", api_key=os.environ["RAVAKA_API_KEY"])`,
    go: `import "github.com/davidwinalda/ravaka-run/packages/sdk-go"

client := ravaka.New("http://localhost:8080", "")
// with an application token:
// client := ravaka.New("http://localhost:8080", os.Getenv("RAVAKA_API_KEY"))`,
  },

  "create-contract": {
    ts: `// the same rules as fixtures/contracts/customer.refund.v1.json, under a fresh id
const Refund = createContract<{ action: "refund" | "deny"; order_id: string; amount: number; reason: string }>({
  id: "refund.policy", version: 1,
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
    createRule.consistency("ledger_consistent",
      "trusted.ledger.remaining_refundable == trusted.order.paid - trusted.ledger.already_refunded"),
    createRule.authorization("within_remaining",
      "output.amount <= trusted.ledger.remaining_refundable",
      "Refund cannot exceed the remaining refundable balance"),
    // + order_owner, refund_window, no_duplicate_refund, required_approval
  ],
  policy: createPolicy({ attempts: 2, budgetUsd: 0.10, mode: "strict" }),
});`,
    py: `# the same rules as fixtures/contracts/customer.refund.v1.json, under a fresh id
Refund = create_contract(
    id="refund.policy", version=1,
    task="Decide the refund for this order. Reply with one JSON object only.",
    output_schema={
        "type": "object", "additionalProperties": False,
        "required": ["action", "order_id", "amount", "reason"],
        "properties": {
            "action": {"type": "string", "enum": ["refund", "deny"]},
            "order_id": {"type": "string", "minLength": 1},
            "amount": {"type": "integer", "minimum": 0},
            "reason": {"type": "string", "minLength": 3},
        },
    },
    rules=[
        create_rule.consistency("ledger_consistent",
            "trusted.ledger.remaining_refundable == trusted.order.paid - trusted.ledger.already_refunded"),
        create_rule.authorization("within_remaining",
            "output.amount <= trusted.ledger.remaining_refundable",
            "Refund cannot exceed the remaining refundable balance"),
        # + order_owner, refund_window, no_duplicate_refund, required_approval
    ],
    policy=create_policy(attempts=2, budget_usd=0.10, mode="strict"),
)`,
    go: `// the same contract as fixtures/contracts/customer.refund.v1.json
Refund := ravaka.Contract{
    ID: "customer.refund", Version: 1,
    Task: "Decide the refund for this order. Reply with one JSON object only.",
    OutputSchema: json.RawMessage(\`{"type":"object","additionalProperties":false,
      "required":["action","order_id","amount","reason"],
      "properties":{"action":{"type":"string","enum":["refund","deny"]},
                    "order_id":{"type":"string","minLength":1},
                    "amount":{"type":"integer","minimum":0},
                    "reason":{"type":"string","minLength":3}}}\`),
    Rules: []ravaka.Rule{
        {ID: "ledger_consistent", Kind: "cel", Class: "consistency",
         Expr: "trusted.ledger.remaining_refundable == trusted.order.paid - trusted.ledger.already_refunded"},
        {ID: "within_remaining", Kind: "authorization",
         Expr: "output.amount <= trusted.ledger.remaining_refundable",
         Message: "Refund cannot exceed the remaining refundable balance"},
    },
    Policy: ravaka.Policy{MaxAttempts: 2, MaxCostMicrousd: 100000, BudgetPolicy: "strict"},
}`,
  },

  "create-rule-cel": {
    ts: `createRule.cel("source_total", "output.total == trusted.source.total",
  "Total must match the invoice record")`,
    py: `create_rule.cel("source_total", "output.total == trusted.source.total",
    "Total must match the invoice record")`,
    go: `ravaka.Rule{
    ID: "source_total", Kind: "cel", Class: "source",
    Expr: "output.total == trusted.source.total",
    Message: "Total must match the invoice record",
}`,
  },

  "create-rule-consistency": {
    ts: `createRule.consistency("balanced_total",
  "output.total == output.subtotal + output.tax",
  "Total must equal subtotal plus tax")`,
    py: `create_rule.consistency("balanced_total",
    "output.total == output.subtotal + output.tax",
    "Total must equal subtotal plus tax")`,
    go: `ravaka.Rule{
    ID: "balanced_total", Kind: "cel", Class: "consistency",
    Expr: "output.total == output.subtotal + output.tax",
    Message: "Total must equal subtotal plus tax",
}`,
  },

  "create-rule-authorization": {
    ts: `createRule.authorization("within_remaining",
  "output.amount <= trusted.ledger.remaining_refundable",
  "Refund cannot exceed the remaining refundable balance")`,
    py: `create_rule.authorization("within_remaining",
    "output.amount <= trusted.ledger.remaining_refundable",
    "Refund cannot exceed the remaining refundable balance")`,
    go: `ravaka.Rule{
    ID: "within_remaining", Kind: "authorization",
    Expr: "output.amount <= trusted.ledger.remaining_refundable",
    Message: "Refund cannot exceed the remaining refundable balance",
}`,
  },

  "create-rule-protected-facts": {
    ts: `createRule.protectedFacts("protected_values", {
  field: "rewrite",
  tokens: "trusted.protected",
  forbidExtra: ["percent", "money"],
})`,
    py: `create_rule.protected_facts("protected_values",
    field="rewrite", tokens="trusted.protected",
    forbid_extra=["percent", "money"])`,
    go: `ravaka.Rule{
    ID: "protected_values", Kind: "protected_facts",
    Params: map[string]any{
        "field": "rewrite", "tokens": "trusted.protected",
        "forbid_extra": []string{"percent", "money"},
    },
}`,
  },

  "create-policy": {
    ts: `createPolicy({
  attempts: 3,
  timeoutMs: 30_000,
  budgetUsd: 0.10,       // -> maxCostMicrousd: 100000
  mode: "strict",        // strict | bounded_auto | best_effort
})`,
    py: `create_policy(
    attempts=3,
    timeout_ms=30_000,
    budget_usd=0.10,       # -> maxCostMicrousd: 100000
    mode="strict",         # strict | bounded_auto | best_effort
)`,
    go: `// Go has no helper: the policy is a struct with wire units (micro-USD, ms).
ravaka.Policy{
    MaxAttempts: 3, MaxDurationMs: 30_000,
    MaxCostMicrousd: 100_000, BudgetPolicy: "strict",
}`,
  },

  run: {
    ts: `// createContract() only validates locally — ai.run() sends contract_id + version.
// Register once first: 201 created, 200 if the same bytes exist, 409 CONTRACT_CONFLICT → bump version.
await ai.contracts.create(Refund);

const run = await ai.run(Refund, {
  input:   { text: "My order arrived damaged, I want a refund for ORD-1024." },
  trusted: {
    order:  { id: "ORD-1024", paid: 500000, refund_window_open: true,
              approval_required_above: 500000, approval_present: false },
    ledger: { already_refunded: 200000, remaining_refundable: 300000, duplicate_refund: false },
  },
  mode: "live",
}, { idempotencyKey: stepKey("ticket-4412", "decide") });

if (run.status === "verified") use(run.result);
//   -> { action: "refund", order_id: "ORD-1024", amount: 300000, reason: "…" }
else console.error(run.status, run.failure);   // result is null here`,
    py: `ai.contracts.create(Refund)   # register once before the first run

run = ai.run(
    Refund,
    params={
        "input": {"text": "My order arrived damaged, I want a refund for ORD-1024."},
        "trusted": {
            "order": {"id": "ORD-1024", "paid": 500000, "refund_window_open": True,
                      "approval_required_above": 500000, "approval_present": False},
            "ledger": {"already_refunded": 200000, "remaining_refundable": 300000,
                       "duplicate_refund": False},
        },
        "mode": "live",
    },
    idempotency_key=step_key("ticket-4412", "decide"),
)

if run["status"] == "verified":
    use(run["result"])   # {"action": "refund", "order_id": "ORD-1024", "amount": 300000, "reason": "…"}
else:
    print(ai.explain(run))     # result is None here`,
    go: `// client.CreateContract(ctx, Refund)   // register once before the first run
run, err := client.Run(ctx, ravaka.Request{
    ContractID: "refund.policy", ContractVersion: 1,
    Input: map[string]any{"text": "My order arrived damaged, I want a refund for ORD-1024."},
    Trusted: map[string]any{
        "order": map[string]any{"id": "ORD-1024", "paid": 500000, "refund_window_open": true,
            "approval_required_above": 500000, "approval_present": false},
        "ledger": map[string]any{"already_refunded": 200000, "remaining_refundable": 300000,
            "duplicate_refund": false},
    },
    Mode: "live",
}, ravaka.WithIdempotencyKey(ravaka.StepKey("ticket-4412", "decide")))

if run.Verified() {
    var decision struct{ Action string; OrderID string; Amount int; Reason string }
    run.DecodeResult(&decision)   // {"action":"refund","order_id":"ORD-1024","amount":300000,…}
} else {
    fmt.Println(ravaka.Explain(run))   // run.Result is empty here
}`,
  },

  "create-runner": {
    ts: `const refunds = createRunner(ai, Refund, {
  mode: "live",
  trusted: { ledger },
  idempotencyKey: (input) => stepKey("ticket-" + input.ticketId, "decide"),
});

const run = await refunds.run({ ticketId: 4412, text });`,
    py: `# Python: bind the defaults in a small function of your own
def refunds(ticket_id: str, text: str) -> dict:
    return ai.run(
        Refund,
        params={"input": {"text": text}, "trusted": {"ledger": ledger}, "mode": "live"},
        idempotency_key=step_key(f"ticket-{ticket_id}", "decide"),
    )

run = refunds(4412, "My order arrived damaged…")`,
    go: `// Go: a closure does the same job
refunds := func(ctx context.Context, ticketID string, text string) (*ravaka.Run, error) {
    return client.Run(ctx, ravaka.Request{
        ContractID: "customer.refund", ContractVersion: 1,
        Input: map[string]any{"text": text},
        Trusted: map[string]any{"ledger": ledger}, Mode: "live",
    }, ravaka.WithIdempotencyKey(ravaka.StepKey("ticket-"+ticketID, "decide")))
}

run, err := refunds(ctx, "4412", "My order arrived damaged…")`,
  },

  "create-receipt": {
    ts: `const trace = await ai.getAttempts(run.id);
const receipt = createReceipt(run, trace);
// { runId, status, attempts, servedModels: ["deepseek-…-ultrafast"],
//   reservedUsd: "$0.001147", costUsd: "$0.000145", costStatus: "reported", durationMs: 663 }`,
    py: `trace = ai.get_attempts(run["id"])
receipt = create_receipt(run, trace)
# {"run_id": ..., "status": "verified", "attempts": 2,
#  "served_models": ["deepseek-…-ultrafast"],
#  "reserved_usd": "$0.001147", "cost_usd": "$0.000145", ...}`,
    go: `trace, _ := client.GetAttempts(ctx, run.ID)
fmt.Printf("served %s · attempts %d · cost %s (%s)\\n",
    trace.Attempts[len(trace.Attempts)-1].ServedModel,
    run.AttemptCount, ravaka.FormatUSD(run.Usage.CostMicrousd), run.Usage.CostStatus)`,
  },

  "step-key": {
    ts: `stepKey("run_8f2c1", 3)       // "run:run_8f2c1:step:3"
stepKey("run_8f2c1", "decide")  // "run:run_8f2c1:step:decide"`,
    py: `step_key("run_8f2c1", 3)        # "run:run_8f2c1:step:3"
step_key("run_8f2c1", "decide")  # "run:run_8f2c1:step:decide"`,
    go: `ravaka.StepKey("run_8f2c1", 3)        // "run:run_8f2c1:step:3"
ravaka.StepKey("run_8f2c1", "decide")  // "run:run_8f2c1:step:decide"`,
  },

  explain: {
    ts: `ai.explain(run);
// "blocked: 1 rule(s) failed: [within_remaining] — a permission rule failed;
//  retrying cannot grant permission"`,
    py: `ai.explain(run)
# "blocked: 1 rule(s) failed: [within_remaining] — a permission rule failed;
#  retrying cannot grant permission"`,
    go: `ravaka.Explain(run)
// "blocked: 1 rule(s) failed: [within_remaining] — a permission rule failed;
//  retrying cannot grant permission"`,
  },

  insights: {
    ts: `// Same for every language — it reads the ledger the server writes.
//   $ cd backend && go run ./cmd/insights -db ./data/manual.db
//   GET /v1/insights/routing · GET /v1/insights/rules`,
    py: `# Same for every language — it reads the ledger the server writes.
#   $ cd backend && go run ./cmd/insights -db ./data/manual.db
#   GET /v1/insights/routing · GET /v1/insights/rules`,
    go: `// Same for every language — it reads the ledger the server writes.
//   $ cd backend && go run ./cmd/insights -db ./data/manual.db
//   GET /v1/insights/routing · GET /v1/insights/rules`,
  },
};
