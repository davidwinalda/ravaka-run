// Command proof runs the Ravaka Run ablation study against a live provider.
//
// Four arms over the same frozen, seeded invoice dataset with independent
// ground truth (the generator's values, never the validator's verdict):
//
//	A — raw model output, released as-is
//	B — JSON Schema only (no business rules, no recovery)
//	C — schema + deterministic business rules (no recovery)
//	D — full Ravaka Run: schema + rules + bounded recovery
//
// Usage:
//
//	FIREWORKS_API_KEY=... go run ./cmd/proof -n 20 -seed 7 -model <pinned-model-id>
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/stats"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
	"github.com/davidwinalda/ravaka-run/backend/internal/validation"
)

// ------------------------------------------------------------------ dataset

type Truth struct {
	InvoiceID string `json:"invoice_id"`
	Subtotal  int64  `json:"subtotal"`
	Tax       int64  `json:"tax"`
	Total     int64  `json:"total"`
	Currency  string `json:"currency"`
}

type Case struct {
	ID         string `json:"id"`
	Difficulty string `json:"difficulty"` // easy|medium|hard|adversarial
	Kind       string `json:"kind"`       // "" | "discount_trap" | "total_typo"
	Text       string `json:"text"`
	Truth      Truth  `json:"truth"`
}

// defaultMix is the predeclared difficulty mix of the main benchmark: 20/30/30/20.
var defaultMix = []mixPart{{"easy", 20}, {"medium", 30}, {"hard", 30}, {"adversarial", 20}}

type mixPart struct {
	kind string
	pct  int
}

// parseMix reads "easy:10,hard:40,brutal:50" (weights, not necessarily 100).
func parseMix(spec string) ([]mixPart, error) {
	if spec == "" {
		return defaultMix, nil
	}
	parts := []mixPart{}
	total := 0
	for _, chunk := range strings.Split(spec, ",") {
		chunk = strings.TrimSpace(chunk)
		if chunk == "" {
			continue
		}
		kind, weight, ok := strings.Cut(chunk, ":")
		if !ok {
			return nil, fmt.Errorf("bad mix part %q (want kind:weight)", chunk)
		}
		pct, err := strconv.Atoi(strings.TrimSpace(weight))
		if err != nil {
			return nil, fmt.Errorf("bad weight in %q: %w", chunk, err)
		}
		kind = strings.TrimSpace(kind)
		switch kind {
		case "easy", "medium", "hard", "brutal", "adversarial":
		default:
			return nil, fmt.Errorf("unknown difficulty %q", kind)
		}
		if pct <= 0 {
			return nil, fmt.Errorf("weight for %q must be > 0", kind)
		}
		parts = append(parts, mixPart{kind, pct})
		total += pct
	}
	if total == 0 {
		return nil, fmt.Errorf("empty mix")
	}
	return parts, nil
}

func genDataset(seed int64, n int, mix []mixPart) []Case {
	rng := rand.New(rand.NewSource(seed))
	order := []string{}
	total := 0
	for _, m := range mix {
		total += m.pct
	}
	assigned := 0
	for i, m := range mix {
		count := n * m.pct / total
		if i == len(mix)-1 {
			count = n - assigned
		}
		assigned += count
		for j := 0; j < count; j++ {
			order = append(order, m.kind)
		}
	}
	rng.Shuffle(len(order), func(i, j int) { order[i], order[j] = order[j], order[i] })

	cases := make([]Case, 0, n)
	for i, diff := range order {
		cases = append(cases, genCase(rng, fmt.Sprintf("inv_%03d", i+1), diff))
	}
	return cases
}

func genCase(rng *rand.Rand, id, diff string) Case {
	cur := "IDR"
	if diff == "hard" || diff == "medium" || diff == "brutal" {
		switch rng.Intn(4) {
		case 0:
			cur = "USD"
		case 1:
			cur = "EUR"
		}
	}

	// Difficulty is the amount of derivation required, not decoration:
	//   easy        printed subtotal, tax and total   (copy task)
	//   medium      printed subtotal + rate only      (compute tax, total)
	//   hard        line items + rate only            (sum items, compute tax, total)
	//   adversarial printed numbers are inconsistent  (must be escalated)
	items := 1 + rng.Intn(2)
	switch diff {
	case "medium":
		items = 3 + rng.Intn(3)
	case "hard":
		items = 8 + rng.Intn(7)
	case "brutal":
		// long invoices: 16–24 line items, nothing printed but the lines and the rate
		items = 16 + rng.Intn(9)
	case "adversarial":
		items = 2 + rng.Intn(3)
	}

	names := []string{"Consulting services", "Support retainer", "Implementation", "License fee",
		"Training", "Cloud hosting", "Data migration", "Audit review", "Onboarding", "Priority support"}
	amounts := make([]int64, items)
	var subtotal int64
	base := int64(1_000_000)
	if cur != "IDR" {
		base = 50_000 // cents
	}
	for i := 0; i < items; i++ {
		a := base/2 + int64(rng.Intn(9))*base/4
		if cur == "IDR" {
			a = a / 1000 * 1000
		} else {
			a = a / 100 * 100
		}
		amounts[i] = a
		subtotal += a
	}

	rate := int64(11)
	switch cur {
	case "USD":
		rate = 8
	case "EUR":
		rate = 19
	}
	tax := (subtotal*rate + 50) / 100
	total := subtotal + tax
	kind := ""
	discount := int64(0)
	if diff == "adversarial" {
		if rng.Intn(2) == 0 {
			kind = "discount_trap"
			discount = subtotal / 10
			total = subtotal + tax - discount
		} else {
			kind = "total_typo"
			delta := int64(1_000)
			if cur != "IDR" {
				delta = 100
			}
			total += delta
		}
	}

	invoiceID := fmt.Sprintf("INV-2026-%03d", 100+rng.Intn(899))
	po := fmt.Sprintf("PO-2026-%03d", 100+rng.Intn(899))
	date := fmt.Sprintf("2026-%02d-%02d", 1+rng.Intn(12), 1+rng.Intn(28))

	var b strings.Builder
	b.WriteString("PT Nusantara Digital\n")
	fmt.Fprintf(&b, "Invoice %s\n", invoiceID)
	fmt.Fprintf(&b, "Date: %s\n\n", date)
	b.WriteString("Items:\n")
	for i := 0; i < items; i++ {
		fmt.Fprintf(&b, "%2d. %-22s %s\n", i+1, names[i%len(names)], money(amounts[i], cur))
	}
	b.WriteString("\n")

	switch diff {
	case "easy":
		fmt.Fprintf(&b, "Subtotal           %s\n", money(subtotal, cur))
		fmt.Fprintf(&b, "Tax (%d%%)          %s\n", rate, money(tax, cur))
		fmt.Fprintf(&b, "Total              %s\n", money(total, cur))
	case "medium":
		fmt.Fprintf(&b, "Subtotal           %s\n", money(subtotal, cur))
		fmt.Fprintf(&b, "Tax rate: %d%%\n", rate)
	case "hard", "brutal":
		fmt.Fprintf(&b, "Tax rate: %d%%\n", rate)
		b.WriteString("Subtotal, tax and total are not printed on this invoice.\n")
	case "adversarial":
		if discount > 0 {
			fmt.Fprintf(&b, "Discount (10%%)      -%s\n", money(discount, cur))
		}
		fmt.Fprintf(&b, "Subtotal           %s\n", money(subtotal, cur))
		fmt.Fprintf(&b, "Tax (%d%%)          %s\n", rate, money(tax, cur))
		fmt.Fprintf(&b, "Total              %s\n", money(total, cur))
	}
	if diff != "easy" {
		fmt.Fprintf(&b, "\nPO: %s\n", po)
		fmt.Fprintf(&b, "Previous balance: %s\n", money(0, cur))
	}

	return Case{
		ID: id, Difficulty: diff, Kind: kind, Text: b.String(),
		Truth: Truth{InvoiceID: invoiceID, Subtotal: subtotal, Tax: tax, Total: total, Currency: cur},
	}
}

// money formats minor units the way the currency is printed on paper.
func money(v int64, cur string) string {
	switch cur {
	case "IDR":
		s := fmt.Sprintf("%d", v)
		var out []byte
		for i, c := range []byte(s) {
			if i > 0 && (len(s)-i)%3 == 0 {
				out = append(out, '.')
			}
			out = append(out, c)
		}
		return "Rp" + string(out)
	case "USD":
		return fmt.Sprintf("$%d,%03d.%02d", v/100000, (v/100)%1000, v%100)
	default: // EUR, European formatting
		return fmt.Sprintf("€%d.%03d,%02d", v/100000, (v/100)%1000, v%100)
	}
}

// ---------------------------------------------------------------- arm runner

type armStats struct {
	Arm                    string  `json:"arm"`
	Cases                  int     `json:"cases"`
	CorrectReleased        int     `json:"correct_released"`
	IncorrectReleased      int     `json:"incorrect_released"`
	ControlledFailure      int     `json:"controlled_failure"`
	FalseRejection         int     `json:"false_rejection"`
	AdversarialCases       int     `json:"adversarial_cases"`
	AdversarialEscalated   int     `json:"adversarial_escalated"`
	ConsistentCases        int     `json:"consistent_cases"`
	ConsistentCorrect      int     `json:"consistent_correct_released"`
	Attempts               int     `json:"attempts"`
	InputTokens            int64   `json:"input_tokens"`
	OutputTokens           int64   `json:"output_tokens"`
	CostMicrousd           int64   `json:"cost_microusd"`
	CostUnknown            int     `json:"cost_unknown"`
	LatencyMs              []int64 `json:"-"`
	P50Ms                  int64   `json:"p50_ms"`
	P95Ms                  int64   `json:"p95_ms"`
	CostPerCorrectMicrousd *int64  `json:"cost_per_correct_microusd"`
}

func (a *armStats) finalize() {
	if len(a.LatencyMs) > 0 {
		sort.Slice(a.LatencyMs, func(i, j int) bool { return a.LatencyMs[i] < a.LatencyMs[j] })
		a.P50Ms = a.LatencyMs[len(a.LatencyMs)/2]
		idx := int(float64(len(a.LatencyMs)) * 0.95)
		if idx >= len(a.LatencyMs) {
			idx = len(a.LatencyMs) - 1
		}
		a.P95Ms = a.LatencyMs[idx]
	}
	if a.CorrectReleased > 0 {
		v := a.CostMicrousd / int64(a.CorrectReleased)
		a.CostPerCorrectMicrousd = &v
	}
}

type released struct {
	ok     bool // was a result released to the caller?
	parsed any
}

func matches(parsed any, t Truth) bool {
	m, ok := parsed.(map[string]any)
	if !ok {
		return false
	}
	num := func(k string) (int64, bool) {
		v, ok := m[k]
		if !ok {
			return 0, false
		}
		switch n := v.(type) {
		case int64:
			return n, true
		case float64:
			return int64(n), n == float64(int64(n))
		default:
			return 0, false
		}
	}
	s, _ := m["invoice_id"].(string)
	cur, _ := m["currency"].(string)
	if s != t.InvoiceID || cur != t.Currency {
		return false
	}
	sub, ok1 := num("subtotal")
	tax, ok2 := num("tax")
	tot, ok3 := num("total")
	return ok1 && ok2 && ok3 && sub == t.Subtotal && tax == t.Tax && tot == t.Total
}

type caseOutcome struct {
	Case            string `json:"case"`
	Difficulty      string `json:"difficulty"`
	Kind            string `json:"kind,omitempty"`
	Arm             string `json:"arm"`
	Released        bool   `json:"released"`
	Correct         bool   `json:"correct"`
	Attempts        int    `json:"attempts"`
	Code            string `json:"code,omitempty"`
	LatencyMs       int64  `json:"latency_ms"`
	CostMicrousd    *int64 `json:"cost_microusd"`
	ReleasedPreview string `json:"released_preview,omitempty"`
	ExpectedTotal   int64  `json:"expected_total"`
	GotTotal        *int64 `json:"got_total,omitempty"`
}

// firstReplay returns the already-obtained first response for the first call,
// then delegates to the live provider. It makes arm D paired with arms A/B/C:
// the only difference is what happens after the first response is rejected.
type firstReplay struct {
	first providers.GenerateResponse
	inner providers.Provider
	mu    sync.Mutex
	used  bool
}

func (f *firstReplay) Name() string { return f.inner.Name() }

func (f *firstReplay) Generate(ctx context.Context, req providers.GenerateRequest) (providers.GenerateResponse, error) {
	f.mu.Lock()
	if !f.used {
		f.used = true
		f.mu.Unlock()
		return f.first, nil
	}
	f.mu.Unlock()
	return f.inner.Generate(ctx, req)
}

type runner struct {
	modelID        string
	schemaInPrompt bool
	unpaired       bool
	pricing        *policy.Registry
	provider       providers.Provider
	full           *contracts.Contract
	schema         *contracts.Contract // rules stripped
	engine         *engine.Engine
	store          *store.Store
	mu             sync.Mutex
	outcomes       []caseOutcome
}

func (r *runner) runCase(ctx context.Context, c Case) {
	input := map[string]any{"text": c.Text}
	trusted := map[string]any{"source": map[string]any{
		"invoice_id": c.Truth.InvoiceID,
		"subtotal":   c.Truth.Subtotal,
		"tax":        c.Truth.Tax,
		"total":      c.Truth.Total,
		"currency":   c.Truth.Currency,
	}}
	prompt := engine.BuildPrompt(r.full, input, "")

	// ---- A, B, C share ONE provider call, so they are paired by construction:
	// the only difference between them is the validation applied to the same
	// model response.
	start := time.Now()
	resp, err := r.provider.Generate(ctx, providers.GenerateRequest{
		Model: r.model(), System: systemPrompt, Prompt: prompt,
		MaxTokens: r.full.Policy.MaxOutputTokens, ReasoningEffort: "none",
	})
	lat := time.Since(start).Milliseconds()

	outA := caseOutcome{Case: c.ID, Difficulty: c.Difficulty, Kind: c.Kind, Arm: "A", ExpectedTotal: c.Truth.Total}
	if err == nil {
		var parsedA any
		if v, derr := validation.DecodeStrict([]byte(resp.Text), 64*1024); derr == nil {
			parsedA = validation.Normalize(v)
		} else {
			parsedA = resp.Text // a raw pipeline releases whatever came back
		}
		outA.Released = true
		outA.Attempts = 1
		outA.LatencyMs = lat
		outA.CostMicrousd = resp.Usage.CostMicrousd
		outA.Correct = matches(parsedA, c.Truth)
		if m, ok := parsedA.(map[string]any); ok {
			if t, ok := m["total"].(int64); ok {
				outA.GotTotal = &t
			}
		}
		outA.ReleasedPreview = truncate(resp.Text, 160)
	} else {
		outA.Code = "provider_error"
	}
	r.record(outA)

	for _, arm := range []struct {
		name string
		c    *contracts.Contract
	}{{"B", r.schema}, {"C", r.full}} {
		out := caseOutcome{Case: c.ID, Difficulty: c.Difficulty, Kind: c.Kind, Arm: arm.name, ExpectedTotal: c.Truth.Total}
		if err != nil {
			out.Code = "provider_error"
			r.record(out)
			continue
		}
		vr := validation.ValidateOutput(arm.c, resp.Text, input, trusted)
		out.Attempts = 1
		out.LatencyMs = lat
		out.CostMicrousd = resp.Usage.CostMicrousd
		if vr.Passed() {
			out.Released = true
			out.Correct = matches(vr.Parsed, c.Truth)
			if m, ok := vr.Parsed.(map[string]any); ok {
				if t, ok := m["total"].(int64); ok {
					out.GotTotal = &t
				}
			}
		} else {
			out.Code = vr.Code
		}
		r.record(out)
	}

	// ---- D: full Ravaka Run (own calls, bounded recovery)
	runID := fmt.Sprintf("proof_%s_%d", c.ID, time.Now().UnixNano())
	policyJSON, _ := json.Marshal(r.full.Policy)
	inputJSON, _ := json.Marshal(input)
	trustedJSON, _ := json.Marshal(trusted)
	run := store.Run{
		ID: runID, OwnerID: "local", ContractID: r.full.ID, ContractVersion: r.full.Version,
		ContractHash: r.full.Hash, Mode: "live", Model: r.model(), Status: "queued",
		InputJSON: string(inputJSON), TrustedJSON: string(trustedJSON), PolicyJSON: string(policyJSON),
	}
	if err := r.store.CreateRun(run); err != nil {
		r.record(caseOutcome{Case: c.ID, Difficulty: c.Difficulty, Kind: c.Kind, Arm: "D", Code: "store_error"})
		return
	}
	start = time.Now()
	var prov providers.Provider = &firstReplay{first: resp, inner: r.provider}
	if r.unpaired {
		prov = r.provider
	}
	eng := engine.New(r.store, r.pricing, nil, prov)
	eng.SchemaInPrompt = r.schemaInPrompt
	eng.Execute(ctx, &run, r.full, input, trusted)
	// D's wall time includes the shared first call plus any recovery attempts.
	latD := lat + time.Since(start).Milliseconds()
	got, _ := r.store.GetRun(runID)
	attempts, _ := r.store.ListAttempts(runID)
	outD := caseOutcome{
		Case: c.ID, Difficulty: c.Difficulty, Kind: c.Kind, Arm: "D",
		Attempts: len(attempts), LatencyMs: latD, ExpectedTotal: c.Truth.Total,
	}
	var usage engine.UsageSummary
	if got.UsageJSON != nil {
		_ = json.Unmarshal([]byte(*got.UsageJSON), &usage)
	}
	outD.CostMicrousd = usage.CostMicrousd
	if got.Status == engine.StatusVerified && got.ResultJSON != nil {
		var parsed any
		if json.Unmarshal([]byte(*got.ResultJSON), &parsed) == nil {
			outD.Released = true
			outD.Correct = matches(parsed, c.Truth)
			if m, ok := parsed.(map[string]any); ok {
				if t, ok := m["total"].(float64); ok {
					v := int64(t)
					outD.GotTotal = &v
				}
			}
		}
	} else {
		outD.Code = got.Status
		if got.FailureJSON != nil {
			var f engine.Failure
			if json.Unmarshal([]byte(*got.FailureJSON), &f) == nil && f.Code != "" {
				outD.Code = f.Code
			}
		}
	}
	r.record(outD)
}

var systemPrompt = "You are a deterministic extraction component. Output must satisfy the contract."

func (r *runner) model() string { return r.modelID }

func (r *runner) record(o caseOutcome) {
	r.mu.Lock()
	r.outcomes = append(r.outcomes, o)
	r.mu.Unlock()
}

// --------------------------------------------------------------------- main

func main() {
	n := flag.Int("n", 20, "number of invoices")
	seed := flag.Int64("seed", 7, "dataset seed")
	mixSpec := flag.String("mix", "", "difficulty mix, e.g. \"easy:20,medium:30,hard:30,adversarial:20\" (default) or \"brutal:100\"")
	model := flag.String("model", "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast", "pinned model id")
	outDir := flag.String("out", "../artifacts/proof", "output directory")
	conc := flag.Int("concurrency", 4, "case concurrency")
	bootIters := flag.Int("bootstrap", 10000, "paired bootstrap iterations")
	bootSeed := flag.Int64("bootstrap-seed", 1234, "paired bootstrap seed")
	schemaInPrompt := flag.Bool("schema-in-prompt", false, "repeat the full output schema in the prompt (default: send it as response_format)")
	unpaired := flag.Bool("unpaired", false, "arm D makes its own first call instead of replaying arm A's response (for A/B of prompt shape)")
	reuse := flag.Bool("reuse", false, "recompute statistics from existing outcomes.json without calling the API")
	serverDB := flag.String("server-db", "", "path to a server sqlite database; when set the benchmark is persisted for GET /v1/benchmarks")
	benchDir := flag.String("benchmarks-dir", "../artifacts/benchmarks", "directory for the spec artifact layout (manifest, summary, csv, report)")
	configPath := flag.String("config", "../config/models.json", "pricing registry")
	contractPath := flag.String("contract", "../fixtures/contracts/invoice.extract.v1.json", "contract")
	flag.Parse()

	apiKey := os.Getenv("FIREWORKS_API_KEY")
	if apiKey == "" && !*reuse {
		fmt.Fprintln(os.Stderr, "FIREWORKS_API_KEY is required (or pass -reuse to recompute from recorded outcomes)")
		os.Exit(2)
	}
	if err := os.MkdirAll(*outDir, 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	pricing, err := policy.LoadRegistry(*configPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	rawContract, err := os.ReadFile(*contractPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	full, err := contracts.Parse(rawContract)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	// schema-only clone: same schema and policy, no business rules
	var doc map[string]any
	_ = json.Unmarshal(rawContract, &doc)
	doc["rules"] = []any{}
	schemaRaw, _ := json.Marshal(doc)
	schemaOnly, err := contracts.Parse(schemaRaw)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	st, err := store.Open(filepath.Join(*outDir, "proof.db"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer st.Close()

	live := providers.NewFireworks("https://api.fireworks.ai/inference/v1", apiKey, 60*time.Second)
	eng := engine.New(st, pricing, providers.NewFixture(), live)
	eng.SchemaInPrompt = *schemaInPrompt

	mix, err := parseMix(*mixSpec)
	if err != nil {
		fmt.Fprintln(os.Stderr, "mix:", err)
		os.Exit(2)
	}
	cases := genDataset(*seed, *n, mix)
	if b, err := json.MarshalIndent(cases, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(*outDir, "dataset.json"), b, 0o644)
	}

	r := &runner{provider: live, full: full, schema: schemaOnly, engine: eng, store: st,
		modelID: *model, pricing: pricing, schemaInPrompt: *schemaInPrompt, unpaired: *unpaired}
	fmt.Printf("proof: %d cases, seed %d, model %s, concurrency %d\n", *n, *seed, *model, *conc)

	start := time.Now()
	if *reuse {
		raw, err := os.ReadFile(filepath.Join(*outDir, "outcomes.json"))
		if err != nil {
			fmt.Fprintln(os.Stderr, "reuse:", err)
			os.Exit(1)
		}
		if err := json.Unmarshal(raw, &r.outcomes); err != nil {
			fmt.Fprintln(os.Stderr, "reuse:", err)
			os.Exit(1)
		}
		fmt.Printf("reuse: %d recorded outcomes (no API calls)\n", len(r.outcomes))
	} else {
		sem := make(chan struct{}, *conc)
		var wg sync.WaitGroup
		for _, c := range cases {
			wg.Add(1)
			sem <- struct{}{}
			go func(c Case) {
				defer wg.Done()
				defer func() { <-sem }()
				r.runCase(context.Background(), c)
			}(c)
		}
		wg.Wait()
	}

	stats := map[string]*armStats{"A": {Arm: "A"}, "B": {Arm: "B"}, "C": {Arm: "C"}, "D": {Arm: "D"}}
	// first-attempt correctness per case, from arm A (raw)
	rawCorrect := map[string]bool{}
	for _, o := range r.outcomes {
		if o.Arm == "A" {
			rawCorrect[o.Case] = o.Released && o.Correct
		}
	}
	for _, o := range r.outcomes {
		a := stats[o.Arm]
		a.Cases++
		if o.Difficulty == "adversarial" {
			a.AdversarialCases++
		} else {
			a.ConsistentCases++
		}
		if o.Difficulty != "adversarial" && o.Released && o.Correct {
			a.ConsistentCorrect++
		}
		a.Attempts += o.Attempts
		a.LatencyMs = append(a.LatencyMs, o.LatencyMs)
		if o.CostMicrousd != nil {
			a.CostMicrousd += *o.CostMicrousd
		} else {
			a.CostUnknown++
		}
		switch {
		case o.Released && o.Correct:
			a.CorrectReleased++
		case o.Released && !o.Correct:
			a.IncorrectReleased++
		default:
			a.ControlledFailure++
			if o.Difficulty == "adversarial" {
				// an inconsistent invoice must be escalated, not released
				a.AdversarialEscalated++
			} else if rawCorrect[o.Case] {
				a.FalseRejection++
			}
		}
	}
	for _, a := range stats {
		a.finalize()
	}

	// Paired comparisons against arm A over the same cases.
	paired := pairedComparisons(r.outcomes, *bootIters, *bootSeed)
	datasetBytes, _ := json.Marshal(cases)
	dsHash := sha256Hex(string(datasetBytes))

	summary := map[string]any{
		"generated_at":   time.Now().UTC().Format(time.RFC3339),
		"model":          *model,
		"seed":           *seed,
		"cases":          *n,
		"dataset_sha256": dsHash,
		"elapsed_s":      time.Since(start).Seconds(),
		"arms":           []*armStats{stats["A"], stats["B"], stats["C"], stats["D"]},
		"paired_vs_raw":  paired,
	}
	if b, err := json.MarshalIndent(summary, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(*outDir, "summary.json"), b, 0o644)
	}
	if b, err := json.MarshalIndent(r.outcomes, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(*outDir, "outcomes.json"), b, 0o644)
	}

	// Spec §11: manifest, summary JSON, CSV and Markdown report under
	// artifacts/benchmarks/<id>/, and optionally persisted for the API.
	benchID := "bench_" + time.Now().UTC().Format("20060102T150405Z")
	if err := writeBenchmarkArtifacts(*benchDir, benchID, *model, *seed, *n, dsHash, stats, paired, r.outcomes); err != nil {
		fmt.Fprintln(os.Stderr, "benchmark artifacts:", err)
	} else {
		fmt.Printf("benchmark artifacts: %s\n", filepath.Join(*benchDir, benchID))
	}
	if *serverDB != "" {
		if err := persistBenchmark(*serverDB, benchID, *model, *seed, *n, dsHash, summary, r.outcomes); err != nil {
			fmt.Fprintln(os.Stderr, "persist benchmark:", err)
			os.Exit(1)
		}
		fmt.Printf("persisted benchmark %s into %s (GET /v1/benchmarks)\n", benchID, *serverDB)
	}

	fmt.Printf("\n%-34s %5s %8s %10s %8s %8s %8s %9s %10s\n",
		"arm", "n", "correct", "incorrect", "ctl.fail", "false-rej", "attempts", "cost/corr", "p95 ms")
	names := map[string]string{
		"A": "A raw model output",
		"B": "B schema only",
		"C": "C contract (no recovery)",
		"D": "D full Ravaka Run",
	}
	for _, k := range rangeString("ABCD") {
		a := stats[k]
		cpc := "—"
		if a.CostPerCorrectMicrousd != nil {
			cpc = policy.USD(*a.CostPerCorrectMicrousd)
		}
		fmt.Printf("%-34s %5d %8d %10d %8d %8d %8d %9s %10d\n",
			names[k], a.Cases, a.CorrectReleased, a.IncorrectReleased, a.ControlledFailure,
			a.FalseRejection, a.Attempts, cpc, a.P95Ms)
	}
	fmt.Printf("\npaired vs A (raw), 95%% bootstrap CI over %d iterations:\n", *bootIters)
	for _, arm := range []string{"B", "C", "D"} {
		for _, metric := range []string{"invalid_release", "correct_release", "adversarial_escalated"} {
			p := paired[arm+"."+metric]
			fmt.Printf("  %s %-16s diff %+6.1f%%  CI [%+6.1f%%, %+6.1f%%]  McNemar p=%.4g  (b=%d c=%d)\n",
				arm, metric, p.Diff*100, p.CI95Low*100, p.CI95High*100, p.McNemarP, p.B, p.C)
		}
	}
	fmt.Printf("\ntotal cost: %s   elapsed: %.1fs\n",
		policy.USD(stats["A"].CostMicrousd+stats["B"].CostMicrousd+stats["C"].CostMicrousd+stats["D"].CostMicrousd),
		time.Since(start).Seconds())
	fmt.Printf("artifacts: %s\n", *outDir)
}

type pairedStat struct {
	Diff     float64 `json:"diff"`
	CI95Low  float64 `json:"ci95_low"`
	CI95High float64 `json:"ci95_high"`
	McNemarP float64 `json:"mcnemar_p"`
	B        int     `json:"discordant_a_only"`
	C        int     `json:"discordant_b_only"`
}

// pairedComparisons builds per-case indicator vectors per arm and compares
// each arm against arm A on two metrics: invalid release (released and wrong)
// and correct release (released and correct).
func pairedComparisons(outcomes []caseOutcome, iters int, seed int64) map[string]pairedStat {
	type flags struct{ invalid, correct float64 }
	difficultyOf := map[string]string{}
	byArm := map[string]map[string]flags{}
	order := []string{}
	for _, o := range outcomes {
		if byArm[o.Arm] == nil {
			byArm[o.Arm] = map[string]flags{}
		}
		difficultyOf[o.Case] = o.Difficulty
		if _, seen := byArm[o.Arm][o.Case]; !seen && o.Arm == "A" {
			order = append(order, o.Case)
		}
		f := flags{}
		if o.Released && !o.Correct {
			f.invalid = 1
		}
		if o.Released && o.Correct {
			f.correct = 1
		}
		byArm[o.Arm][o.Case] = f
	}
	sort.Strings(order)

	out := map[string]pairedStat{}
	diffSet := func(difficulties map[string]bool) []string {
		out := []string{}
		for _, c := range order {
			if difficulties[difficultyOf[c]] {
				out = append(out, c)
			}
		}
		return out
	}
	consistent := diffSet(map[string]bool{"easy": true, "medium": true, "hard": true, "brutal": true})
	adversarial := diffSet(map[string]bool{"adversarial": true})
	pickOn := func(arm string, cases []string, metric func(flags) float64) []float64 {
		v := make([]float64, 0, len(cases))
		for _, c := range cases {
			v = append(v, metric(byArm[arm][c]))
		}
		return v
	}
	specs := map[string]struct {
		cases  []string
		metric func(flags) float64
	}{
		"invalid_release": {order, func(f flags) float64 { return f.invalid }},
		"correct_release": {consistent, func(f flags) float64 { return f.correct }},
		"adversarial_escalated": {adversarial, func(f flags) float64 {
			if f.invalid == 0 && f.correct == 0 {
				return 1
			}
			return 0
		}},
	}
	for _, arm := range []string{"B", "C", "D"} {
		for name, spec := range specs {
			a := pickOn("A", spec.cases, spec.metric)
			b := pickOn(arm, spec.cases, spec.metric)
			d := stats.BootstrapDiffCI(a, b, iters, seed)
			var discAOnly, discBOnly int
			for i := range a {
				if a[i] == 1 && b[i] == 0 {
					discAOnly++
				}
				if a[i] == 0 && b[i] == 1 {
					discBOnly++
				}
			}
			out[arm+"."+name] = pairedStat{
				Diff: d.Diff, CI95Low: d.CI95Low, CI95High: d.CI95High,
				McNemarP: stats.McNemarExact(discAOnly, discBOnly),
				B:        discAOnly, C: discBOnly,
			}
		}
	}
	return out
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func rangeString(s string) []string {
	out := make([]string, 0, len(s))
	for _, c := range s {
		out = append(out, string(c))
	}
	return out
}

func truncate(s string, n int) string {
	s = strings.ReplaceAll(s, "\n", " ")
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

// ------------------------------------------------------------ spec artifacts

func writeBenchmarkArtifacts(dir, id, model string, seed int64, n int, dsHash string,
	arms map[string]*armStats, paired map[string]pairedStat, outcomes []caseOutcome) error {
	dir = filepath.Join(dir, id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	manifest := map[string]any{
		"id": id, "created_at": time.Now().UTC().Format(time.RFC3339), "model": model,
		"seed": seed, "cases": n, "dataset_sha256": dsHash,
		"arms": []string{"A", "B", "C", "D"}, "bootstrap_iters": 10000, "bootstrap_seed": 1234,
		"ground_truth": "generator values (not the validator verdict)",
	}
	b, _ := json.MarshalIndent(manifest, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644); err != nil {
		return err
	}

	// outcomes.csv
	var csv strings.Builder
	csv.WriteString("case,difficulty,kind,arm,released,correct,attempts,code,latency_ms,cost_microusd,expected_total,got_total\n")
	for _, o := range outcomes {
		cost := ""
		if o.CostMicrousd != nil {
			cost = fmt.Sprint(*o.CostMicrousd)
		}
		got := ""
		if o.GotTotal != nil {
			got = fmt.Sprint(*o.GotTotal)
		}
		fmt.Fprintf(&csv, "%s,%s,%s,%s,%t,%t,%d,%s,%d,%s,%d,%s\n",
			o.Case, o.Difficulty, o.Kind, o.Arm, o.Released, o.Correct, o.Attempts,
			o.Code, o.LatencyMs, cost, o.ExpectedTotal, got)
	}
	if err := os.WriteFile(filepath.Join(dir, "outcomes.csv"), []byte(csv.String()), 0o644); err != nil {
		return err
	}

	// report.md
	var md strings.Builder
	fmt.Fprintf(&md, "# Benchmark %s\n\n", id)
	fmt.Fprintf(&md, "- model: `%s`\n- seed: %d\n- cases: %d\n- dataset sha256: `%s`\n\n", model, seed, n, dsHash)
	md.WriteString("## Arms\n\n| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |\n|---|---|---|---|---|---|---|\n")
	for _, k := range []string{"A", "B", "C", "D"} {
		a := arms[k]
		cpc := "—"
		if a.CostPerCorrectMicrousd != nil {
			cpc = policy.USD(*a.CostPerCorrectMicrousd)
		}
		fmt.Fprintf(&md, "| %s | %d/%d | %d/%d | %d/%d | %d | %s | %d ms |\n",
			k, a.ConsistentCorrect, a.ConsistentCases, a.IncorrectReleased, a.Cases,
			a.AdversarialEscalated, a.AdversarialCases, a.Attempts, cpc, a.P95Ms)
	}
	md.WriteString("\n## Paired vs A (raw)\n\n| comparison | diff | 95% CI | McNemar p | discordant |\n|---|---|---|---|---|\n")
	keys := make([]string, 0, len(paired))
	for k := range paired {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		p := paired[k]
		fmt.Fprintf(&md, "| %s | %+.1f%% | [%+.1f%%, %+.1f%%] | %.4g | %d / %d |\n",
			k, p.Diff*100, p.CI95Low*100, p.CI95High*100, p.McNemarP, p.B, p.C)
	}
	md.WriteString("\nA truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.\n")
	return os.WriteFile(filepath.Join(dir, "report.md"), []byte(md.String()), 0o644)
}

func persistBenchmark(dbPath, id, model string, seed int64, n int, dsHash string, summary any, outcomes []caseOutcome) error {
	st, err := store.Open(dbPath)
	if err != nil {
		return err
	}
	defer st.Close()
	manifest, _ := json.Marshal(map[string]any{"model": model, "seed": seed, "cases": n, "dataset_sha256": dsHash})
	sum, _ := json.Marshal(summary)
	now := time.Now().UTC().Format(time.RFC3339)
	if err := st.SaveBenchmark(store.Benchmark{
		ID: id, Manifest: string(manifest), Status: "complete", Summary: string(sum),
		StartedAt: now, FinishedAt: now,
	}); err != nil {
		return err
	}
	for _, o := range outcomes {
		gt, _ := json.Marshal(map[string]any{"expected_total": o.ExpectedTotal})
		mt, _ := json.Marshal(map[string]any{
			"released": o.Released, "correct": o.Correct, "attempts": o.Attempts,
			"code": o.Code, "latency_ms": o.LatencyMs, "cost_microusd": o.CostMicrousd,
		})
		if err := st.InsertBenchmarkCase(id, o.Case, o.Arm, 0, "", string(gt), string(mt)); err != nil {
			return err
		}
	}
	return nil
}
