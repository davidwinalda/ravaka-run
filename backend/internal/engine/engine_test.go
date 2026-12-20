package engine_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

const ultrafast = "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast"

type harness struct {
	store    *store.Store
	engine   *engine.Engine
	fixture  *providers.Fixture
	pricing  *policy.Registry
	contract *contracts.Contract
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	t.Cleanup(func() { st.Close() })

	pricing, err := policy.LoadRegistry(filepath.Join("..", "..", "..", "config", "models.json"))
	if err != nil {
		t.Fatalf("pricing: %v", err)
	}
	fx := providers.NewFixture()
	if err := fx.LoadCases(filepath.Join("..", "..", "..", "fixtures", "cases")); err != nil {
		t.Fatalf("fixtures: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", "invoice.extract.v1.json"))
	if err != nil {
		t.Fatalf("contract: %v", err)
	}
	c, err := contracts.Parse(raw)
	if err != nil {
		t.Fatalf("parse contract: %v", err)
	}
	return &harness{
		store: st, engine: engine.New(st, pricing, fx, nil),
		fixture: fx, pricing: pricing, contract: c,
	}
}

func (h *harness) run(t *testing.T, c *contracts.Contract, model string, input, trusted any) *store.Run {
	t.Helper()
	policyJSON, _ := json.Marshal(c.Policy)
	inputJSON, _ := json.Marshal(input)
	trustedJSON := ""
	if trusted != nil {
		b, _ := json.Marshal(trusted)
		trustedJSON = string(b)
	}
	run := store.Run{
		ID: fmt.Sprintf("run_test_%d", time.Now().UnixNano()), OwnerID: "local",
		ContractID: c.ID, ContractVersion: c.Version, ContractHash: c.Hash,
		Mode: "fixture", Model: model, Status: "queued",
		InputJSON: string(inputJSON), TrustedJSON: trustedJSON, PolicyJSON: string(policyJSON),
	}
	if err := h.store.CreateRun(run); err != nil {
		t.Fatalf("create run: %v", err)
	}
	h.engine.Execute(context.Background(), &run, c, input, trusted)
	out, err := h.store.GetRun(run.ID)
	if err != nil {
		t.Fatalf("get run: %v", err)
	}
	return out
}

func cloneContract(t *testing.T, mutate func(map[string]any)) *contracts.Contract {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", "invoice.extract.v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	mutate(doc)
	b, _ := json.Marshal(doc)
	c, err := contracts.Parse(b)
	if err != nil {
		t.Fatalf("clone contract: %v", err)
	}
	return c
}

func input() map[string]any {
	return map[string]any{"text": "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR"}
}

// trusted is the server-side source record the contract compares against.
func trusted() map[string]any {
	return map[string]any{"source": map[string]any{
		"invoice_id": "INV-2026-001",
		"subtotal":   int64(10000000),
		"tax":        int64(1100000),
		"total":      int64(11100000),
		"currency":   "IDR",
	}}
}

func TestInvoiceRecoversFromBadArithmetic(t *testing.T) {
	h := newHarness(t)
	run := h.run(t, h.contract, ultrafast, input(), trusted())

	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified (failure=%v)", run.Status, deref(run.FailureJSON))
	}
	if run.ResultJSON == nil {
		t.Fatal("verified run has no result")
	}
	var got map[string]any
	if err := json.Unmarshal([]byte(*run.ResultJSON), &got); err != nil {
		t.Fatal(err)
	}
	if got["total"].(float64) != 11100000 {
		t.Fatalf("result total = %v, want 11100000", got["total"])
	}
	if h.fixture.Calls() != 2 {
		t.Fatalf("provider calls = %d, want 2 (reject then recover)", h.fixture.Calls())
	}

	attempts, err := h.store.ListAttempts(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(attempts) != 2 {
		t.Fatalf("attempts = %d, want 2", len(attempts))
	}
	if attempts[0].Status != "rejected" || attempts[1].Status != "passed" {
		t.Fatalf("attempt statuses = %q, %q", attempts[0].Status, attempts[1].Status)
	}
	checks, _ := h.store.ListChecks(attempts[0].ID)
	var failed []string
	for _, ch := range checks {
		if ch.State == "failed" {
			failed = append(failed, ch.RuleID)
		}
	}
	if len(failed) == 0 || failed[0] != "balanced_total" {
		t.Fatalf("attempt 1 failed checks = %v, want balanced_total among them", failed)
	}

	var usage engine.UsageSummary
	if err := json.Unmarshal([]byte(*run.UsageJSON), &usage); err != nil {
		t.Fatal(err)
	}
	if usage.Attempts != 2 || usage.CostMicrousd == nil || *usage.CostMicrousd <= 0 {
		t.Fatalf("usage = %+v", usage)
	}
}

func TestNoRecoveryWhenMaxAttemptsIsOne(t *testing.T) {
	h := newHarness(t)
	c := cloneContract(t, func(d map[string]any) {
		d["policy"].(map[string]any)["maxAttempts"] = 1
	})
	run := h.run(t, c, ultrafast, input(), trusted())
	if run.Status != engine.StatusFailed {
		t.Fatalf("status = %q, want failed", run.Status)
	}
	if run.ResultJSON != nil {
		t.Fatal("failed run must not carry a result")
	}
	var failure engine.Failure
	_ = json.Unmarshal([]byte(*run.FailureJSON), &failure)
	if failure.Code != "rule_failed" {
		t.Fatalf("failure code = %q, want rule_failed", failure.Code)
	}
	if h.fixture.Calls() != 1 {
		t.Fatalf("provider calls = %d, want 1", h.fixture.Calls())
	}
}

func TestInconsistentSourceEscalatesWithoutRetry(t *testing.T) {
	h := newHarness(t)
	// Extraction faithfully matches the source record, but the printed total
	// does not equal subtotal + tax: retrying cannot fix the document.
	h.fixture.Register("inconsistent.test", providers.FixtureStep{
		Text: `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":9999999,"currency":"IDR"}`,
	})
	c := cloneContract(t, func(d map[string]any) {
		d["id"] = "inconsistent.test"
		d["policy"].(map[string]any)["maxAttempts"] = 3
	})
	trusted := map[string]any{"source": map[string]any{
		"invoice_id": "INV-2026-001",
		"subtotal":   int64(10000000),
		"tax":        int64(1100000),
		"total":      int64(9999999), // printed total: internally inconsistent
		"currency":   "IDR",
	}}
	run := h.run(t, c, ultrafast, input(), trusted)
	if run.Status != engine.StatusFailed {
		t.Fatalf("status = %q, want failed", run.Status)
	}
	var failure engine.Failure
	_ = json.Unmarshal([]byte(*run.FailureJSON), &failure)
	if failure.Code != "source_inconsistent" {
		t.Fatalf("failure code = %q, want source_inconsistent", failure.Code)
	}
	if h.fixture.Calls() != 1 {
		t.Fatalf("provider calls = %d, want 1 (no retry for an inconsistent document)", h.fixture.Calls())
	}
}

func TestMissingTrustedFactsFailsClosed(t *testing.T) {
	h := newHarness(t)
	run := h.run(t, h.contract, ultrafast, input(), nil)
	if run.Status == engine.StatusVerified {
		t.Fatal("contract must not verify without trusted source facts")
	}
}

func TestStrictPolicyBlocksAutoWithoutCallingProvider(t *testing.T) {
	h := newHarness(t)
	run := h.run(t, h.contract, "auto", input(), nil)
	if run.Status != engine.StatusBlocked {
		t.Fatalf("status = %q, want blocked", run.Status)
	}
	var failure engine.Failure
	_ = json.Unmarshal([]byte(*run.FailureJSON), &failure)
	if failure.Code != "budget_policy_unknown" {
		t.Fatalf("failure code = %q, want budget_policy_unknown", failure.Code)
	}
	if h.fixture.Calls() != 0 {
		t.Fatalf("provider was called %d times; strict+auto must fail closed", h.fixture.Calls())
	}
}

func TestBoundedAutoReservesAtMaxRate(t *testing.T) {
	h := newHarness(t)
	c := cloneContract(t, func(d map[string]any) {
		p := d["policy"].(map[string]any)
		p["budgetPolicy"] = "bounded_auto"
		p["maxCostMicrousd"] = 10_000_000
	})
	run := h.run(t, c, "auto", input(), trusted())
	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified", run.Status)
	}
	attempts, _ := h.store.ListAttempts(run.ID)
	if len(attempts) == 0 {
		t.Fatal("no attempts recorded")
	}
	// minimax max rate: 0.80 in / 3.10 out per M -> 512 out = 1587 micro-USD
	if attempts[0].ReservationMicro < 1587 {
		t.Fatalf("bounded_auto reservation = %d, want >= 1587 (max candidate rate)",
			attempts[0].ReservationMicro)
	}
	// cost for auto is unknown, not fabricated
	if attempts[0].CostMicro != nil {
		t.Fatalf("auto attempt cost = %d, want nil (unknown)", *attempts[0].CostMicro)
	}
	if attempts[0].CostStatus != "unknown" {
		t.Fatalf("cost_status = %q, want unknown", attempts[0].CostStatus)
	}
}

func TestTerminalProviderErrorIsNotRetried(t *testing.T) {
	h := newHarness(t)
	h.fixture.Register("terminal.test", providers.FixtureStep{Err: "terminal"})
	c := cloneContract(t, func(d map[string]any) {
		d["id"] = "terminal.test"
		d["policy"].(map[string]any)["maxAttempts"] = 3
	})
	run := h.run(t, c, ultrafast, input(), trusted())
	if run.Status != engine.StatusFailed {
		t.Fatalf("status = %q, want failed", run.Status)
	}
	if h.fixture.Calls() != 1 {
		t.Fatalf("provider calls = %d, want 1 (terminal error must not retry)", h.fixture.Calls())
	}
}

func TestTransientProviderErrorIsRetried(t *testing.T) {
	h := newHarness(t)
	good := `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":11100000,"currency":"IDR"}`
	h.fixture.Register("transient.test",
		providers.FixtureStep{Err: "transient"}, providers.FixtureStep{Text: good})
	c := cloneContract(t, func(d map[string]any) {
		d["id"] = "transient.test"
		d["policy"].(map[string]any)["maxAttempts"] = 3
	})
	run := h.run(t, c, ultrafast, input(), trusted())
	if run.Status != engine.StatusVerified {
		t.Fatalf("status = %q, want verified after transient retry", run.Status)
	}
	if h.fixture.Calls() != 2 {
		t.Fatalf("provider calls = %d, want 2", h.fixture.Calls())
	}
}

func TestReservationIsAtomicUnderConcurrency(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "conc.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	run := store.Run{
		ID: "run_conc", OwnerID: "local", ContractID: "c", ContractVersion: 1, ContractHash: "h",
		Mode: "fixture", Model: ultrafast, Status: "running", InputJSON: "{}", PolicyJSON: "{}",
	}
	if err := st.CreateRun(run); err != nil {
		t.Fatal(err)
	}

	const workers = 8
	const capMicro = 1000
	const each = 300
	var ok, exceeded atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, err := st.ReserveAttempt("run_conc", i+1, ultrafast, "fixture", "h", each, capMicro)
			switch {
			case err == nil:
				ok.Add(1)
			case errors.Is(err, store.ErrBudgetExceeded):
				exceeded.Add(1)
			default:
				t.Errorf("unexpected error: %v", err)
			}
		}(i)
	}
	wg.Wait()
	if ok.Load() != 3 {
		t.Fatalf("successful reservations = %d, want 3 (1000/300)", ok.Load())
	}
	if exceeded.Load() != 5 {
		t.Fatalf("rejected reservations = %d, want 5", exceeded.Load())
	}
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func TestContextIsSharedOnlyWhenDeclared(t *testing.T) {
	c := cloneContract(t, func(d map[string]any) {
		d["context"] = []any{"trusted.order"}
	})
	trusted := map[string]any{
		"order":  map[string]any{"id": "ORD-1024", "paid": 500000},
		"ledger": map[string]any{"remaining_refundable": 300000},
	}
	prompt := engine.BuildPromptWithContext(c, input(), trusted, "", true)
	if !strings.Contains(prompt, "ORD-1024") {
		t.Fatal("declared context path was not included")
	}
	if strings.Contains(prompt, "remaining_refundable") {
		t.Fatal("undeclared trusted path leaked into the prompt")
	}
	// a contract without `context` never sees trusted facts
	plain := engine.BuildPrompt(c, input(), "")
	if strings.Contains(plain, "ORD-1024") || strings.Contains(plain, "remaining_refundable") {
		t.Fatal("trusted facts leaked into a contract without context")
	}
}
