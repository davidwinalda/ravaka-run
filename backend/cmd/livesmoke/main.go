// Command livesmoke runs the five presets against live inference through the
// same engine and records exactly what happened. It is a smoke test, not a
// benchmark: it reports the actual terminal state, attempts, cost and served
// model of each preset, whatever they are.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

type caseFile struct {
	ID              string         `json:"id"`
	ContractID      string         `json:"contract_id"`
	ContractVersion int            `json:"contract_version"`
	Input           map[string]any `json:"input"`
	Trusted         map[string]any `json:"trusted"`
}

type result struct {
	Contract      string   `json:"contract"`
	Case          string   `json:"case"`
	Status        string   `json:"status"`
	Attempts      int      `json:"attempts"`
	FailureCode   string   `json:"failure_code,omitempty"`
	FailedRules   []string `json:"failed_rules,omitempty"`
	ServedModel   string   `json:"served_model,omitempty"`
	CostMicrousd  *int64   `json:"cost_microusd"`
	DurationMs    int64    `json:"duration_ms"`
	VerifiedValue string   `json:"verified_value,omitempty"`
}

func main() {
	outDir := flag.String("out", "../artifacts/livesmoke", "output directory")
	model := flag.String("model", "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast", "pinned model id")
	conc := flag.Int("concurrency", 2, "reserved for future parallel runs")
	flag.Parse()
	_ = conc

	apiKey := os.Getenv("FIREWORKS_API_KEY")
	if apiKey == "" {
		fmt.Fprintln(os.Stderr, "FIREWORKS_API_KEY is required")
		os.Exit(2)
	}
	if err := os.MkdirAll(*outDir, 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	pricing, err := policy.LoadRegistry(filepath.Join("..", "config", "models.json"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	list, err := contracts.LoadDir(filepath.Join("..", "fixtures", "contracts"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	byID := map[string]*contracts.Contract{}
	for _, c := range list {
		byID[c.ID] = c
	}

	cases, err := loadCases(filepath.Join("..", "fixtures", "cases"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	dbPath := filepath.Join(*outDir, "livesmoke.db")
	_ = os.Remove(dbPath)
	st, err := store.Open(dbPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer st.Close()

	live := providers.NewFireworks("https://api.fireworks.ai/inference/v1", apiKey, 60*time.Second)
	eng := engine.New(st, pricing, providers.NewFixture(), live)

	var results []result
	for _, cf := range cases {
		c := byID[cf.ContractID]
		if c == nil {
			continue
		}
		runID := "smoke_" + cf.ID
		policyJSON, _ := json.Marshal(c.Policy)
		inputJSON, _ := json.Marshal(cf.Input)
		trustedJSON, _ := json.Marshal(cf.Trusted)
		run := store.Run{
			ID: runID, OwnerID: "local", ContractID: c.ID, ContractVersion: c.Version,
			ContractHash: c.Hash, Mode: "live", Model: *model, Status: "queued",
			InputJSON: string(inputJSON), TrustedJSON: string(trustedJSON), PolicyJSON: string(policyJSON),
		}
		if err := st.CreateRun(run); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		eng.Execute(context.Background(), &run, c, cf.Input, cf.Trusted)
		got, err := st.GetRun(runID)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		attempts, _ := st.ListAttempts(runID)
		res := result{Contract: c.ID, Case: cf.ID, Status: got.Status, Attempts: len(attempts)}
		if got.FailureJSON != nil {
			var f engine.Failure
			if json.Unmarshal([]byte(*got.FailureJSON), &f) == nil {
				res.FailureCode = f.Code
				res.FailedRules = f.FailedRuleIDs
			}
		}
		if got.ResultJSON != nil {
			res.VerifiedValue = truncate(*got.ResultJSON, 140)
		}
		if got.UsageJSON != nil {
			var u engine.UsageSummary
			if json.Unmarshal([]byte(*got.UsageJSON), &u) == nil {
				res.CostMicrousd = u.CostMicrousd
			}
		}
		if got.DurationMs != nil {
			res.DurationMs = *got.DurationMs
		}
		for _, a := range attempts {
			if a.ServedModel != nil && *a.ServedModel != "" {
				res.ServedModel = *a.ServedModel
			}
		}
		results = append(results, res)
	}

	summary := map[string]any{
		"generated_at": time.Now().UTC().Format(time.RFC3339),
		"model":        *model,
		"mode":         "live",
		"presets":      results,
	}
	if b, err := json.MarshalIndent(summary, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(*outDir, "summary.json"), b, 0o644)
	}

	fmt.Printf("\n%-16s %-10s %-9s %8s %-24s %10s  %s\n",
		"contract", "status", "attempts", "cost", "failure", "ms", "served model")
	for _, r := range results {
		cost := "—"
		if r.CostMicrousd != nil {
			cost = policy.USD(*r.CostMicrousd)
		}
		fail := r.FailureCode
		if fail == "" {
			fail = "—"
		}
		fmt.Printf("%-16s %-10s %-9d %8s %-24s %10d  %s\n",
			r.Contract, r.Status, r.Attempts, cost, fail, r.DurationMs, shortModel(r.ServedModel))
	}
	fmt.Printf("\nartifacts: %s\n", *outDir)
}

// loadCases returns the first case file per contract (sorted by file name),
// which is the same preset the playground and fixture mode use.
func loadCases(dir string) ([]caseFile, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	seen := map[string]bool{}
	var out []caseFile
	for _, n := range names {
		raw, err := os.ReadFile(filepath.Join(dir, n))
		if err != nil {
			return nil, err
		}
		var cf caseFile
		if err := json.Unmarshal(raw, &cf); err != nil {
			return nil, err
		}
		if cf.ContractID == "" || seen[cf.ContractID] {
			continue
		}
		seen[cf.ContractID] = true
		out = append(out, cf)
	}
	return out, nil
}

func shortModel(id string) string {
	if id == "" {
		return "—"
	}
	parts := strings.Split(id, "/")
	return parts[len(parts)-1]
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
