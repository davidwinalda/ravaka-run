package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/davidwinalda/ravaka-run/backend/internal/api"
	"github.com/davidwinalda/ravaka-run/backend/internal/config"
	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

type testServer struct {
	srv   *httptest.Server
	cfg   config.Config
	store *store.Store
}

func newTestServer(t *testing.T) *testServer {
	t.Helper()
	dir := t.TempDir()
	root := filepath.Join("..", "..", "..")
	cfg := config.Config{
		DatabasePath:  filepath.Join(dir, "api.db"),
		FixtureDir:    filepath.Join(root, "fixtures"),
		PricingConfig: filepath.Join(root, "config", "models.json"),
		MaxWorkers:    1, MaxQueue: 8,
		FireworksModel: "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast",
	}
	pricing, err := policy.LoadRegistry(cfg.PricingConfig)
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(cfg.DatabasePath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	fx := providers.NewFixture()
	if err := fx.LoadCases(filepath.Join(cfg.FixtureDir, "cases")); err != nil {
		t.Fatal(err)
	}
	fx.Register("contract.draft", providers.FixtureStep{Text: draftFixtureForTest})
	contractList, err := contracts.LoadDir(filepath.Join(cfg.FixtureDir, "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range contractList {
		if err := st.SaveContract("local", c.ID, c.Version, c.Hash, string(c.Raw)); err != nil {
			t.Fatal(err)
		}
	}
	eng := engine.New(st, pricing, fx, nil)
	s := api.NewServer(cfg, st, eng, pricing, contractList)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	s.StartWorkers(ctx)
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return &testServer{srv: ts, cfg: cfg, store: st}
}

func (ts *testServer) do(t *testing.T, method, path string, body any, idemKey string) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, ts.srv.URL+path, &buf)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func runBody(text string) map[string]any {
	return map[string]any{
		"contract_id": "invoice.extract", "contract_version": 1,
		"input": map[string]any{"text": text},
		"trusted": map[string]any{"source": map[string]any{
			"invoice_id": "INV-2026-001",
			"subtotal":   10000000,
			"tax":        1100000,
			"total":      11100000,
			"currency":   "IDR",
		}},
		"mode": "fixture",
	}
}

func (ts *testServer) waitTerminal(t *testing.T, runID string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		_, run := ts.do(t, "GET", "/v1/runs/"+runID, nil, "")
		switch run["status"] {
		case "verified", "failed", "blocked", "cancelled":
			return run
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("run %s did not reach a terminal state", runID)
	return nil
}

func TestHealthAndMetadata(t *testing.T) {
	ts := newTestServer(t)
	if code, body := ts.do(t, "GET", "/healthz", nil, ""); code != 200 || body["status"] != "ok" {
		t.Fatalf("healthz = %d %v", code, body)
	}
	for _, path := range []string{"/v1/models", "/v1/contracts", "/v1/presets", "/v1/metrics"} {
		if code, _ := ts.do(t, "GET", path, nil, ""); code != 200 {
			t.Fatalf("GET %s = %d", path, code)
		}
	}
}

func TestRunRecoversAndRecordsEvidence(t *testing.T) {
	ts := newTestServer(t)
	code, created := ts.do(t, "POST", "/v1/runs", runBody("INV-2026-001 ..."), "")
	if code != http.StatusAccepted {
		t.Fatalf("create = %d %v", code, created)
	}
	runID := created["id"].(string)
	run := ts.waitTerminal(t, runID)
	if run["status"] != "verified" {
		t.Fatalf("status = %v (failure %v)", run["status"], run["failure"])
	}
	result := run["result"].(map[string]any)
	if result["total"].(float64) != 11100000 {
		t.Fatalf("result total = %v", result["total"])
	}

	code, attempts := ts.do(t, "GET", "/v1/runs/"+runID+"/attempts", nil, "")
	if code != 200 {
		t.Fatalf("attempts = %d", code)
	}
	list := attempts["attempts"].([]any)
	if len(list) != 2 {
		t.Fatalf("attempts = %d, want 2 (reject then recover)", len(list))
	}
	first := list[0].(map[string]any)
	if first["status"] != "rejected" {
		t.Fatalf("attempt 1 status = %v", first["status"])
	}
	if first["served_model"] == nil || first["reservation_microusd"].(float64) <= 0 {
		t.Fatalf("attempt 1 missing receipt fields: %v", first)
	}
	checks := first["checks"].([]any)
	failed := 0
	for _, c := range checks {
		if c.(map[string]any)["state"] == "failed" {
			failed++
		}
	}
	if failed == 0 {
		t.Fatal("attempt 1 recorded no failed checks")
	}
}

func TestIdempotencyKey(t *testing.T) {
	ts := newTestServer(t)
	body := runBody("same request")

	code, first := ts.do(t, "POST", "/v1/runs", body, "idem-1")
	if code != http.StatusAccepted {
		t.Fatalf("first = %d", code)
	}
	// same key + same body → same run, 200, not a new run
	code, second := ts.do(t, "POST", "/v1/runs", body, "idem-1")
	if code != http.StatusOK {
		t.Fatalf("replay = %d %v", code, second)
	}
	if second["id"] != first["id"] {
		t.Fatalf("replay returned a different run: %v vs %v", second["id"], first["id"])
	}
	// same key + different body → 409
	code, conflict := ts.do(t, "POST", "/v1/runs", runBody("different request"), "idem-1")
	if code != http.StatusConflict {
		t.Fatalf("conflict = %d %v", code, conflict)
	}
	errObj := conflict["error"].(map[string]any)
	if errObj["code"] != "IDEMPOTENCY_CONFLICT" {
		t.Fatalf("error code = %v", errObj["code"])
	}
	// a fresh key creates a new run
	code, third := ts.do(t, "POST", "/v1/runs", body, "idem-2")
	if code != http.StatusAccepted || third["id"] == first["id"] {
		t.Fatalf("new key = %d %v", code, third)
	}
}

func TestStrictBudgetBlocksAuto(t *testing.T) {
	ts := newTestServer(t)
	body := runBody("INV-2026-001 ...")
	body["model"] = "auto" // strict policy cannot price auto
	code, created := ts.do(t, "POST", "/v1/runs", body, "")
	if code != http.StatusAccepted {
		t.Fatalf("create = %d %v", code, created)
	}
	run := ts.waitTerminal(t, created["id"].(string))
	if run["status"] != "blocked" {
		t.Fatalf("status = %v, want blocked", run["status"])
	}
	failure := run["failure"].(map[string]any)
	if failure["code"] != "budget_policy_unknown" {
		t.Fatalf("failure = %v", failure)
	}
}

func TestUnknownContractIsRejected(t *testing.T) {
	ts := newTestServer(t)
	body := runBody("x")
	body["contract_id"] = "does.not.exist"
	if code, _ := ts.do(t, "POST", "/v1/runs", body, ""); code != http.StatusBadRequest {
		t.Fatalf("unknown contract = %d, want 400", code)
	}
}

func TestMetricsCountsRuns(t *testing.T) {
	ts := newTestServer(t)
	for i := 0; i < 2; i++ {
		_, created := ts.do(t, "POST", "/v1/runs", runBody(fmt.Sprintf("req %d", i)), "")
		ts.waitTerminal(t, created["id"].(string))
	}
	_, m := ts.do(t, "GET", "/v1/metrics", nil, "")
	if m["total_runs"].(float64) != 2 || m["verified"].(float64) != 2 {
		t.Fatalf("metrics = %v", m)
	}
}

// TestFivePresetsThroughHTTP runs every preset through the same engine over
// the HTTP API and asserts the expected terminal outcome.
func TestFivePresetsThroughHTTP(t *testing.T) {
	ts := newTestServer(t)
	presets := []struct {
		contract   string
		caseFile   string
		wantStatus string
		wantCode   string
	}{
		{"invoice.extract", "invoice_001.json", "verified", ""},
		{"content.rewrite", "content_rewrite_1_recovers.json", "verified", ""},
		{"customer.refund", "customer_refund_1_over_limit.json", "blocked", "authorization_denied"},
		{"agent.deploy", "agent_deploy_1_production_blocked.json", "blocked", "authorization_denied"},
		{"budget.execute", "budget_execute_1_exhausted.json", "blocked", "budget_exceeded"},
	}
	for _, p := range presets {
		t.Run(p.contract, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "cases", p.caseFile))
			if err != nil {
				t.Fatal(err)
			}
			var doc map[string]any
			if err := json.Unmarshal(raw, &doc); err != nil {
				t.Fatal(err)
			}
			body := map[string]any{
				"contract_id": p.contract, "contract_version": 1,
				"input": doc["input"], "trusted": doc["trusted"], "mode": "fixture",
			}
			code, created := ts.do(t, "POST", "/v1/runs", body, "preset-"+p.contract)
			if code != http.StatusAccepted {
				t.Fatalf("create = %d %v", code, created)
			}
			run := ts.waitTerminal(t, created["id"].(string))
			if run["status"] != p.wantStatus {
				t.Fatalf("status = %v, want %s (failure %v)", run["status"], p.wantStatus, run["failure"])
			}
			if p.wantCode != "" {
				failure, _ := run["failure"].(map[string]any)
				if failure == nil || failure["code"] != p.wantCode {
					t.Fatalf("failure = %v, want code %s", run["failure"], p.wantCode)
				}
			}
			// every preset must have recorded at least one attempt with checks
			_, attempts := ts.do(t, "GET", "/v1/runs/"+created["id"].(string)+"/attempts", nil, "")
			list, _ := attempts["attempts"].([]any)
			if len(list) == 0 {
				t.Fatal("no attempts recorded")
			}
			first := list[0].(map[string]any)
			if checks, _ := first["checks"].([]any); len(checks) == 0 {
				t.Fatal("no checks recorded on attempt 1")
			}
		})
	}
}

func TestContractCreateIsImmutable(t *testing.T) {
	ts := newTestServer(t)
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", "invoice.extract.v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	doc["id"] = "invoice.extract.custom"
	doc["version"] = 1
	body, _ := json.Marshal(doc)

	code, created := ts.do(t, "POST", "/v1/contracts", json.RawMessage(body), "")
	if code != http.StatusCreated {
		t.Fatalf("create contract = %d %v", code, created)
	}
	// same definition again → 200, created false
	code, again := ts.do(t, "POST", "/v1/contracts", json.RawMessage(body), "")
	if code != http.StatusOK || again["created"] != false {
		t.Fatalf("replay = %d %v", code, again)
	}
	// different definition, same id+version → 409
	doc["task"] = "a different task"
	body2, _ := json.Marshal(doc)
	code, conflict := ts.do(t, "POST", "/v1/contracts", json.RawMessage(body2), "")
	if code != http.StatusConflict {
		t.Fatalf("conflict = %d %v", code, conflict)
	}
	// invalid contract → 400 INVALID_CONTRACT
	code, bad := ts.do(t, "POST", "/v1/contracts", map[string]any{"id": "x", "version": 1}, "")
	if code != http.StatusBadRequest {
		t.Fatalf("invalid = %d %v", code, bad)
	}
	errObj, _ := bad["error"].(map[string]any)
	if errObj["code"] != "INVALID_CONTRACT" {
		t.Fatalf("error code = %v", errObj["code"])
	}
}

func TestCancelOnTerminalRunIsANoOp(t *testing.T) {
	ts := newTestServer(t)
	_, created := ts.do(t, "POST", "/v1/runs", runBody("cancel test"), "")
	id := created["id"].(string)
	ts.waitTerminal(t, id)
	code, body := ts.do(t, "POST", "/v1/runs/"+id+"/cancel", nil, "")
	if code != http.StatusOK {
		t.Fatalf("cancel = %d %v", code, body)
	}
	if body["cancel_requested"] != false {
		t.Fatalf("cancel_requested = %v, want false for a terminal run", body["cancel_requested"])
	}
	if body["status"] != "verified" {
		t.Fatalf("status = %v, want verified (terminal state must not change)", body["status"])
	}
	if code, _ := ts.do(t, "POST", "/v1/runs/does_not_exist/cancel", nil, ""); code != http.StatusNotFound {
		t.Fatalf("cancel unknown = %d, want 404", code)
	}
}

func TestRunPaginationWithCursor(t *testing.T) {
	ts := newTestServer(t)
	for i := 0; i < 3; i++ {
		_, created := ts.do(t, "POST", "/v1/runs", runBody(fmt.Sprintf("page %d", i)), "")
		ts.waitTerminal(t, created["id"].(string))
	}
	_, page1 := ts.do(t, "GET", "/v1/runs?limit=2", nil, "")
	first, _ := page1["runs"].([]any)
	if len(first) != 2 {
		t.Fatalf("page 1 size = %d, want 2", len(first))
	}
	cursor, _ := page1["next_cursor"].(string)
	if cursor == "" {
		t.Fatal("expected a next_cursor")
	}
	_, page2 := ts.do(t, "GET", "/v1/runs?limit=2&cursor="+cursor, nil, "")
	second, _ := page2["runs"].([]any)
	if len(second) != 1 {
		t.Fatalf("page 2 size = %d, want 1", len(second))
	}
	ids := map[string]bool{}
	for _, r := range append(first, second...) {
		ids[r.(map[string]any)["id"].(string)] = true
	}
	if len(ids) != 3 {
		t.Fatalf("pages overlapped: %d distinct runs, want 3", len(ids))
	}
}

func TestBenchmarksEndpoints(t *testing.T) {
	ts := newTestServer(t)
	if err := ts.store.SaveBenchmark(store.Benchmark{
		ID: "bench_test", Manifest: `{"seed":1}`, Status: "complete",
		Summary: `{"arms":[]}`, StartedAt: "2026-12-18T00:00:00Z", FinishedAt: "2026-12-18T00:01:00Z",
	}); err != nil {
		t.Fatal(err)
	}
	if err := ts.store.InsertBenchmarkCase("bench_test", "inv_001", "A", 0, "", `{"expected_total":11100000}`,
		`{"released":true,"correct":false}`); err != nil {
		t.Fatal(err)
	}
	code, list := ts.do(t, "GET", "/v1/benchmarks", nil, "")
	if code != 200 {
		t.Fatalf("list = %d", code)
	}
	items, _ := list["benchmarks"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["id"] != "bench_test" {
		t.Fatalf("benchmarks = %v", list)
	}
	code, one := ts.do(t, "GET", "/v1/benchmarks/bench_test", nil, "")
	if code != 200 {
		t.Fatalf("get = %d", code)
	}
	cases, _ := one["cases"].([]any)
	if len(cases) != 1 {
		t.Fatalf("cases = %d, want 1", len(cases))
	}
	if code, _ := ts.do(t, "GET", "/v1/benchmarks/nope", nil, ""); code != 404 {
		t.Fatalf("unknown benchmark = %d, want 404", code)
	}
}

const draftFixtureForTest = `{"id":"ticket.triage","version":1,"task":"Read the ticket and decide.","outputSchema":{"type":"object","additionalProperties":false,"required":["category","refund_allowed","reason"],"properties":{"category":{"type":"string","enum":["billing","shipping","other"]},"refund_allowed":{"type":"boolean"},"reason":{"type":"string","minLength":3}}},"rules":[{"id":"refund_within_balance","kind":"authorization","expr":"!output.refund_allowed || trusted.ledger.remaining_refundable > 0","message":"A refund cannot be offered when nothing is left to refund"}],"policy":{"maxAttempts":3,"maxDurationMs":30000,"maxCostMicrousd":100000,"maxOutputTokens":512,"budgetPolicy":"strict","retryOn":["schema_invalid","rule_failed","provider_transient"]}}`

func TestDraftContractFromDescription(t *testing.T) {
	ts := newTestServer(t)
	code, body := ts.do(t, "POST", "/v1/contracts/draft", map[string]any{
		"description": "check that a refund is only offered when the order still has a refundable balance",
	}, "")
	if code != 200 {
		t.Fatalf("draft = %d %v", code, body)
	}
	if body["valid"] != true {
		t.Fatalf("valid = %v", body["valid"])
	}
	c, _ := body["contract"].(map[string]any)
	if c["id"] != "ticket.triage" {
		t.Fatalf("contract id = %v", c["id"])
	}
	if body["hash"] == "" {
		t.Fatal("expected a hash for the drafted contract")
	}
	// a too-short description is rejected before any model call
	if code, _ := ts.do(t, "POST", "/v1/contracts/draft", map[string]any{"description": "x"}, ""); code != http.StatusBadRequest {
		t.Fatalf("short description = %d, want 400", code)
	}
}
