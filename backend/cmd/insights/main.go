// Command insights reads the ledger and answers two questions with evidence:
//
//  1. Which model should each contract try first, and in what order? (a cascade
//     learned from first-pass rate and cost per success, FrugalGPT-style)
//  2. Which rules actually catch things, and which never fire? (per-rule failure
//     rates, process-level evidence)
//
// Usage:
//
//	go run ./cmd/insights -db ./data/manual.db
//	go run ./cmd/insights -db ./data/manual.db -json
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"sort"
	"strings"

	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

func main() {
	dbPath := flag.String("db", "./data/manual.db", "sqlite database written by the server")
	asJSON := flag.Bool("json", false, "print the raw JSON instead of tables")
	flag.Parse()

	st, err := store.Open(*dbPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer st.Close()

	routing, err := st.RoutingInsights()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	rules, err := st.RuleInsights()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	cascades := suggestCascades(routing)
	if *asJSON {
		out, _ := json.MarshalIndent(map[string]any{
			"routing": routing, "rules": rules, "suggested_cascades": cascades,
		}, "", "  ")
		fmt.Println(string(out))
		return
	}

	fmt.Println("\nROUTING — learned from the ledger")
	fmt.Printf("%-16s %-46s %5s %7s %9s %12s %9s\n", "contract", "model", "runs", "pass@1", "passed", "cost/success", "cost")
	byContract := map[string][]store.RoutingRow{}
	for _, r := range routing {
		byContract[r.ContractID] = append(byContract[r.ContractID], r)
		name := r.Model
		if i := strings.LastIndex(name, "/"); i >= 0 {
			name = name[i+1:]
		}
		cpo := "—"
		if r.CostPerOK != nil {
			cpo = policy.USD(*r.CostPerOK)
		}
		fmt.Printf("%-16s %-46s %5d %6.0f%% %9d %12s %9s\n",
			r.ContractID, name, r.Runs, r.PassRate*100, r.Passed, cpo, policy.USD(r.CostMicro))
	}

	fmt.Println("\nSUGGESTED CASCADES — cheapest capable first (policy.models)")
	keys := make([]string, 0, len(cascades))
	for k := range cascades {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		fmt.Printf("  %-16s %s\n", k, strings.Join(cascades[k], "  →  "))
	}
	if len(keys) == 0 {
		fmt.Println("  (not enough runs yet)")
	}

	fmt.Println("\nRULES — per-rule outcomes")
	fmt.Printf("%-16s %-24s %-12s %6s %7s %7s %8s %s\n", "contract", "rule", "kind", "checks", "passed", "failed", "fail%", "note")
	for _, r := range rules {
		note := ""
		switch {
		case r.Failed == 0 && r.Passed > 0:
			note = "never failed — always satisfied or dead weight"
		case r.Passed == 0 && r.Failed > 0:
			note = "never passed — blocks every run"
		case r.Skipped == r.Total:
			note = "never evaluated"
		}
		fmt.Printf("%-16s %-24s %-12s %6d %7d %7d %7.0f%% %s\n",
			r.ContractID, r.RuleID, r.Kind, r.Total, r.Passed, r.Failed, r.FailRate*100, note)
	}
	fmt.Println()
}

func capable(r store.RoutingRow) bool { return r.PassRate >= 0.5 }

func costPerOK(r store.RoutingRow) int64 {
	if r.CostPerOK == nil {
		return int64(1) << 62
	}
	return *r.CostPerOK
}

// suggestCascades orders the models seen for each contract: capable models by
// lowest cost per success first, then the rest as escalation. A model that never
// passed is dropped.
func suggestCascades(rows []store.RoutingRow) map[string][]string {
	byContract := map[string][]store.RoutingRow{}
	for _, r := range rows {
		byContract[r.ContractID] = append(byContract[r.ContractID], r)
	}
	out := map[string][]string{}
	for contract, list := range byContract {
		var usable []store.RoutingRow
		for _, r := range list {
			if r.Passed > 0 {
				usable = append(usable, r)
			}
		}
		if len(usable) < 2 {
			continue // a cascade needs at least two models
		}
		// FrugalGPT ordering: cheapest capable first. "Capable" means it passed
		// on the first attempt at least half the time; anything below that goes
		// last as an escalation, not a first choice.
		sort.Slice(usable, func(i, j int) bool {
			ci, cj := capable(usable[i]), capable(usable[j])
			if ci != cj {
				return ci
			}
			pi, pj := costPerOK(usable[i]), costPerOK(usable[j])
			if pi != pj {
				return pi < pj
			}
			return usable[i].PassRate > usable[j].PassRate
		})
		for _, r := range usable {
			out[contract] = append(out[contract], r.Model)
		}
	}
	return out
}
