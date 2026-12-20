package store_test

import (
	"path/filepath"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

func TestRoutingAndRuleInsights(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "insights.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	// two runs of the same contract: one passed on attempt 1, one passed on attempt 2
	for i, model := range []string{"cheap-model", "cheap-model", "strong-model"} {
		runID := "run_" + string(rune('a'+i))
		if err := st.CreateRun(store.Run{
			ID: runID, OwnerID: "local", ContractID: "invoice.extract", ContractVersion: 1,
			ContractHash: "h", Mode: "live", Model: model, Status: "queued",
			InputJSON: "{}", PolicyJSON: "{}",
		}); err != nil {
			t.Fatal(err)
		}
		att1, err := st.ReserveAttempt(runID, 1, model, "nexus", "p", 1000, 100000)
		if err != nil {
			t.Fatal(err)
		}
		cost := int64(200)
		status := "passed"
		if i == 0 {
			status = "rejected"
		}
		if err := st.UpdateAttempt(store.Attempt{
			ID: att1, Status: status, CostMicro: &cost, CostStatus: "reported",
		}); err != nil {
			t.Fatal(err)
		}
		if err := st.InsertChecks(att1, []store.CheckRecord{
			{AttemptID: att1, RuleID: "balanced_total", Kind: "cel", State: "passed"},
			{AttemptID: att1, RuleID: "source_total", Kind: "cel", State: map[bool]string{true: "passed", false: "failed"}[i != 0]},
		}); err != nil {
			t.Fatal(err)
		}
	}

	routing, err := st.RoutingInsights()
	if err != nil {
		t.Fatal(err)
	}
	if len(routing) != 2 {
		t.Fatalf("routing rows = %d, want 2", len(routing))
	}
	var cheap store.RoutingRow
	for _, r := range routing {
		if r.Model == "cheap-model" {
			cheap = r
		}
	}
	if cheap.Runs != 2 || cheap.FirstPass != 1 || cheap.Passed != 1 || cheap.CostMicro != 400 {
		t.Fatalf("cheap row = %+v", cheap)
	}
	if cheap.PassRate != 0.5 {
		t.Fatalf("pass rate = %v, want 0.5", cheap.PassRate)
	}
	if cheap.CostPerOK == nil || *cheap.CostPerOK != 400 {
		t.Fatalf("cost per success = %v", cheap.CostPerOK)
	}

	rules, err := st.RuleInsights()
	if err != nil {
		t.Fatal(err)
	}
	var balanced, source store.RuleRow
	for _, r := range rules {
		switch r.RuleID {
		case "balanced_total":
			balanced = r
		case "source_total":
			source = r
		}
	}
	if balanced.Failed != 0 || balanced.Total != 3 {
		t.Fatalf("balanced_total = %+v, want 0 failures out of 3", balanced)
	}
	if source.Failed != 1 || source.Passed != 2 {
		t.Fatalf("source_total = %+v, want 1 failure / 2 passes", source)
	}
}
