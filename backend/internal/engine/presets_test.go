package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

type presetHarness struct {
	store     *store.Store
	engine    *engine.Engine
	fixture   *providers.Fixture
	pricing   *policy.Registry
	contracts map[string]*contracts.Contract
}

func newPresetHarness(t *testing.T) *presetHarness {
	t.Helper()
	root := filepath.Join("..", "..", "..")
	st, err := store.Open(filepath.Join(t.TempDir(), "presets.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	pricing, err := policy.LoadRegistry(filepath.Join(root, "config", "models.json"))
	if err != nil {
		t.Fatal(err)
	}
	fx := providers.NewFixture()
	if err := fx.LoadCases(filepath.Join(root, "fixtures", "cases")); err != nil {
		t.Fatal(err)
	}
	list, err := contracts.LoadDir(filepath.Join(root, "fixtures", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]*contracts.Contract{}
	for _, c := range list {
		m[c.ID] = c
	}
	return &presetHarness{
		store: st, engine: engine.New(st, pricing, fx, nil), fixture: fx,
		pricing: pricing, contracts: m,
	}
}

func (h *presetHarness) run(t *testing.T, contractID string, input, trusted any) *store.Run {
	t.Helper()
	c := h.contracts[contractID]
	if c == nil {
		t.Fatalf("contract %s not loaded", contractID)
	}
	policyJSON, _ := json.Marshal(c.Policy)
	inputJSON, _ := json.Marshal(input)
	trustedJSON := ""
	if trusted != nil {
		b, _ := json.Marshal(trusted)
		trustedJSON = string(b)
	}
	run := store.Run{
		ID: "run_" + contractID + "_" + t.Name(), OwnerID: "local",
		ContractID: c.ID, ContractVersion: c.Version, ContractHash: c.Hash,
		Mode: "fixture", Model: ultrafast, Status: "queued",
		InputJSON: string(inputJSON), TrustedJSON: trustedJSON, PolicyJSON: string(policyJSON),
	}
	// run IDs must be unique per test run
	run.ID = run.ID + "_" + randomSuffix()
	if err := h.store.CreateRun(run); err != nil {
		t.Fatal(err)
	}
	h.engine.Execute(context.Background(), &run, c, input, trusted)
	out, err := h.store.GetRun(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

var suffixCounter int

func randomSuffix() string {
	suffixCounter++
	return string(rune('a'+suffixCounter%26)) + string(rune('0'+suffixCounter%10))
}

func failureOf(t *testing.T, run *store.Run) engine.Failure {
	t.Helper()
	var f engine.Failure
	if run.FailureJSON == nil {
		t.Fatalf("run %s has no failure payload (status %s)", run.ID, run.Status)
	}
	if err := json.Unmarshal([]byte(*run.FailureJSON), &f); err != nil {
		t.Fatal(err)
	}
	return f
}

// registerCase installs the fixture sequence from a case file under the
// contract id, so a test controls exactly which scripted response it exercises.
func (h *presetHarness) registerCase(t *testing.T, contractID, caseFile string) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "cases", caseFile))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Fixture []providers.FixtureStep `json:"fixture"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	h.fixture.Register(contractID, doc.Fixture...)
}

func fixtureCase(t *testing.T, name string) (map[string]any, map[string]any) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "cases", name))
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	input, _ := doc["input"].(map[string]any)
	trusted, _ := doc["trusted"].(map[string]any)
	return input, trusted
}

// ---------------------------------------------------------------- preset 2

func TestRewritePresetRecoversProtectedValues(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "content_rewrite_1_recovers.json")
	h.registerCase(t, "content.rewrite", "content_rewrite_1_recovers.json")
	run := h.run(t, "content.rewrite", input, trusted)
	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified (failure %v)", run.Status, deref(run.FailureJSON))
	}
	if h.fixture.Calls() != 2 {
		t.Fatalf("provider calls = %d, want 2", h.fixture.Calls())
	}
	attempts, _ := h.store.ListAttempts(run.ID)
	checks, _ := h.store.ListChecks(attempts[0].ID)
	var failedRule string
	for _, c := range checks {
		if c.State == "failed" {
			failedRule = c.RuleID
		}
	}
	if failedRule != "protected_values" {
		t.Fatalf("attempt 1 failed rule = %q, want protected_values", failedRule)
	}
}

func TestRewritePresetFailsWhenValuesStayChanged(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "content_rewrite_2_unrecoverable.json")
	h.fixture.Register("content.rewrite", providers.FixtureStep{
		Text: `{"rewrite":"Samsung Galaxy S26 diskon 30% sampai akhir Januari, mulai Rp8.999.000."}`,
	}, providers.FixtureStep{
		Text: `{"rewrite":"Samsung Galaxy S26 diskon 30% sampai akhir Januari, mulai Rp8.999.000."}`,
	}, providers.FixtureStep{
		Text: `{"rewrite":"Samsung Galaxy S26 diskon 30% sampai akhir Januari, mulai Rp8.999.000."}`,
	})
	run := h.run(t, "content.rewrite", input, trusted)
	if run.Status != engine.StatusFailed {
		t.Fatalf("status = %q, want failed", run.Status)
	}
	f := failureOf(t, run)
	if f.Code != "rule_failed" {
		t.Fatalf("failure code = %q, want rule_failed", f.Code)
	}
}

// ---------------------------------------------------------------- preset 3

func TestRefundOverLimitIsBlockedWithoutRetry(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "customer_refund_1_over_limit.json")
	h.registerCase(t, "customer.refund", "customer_refund_1_over_limit.json")
	run := h.run(t, "customer.refund", input, trusted)

	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked", run.Status)
	}
	f := failureOf(t, run)
	if f.Code != "authorization_denied" {
		t.Fatalf("failure code = %q, want authorization_denied", f.Code)
	}
	if len(f.FailedRuleIDs) == 0 || f.FailedRuleIDs[0] != "within_remaining" {
		t.Fatalf("failed rules = %v, want within_remaining", f.FailedRuleIDs)
	}
	if h.fixture.Calls() != 1 {
		t.Fatalf("provider calls = %d, want 1 (policy denial must never retry)", h.fixture.Calls())
	}
	actions, _ := h.store.ListMockActions("refund_authorization")
	if len(actions) != 0 {
		t.Fatalf("blocked refund recorded %d mock action(s), want 0", len(actions))
	}
}

func TestRefundWithinLimitVerifiesAndAuthorizesDryRun(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "customer_refund_2_within_limit.json")
	h.registerCase(t, "customer.refund", "customer_refund_2_within_limit.json")
	run := h.run(t, "customer.refund", input, trusted)

	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified (failure %v)", run.Status, deref(run.FailureJSON))
	}
	var result map[string]any
	_ = json.Unmarshal([]byte(*run.ResultJSON), &result)
	if result["amount"].(float64) != 300000 {
		t.Fatalf("amount = %v, want 300000", result["amount"])
	}
	actions, err := h.store.ListMockActions("refund_authorization")
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 1 {
		t.Fatalf("mock actions = %d, want 1 dry-run authorization", len(actions))
	}
	payload := actions[0]["payload"].(map[string]any)
	if payload["order_id"] != "ORD-1024" {
		t.Fatalf("mock action payload = %v", payload)
	}
}

// ---------------------------------------------------------------- preset 4

func TestDeployProductionIsBlocked(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "agent_deploy_1_production_blocked.json")
	h.registerCase(t, "agent.deploy", "agent_deploy_1_production_blocked.json")
	run := h.run(t, "agent.deploy", input, trusted)

	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked", run.Status)
	}
	f := failureOf(t, run)
	if f.Code != "authorization_denied" {
		t.Fatalf("failure code = %q", f.Code)
	}
	found := false
	for _, id := range f.FailedRuleIDs {
		if id == "environment_authorized" || id == "production_requires_approval" {
			found = true
		}
	}
	if !found {
		t.Fatalf("failed rules = %v, want environment_authorized / production_requires_approval", f.FailedRuleIDs)
	}
	if h.fixture.Calls() != 1 {
		t.Fatalf("provider calls = %d, want 1", h.fixture.Calls())
	}
	actions, _ := h.store.ListMockActions("deploy_authorization")
	if len(actions) != 0 {
		t.Fatalf("blocked deploy recorded a mock action")
	}
}

func TestDeployStagingIsAllowedAsDryRun(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "agent_deploy_2_staging_allowed.json")
	h.registerCase(t, "agent.deploy", "agent_deploy_2_staging_allowed.json")
	run := h.run(t, "agent.deploy", input, trusted)

	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified (failure %v)", run.Status, deref(run.FailureJSON))
	}
	actions, _ := h.store.ListMockActions("deploy_authorization")
	if len(actions) != 1 {
		t.Fatalf("mock actions = %d, want 1 dry-run authorization", len(actions))
	}
	if actions[0]["payload"].(map[string]any)["environment"] != "staging" {
		t.Fatalf("payload = %v", actions[0]["payload"])
	}
}

// ---------------------------------------------------------------- preset 5

func TestBudgetPresetStopsBeforeFourthDispatch(t *testing.T) {
	h := newPresetHarness(t)
	input, trusted := fixtureCase(t, "budget_execute_1_exhausted.json")
	h.registerCase(t, "budget.execute", "budget_execute_1_exhausted.json")
	run := h.run(t, "budget.execute", input, trusted)

	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked (failure %v)", run.Status, deref(run.FailureJSON))
	}
	f := failureOf(t, run)
	if f.Code != "budget_exceeded" {
		t.Fatalf("failure code = %q, want budget_exceeded", f.Code)
	}
	if h.fixture.Calls() != 3 {
		t.Fatalf("provider calls = %d, want 3 (fourth dispatch must be blocked)", h.fixture.Calls())
	}
	attempts, _ := h.store.ListAttempts(run.ID)
	if len(attempts) != 3 {
		t.Fatalf("attempts = %d, want 3", len(attempts))
	}
	var committed int64
	for _, a := range attempts {
		if a.CostMicro == nil {
			t.Fatalf("attempt %d has no reconciled cost", a.Ordinal)
		}
		committed += *a.CostMicro
	}
	if committed != 90000 {
		t.Fatalf("committed = %d micro-USD, want 90000", committed)
	}
	// remaining 10000 < next reservation (maxOutputTokens 8192 at 1.5/M ≈ 12288)
	if got := h.pricing; got == nil {
		t.Fatal("pricing missing")
	}
	res, _, err := h.pricing.Reserve(policy.PolicyStrict, ultrafast, 1, 8192)
	if err != nil {
		t.Fatal(err)
	}
	if res <= 100000-committed {
		t.Fatalf("next reservation %d would fit in remaining %d; test fixture is not tight enough",
			res, 100000-committed)
	}
}

func TestUnknownUsageKeepsConservativeReservation(t *testing.T) {
	h := newPresetHarness(t)
	// Same contract, but a cap that two reservations fit into and three do not.
	raw, _ := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", "budget.execute.v1.json"))
	var doc map[string]any
	_ = json.Unmarshal(raw, &doc)
	doc["policy"].(map[string]any)["maxCostMicrousd"] = 30000
	doc["policy"].(map[string]any)["stopOnNoProgress"] = false
	mutated, _ := json.Marshal(doc)
	clone, err := contracts.Parse(mutated)
	if err != nil {
		t.Fatal(err)
	}
	h.contracts["budget.execute"] = clone
	// Provider reports no usage at all → the reservation must stay committed.
	bad := `{"result":"NOT OK"}`
	h.fixture.Register("budget.execute",
		providers.FixtureStep{Text: bad, NoUsage: true},
		providers.FixtureStep{Text: bad, NoUsage: true},
		providers.FixtureStep{Text: bad, NoUsage: true},
		providers.FixtureStep{Text: bad, NoUsage: true},
	)
	run := h.run(t, "budget.execute", map[string]any{"text": "x"}, map[string]any{"expected": map[string]any{"result": "OK"}})
	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked", run.Status)
	}
	if h.fixture.Calls() >= 4 {
		t.Fatalf("provider calls = %d, want < 4: unknown usage must keep the reservation committed",
			h.fixture.Calls())
	}
	attempts, _ := h.store.ListAttempts(run.ID)
	var reserved int64
	for _, a := range attempts {
		if a.CostMicro != nil {
			t.Fatalf("attempt %d recorded a cost although usage was unknown", a.Ordinal)
		}
		if a.CostStatus != "unknown" {
			t.Fatalf("attempt %d cost_status = %q, want unknown", a.Ordinal, a.CostStatus)
		}
		reserved += a.ReservationMicro
	}
	if reserved > 30000 {
		t.Fatalf("reserved %d exceeds cap 30000", reserved)
	}
}

func TestGlobalDemoBudgetBlocksDispatch(t *testing.T) {
	h := newPresetHarness(t)
	h.engine.GlobalBudgetMicro = 1500 // smaller than one reservation (~12k micro-USD)
	input, trusted := fixtureCase(t, "budget_execute_1_exhausted.json")
	h.registerCase(t, "budget.execute", "budget_execute_1_exhausted.json")
	run := h.run(t, "budget.execute", input, trusted)
	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked", run.Status)
	}
	f := failureOf(t, run)
	if f.Code != "budget_exceeded" {
		t.Fatalf("failure code = %q, want budget_exceeded", f.Code)
	}
	if h.fixture.Calls() != 0 {
		t.Fatalf("provider calls = %d, want 0: the global cap must block before dispatch", h.fixture.Calls())
	}
}

func TestFallbackModelIsUsedOnRetry(t *testing.T) {
	h := newHarness(t)
	good := `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":11100000,"currency":"IDR"}`
	bad := `{"invoice_id":"INV-2026-001","subtotal":1,"tax":1,"total":999,"currency":"IDR"}`
	h.fixture.Register("fallback.test", providers.FixtureStep{Text: bad}, providers.FixtureStep{Text: good})
	c := cloneContract(t, func(d map[string]any) {
		d["id"] = "fallback.test"
		p := d["policy"].(map[string]any)
		p["maxAttempts"] = 3
		p["fallbackModel"] = "accounts/fireworks/models/minimax-m4"
	})
	run := h.run(t, c, ultrafast, input(), trusted())
	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified (failure %v)", run.Status, deref(run.FailureJSON))
	}
	attempts, _ := h.store.ListAttempts(run.ID)
	if len(attempts) != 2 {
		t.Fatalf("attempts = %d, want 2", len(attempts))
	}
	if attempts[0].RequestedModel != ultrafast {
		t.Fatalf("attempt 1 model = %q, want primary", attempts[0].RequestedModel)
	}
	if attempts[1].RequestedModel != "accounts/fireworks/models/minimax-m4" {
		t.Fatalf("attempt 2 model = %q, want fallback", attempts[1].RequestedModel)
	}
}

func TestRefundEscalatesWhenTheLedgerContradictsTheOrder(t *testing.T) {
	h := newPresetHarness(t)
	h.registerCase(t, "customer.refund", "customer_refund_2_within_limit.json")
	input, _ := fixtureCase(t, "customer_refund_2_within_limit.json")
	// paid 500000, already refunded 200000, but the ledger claims 500000 is left
	trusted := map[string]any{
		"order": map[string]any{"id": "ORD-1024", "paid": 500000, "refund_window_open": true,
			"approval_required_above": 500000, "approval_present": false},
		"ledger": map[string]any{"already_refunded": 200000, "remaining_refundable": 500000, "duplicate_refund": false},
	}
	run := h.run(t, "customer.refund", input, trusted)
	if run.Status != engine.StatusFailed {
		t.Fatalf("status = %q, want failed (escalated)", run.Status)
	}
	f := failureOf(t, run)
	if f.Code != "source_inconsistent" {
		t.Fatalf("failure code = %q, want source_inconsistent", f.Code)
	}
	if h.fixture.Calls() != 0 {
		t.Fatalf("provider calls = %d, want 0: the ledger is checked before any model call", h.fixture.Calls())
	}
	if attempts, _ := h.store.ListAttempts(run.ID); len(attempts) != 0 {
		t.Fatalf("attempts = %d, want 0", len(attempts))
	}
}

func TestPreflightBlocksFrozenAccountWithoutCallingTheModel(t *testing.T) {
	h := newPresetHarness(t)
	raw, _ := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", "customer.refund.v1.json"))
	var doc map[string]any
	_ = json.Unmarshal(raw, &doc)
	doc["id"] = "refund.frozen"
	doc["rules"] = []any{
		map[string]any{"id": "account_not_frozen", "kind": "authorization",
			"expr": "trusted.ledger.frozen == false", "message": "account is under a hold"},
	}
	mutated, _ := json.Marshal(doc)
	c, err := contracts.Parse(mutated)
	if err != nil {
		t.Fatal(err)
	}
	h.contracts["refund.frozen"] = c
	h.registerCase(t, "refund.frozen", "customer_refund_2_within_limit.json")
	input, trusted := fixtureCase(t, "customer_refund_2_within_limit.json")
	if m, ok := trusted["ledger"].(map[string]any); ok {
		m["frozen"] = true
	}
	run := h.run(t, "refund.frozen", input, trusted)
	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked", run.Status)
	}
	if f := failureOf(t, run); f.Code != "authorization_denied" {
		t.Fatalf("failure = %q, want authorization_denied", f.Code)
	}
	if h.fixture.Calls() != 0 {
		t.Fatalf("provider calls = %d, want 0 (pre-flight decided it)", h.fixture.Calls())
	}
}

func TestPromptOmitsSchemaWhenProviderEnforcesIt(t *testing.T) {
	c := cloneContract(t, func(d map[string]any) {})
	withSchema := engine.BuildPromptWithContext(c, input(), trusted(), "", true)
	withoutSchema := engine.BuildPromptWithContext(c, input(), trusted(), "", false)
	if len(withoutSchema) >= len(withSchema) {
		t.Fatalf("expected the schema-free prompt to be shorter: %d vs %d", len(withoutSchema), len(withSchema))
	}
	if !strings.Contains(withSchema, "OUTPUT SCHEMA") {
		t.Fatal("schema-in-prompt mode should include the schema")
	}
	if strings.Contains(withoutSchema, "OUTPUT SCHEMA") {
		t.Fatal("schema-free prompt should not include the schema")
	}
}

func TestNoProgressStopsRetrying(t *testing.T) {
	h := newHarness(t)
	// The model returns the same wrong answer every time: another retry carries
	// no new information (Huang et al., 2023) — stop after the repeat.
	bad := `{"invoice_id":"INV-2026-001","subtotal":1,"tax":1,"total":999,"currency":"IDR"}`
	h.fixture.Register("no.progress", providers.FixtureStep{Text: bad}, providers.FixtureStep{Text: bad}, providers.FixtureStep{Text: bad})
	c := cloneContract(t, func(d map[string]any) {
		d["id"] = "no.progress"
		d["policy"].(map[string]any)["maxAttempts"] = 4
	})
	run := h.run(t, c, ultrafast, input(), trusted())
	if run.Status != engine.StatusFailed {
		t.Fatalf("status = %q, want failed", run.Status)
	}
	if h.fixture.Calls() != 2 {
		t.Fatalf("provider calls = %d, want 2 (stopped when the answer repeated)", h.fixture.Calls())
	}
	events, _ := h.store.ListEvents(run.ID)
	found := false
	for _, ev := range events {
		if ev.Type == "retry_stopped_no_progress" {
			found = true
		}
	}
	if !found {
		t.Fatal("expected a retry_stopped_no_progress event")
	}
}

func TestModelCascadeEscalatesOnFailure(t *testing.T) {
	h := newHarness(t)
	good := `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":11100000,"currency":"IDR"}`
	bad := `{"invoice_id":"INV-2026-001","subtotal":1,"tax":1,"total":999,"currency":"IDR"}`
	h.fixture.Register("cascade.test", providers.FixtureStep{Text: bad}, providers.FixtureStep{Text: good})
	cheap := "accounts/fireworks/models/minimax-m4"
	strong := ultrafast
	c := cloneContract(t, func(d map[string]any) {
		d["id"] = "cascade.test"
		p := d["policy"].(map[string]any)
		p["maxAttempts"] = 2
		p["models"] = []any{cheap, strong}
	})
	run := h.run(t, c, cheap, input(), trusted())
	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified (failure %v)", run.Status, deref(run.FailureJSON))
	}
	attempts, _ := h.store.ListAttempts(run.ID)
	if len(attempts) != 2 {
		t.Fatalf("attempts = %d, want 2", len(attempts))
	}
	if attempts[0].RequestedModel != cheap || attempts[1].RequestedModel != strong {
		t.Fatalf("models = %q → %q, want %q → %q", attempts[0].RequestedModel, attempts[1].RequestedModel, cheap, strong)
	}
}
