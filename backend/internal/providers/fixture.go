package providers

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// FixtureStep is one scripted response for a scenario.
type FixtureStep struct {
	Text      string `json:"text,omitempty"`
	Err       string `json:"error,omitempty"` // "transient" | "terminal" | "timeout"
	ServedAs  string `json:"served_model,omitempty"`
	TokensIn  int64  `json:"input_tokens,omitempty"`
	TokensOut int64  `json:"output_tokens,omitempty"`
	// CostMicrousd simulates a provider-reported cost (used by the budget preset).
	CostMicrousd *int64 `json:"cost_microusd,omitempty"`
	// NoUsage simulates a provider that reports no token usage at all, so the
	// engine must keep the conservative reservation.
	NoUsage bool `json:"no_usage,omitempty"`
}

// Fixture is a deterministic provider. Every scenario has a scripted sequence;
// the last step repeats if the engine keeps calling. Calls are counted per
// scenario so tests can assert exactly how many provider dispatches happened.
type Fixture struct {
	mu        sync.Mutex
	sequences map[string][]FixtureStep
	cursor    map[string]int
	calls     int
}

func NewFixture() *Fixture {
	return &Fixture{
		sequences: map[string][]FixtureStep{},
		cursor:    map[string]int{},
	}
}

func (f *Fixture) Name() string { return "fixture" }

// LoadCases reads fixtures/cases/*.json and registers each case's sequence
// under both its case id and its contract id.
func (f *Fixture) LoadCases(dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return err
		}
		var c struct {
			ID         string        `json:"id"`
			ContractID string        `json:"contract_id"`
			Fixture    []FixtureStep `json:"fixture"`
		}
		if err := json.Unmarshal(raw, &c); err != nil {
			return fmt.Errorf("%s: %w", e.Name(), err)
		}
		if len(c.Fixture) == 0 {
			continue
		}
		f.mu.Lock()
		if c.ID != "" {
			f.sequences[c.ID] = c.Fixture
		}
		if c.ContractID != "" {
			if _, exists := f.sequences[c.ContractID]; !exists {
				f.sequences[c.ContractID] = c.Fixture
			}
		}
		f.mu.Unlock()
	}
	return nil
}

// Register adds a scripted sequence manually (used by tests).
func (f *Fixture) Register(scenario string, steps ...FixtureStep) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sequences[scenario] = steps
	f.cursor[scenario] = 0
}

// Calls returns how many provider dispatches happened across all scenarios.
func (f *Fixture) Calls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func (f *Fixture) Generate(ctx context.Context, req GenerateRequest) (GenerateResponse, error) {
	if err := ctx.Err(); err != nil {
		return GenerateResponse{}, &Error{Class: "provider_timeout", Retryable: false, Message: err.Error()}
	}
	key := req.Scenario
	f.mu.Lock()
	seq, ok := f.sequences[key]
	if !ok {
		f.mu.Unlock()
		return GenerateResponse{}, &Error{
			Class: "provider_terminal", Retryable: false,
			Message: fmt.Sprintf("fixture: no scenario %q", key),
		}
	}
	idx := f.cursor[key]
	if idx >= len(seq) {
		// wrap around: a scripted sequence repeats its story on the next run
		idx = 0
	}
	step := seq[idx]
	f.cursor[key] = idx + 1
	f.calls++
	f.mu.Unlock()

	switch step.Err {
	case "transient":
		return GenerateResponse{}, &Error{Class: "provider_transient", Retryable: true, Status: 503, Message: "scripted transient failure"}
	case "terminal":
		return GenerateResponse{}, &Error{Class: "provider_terminal", Retryable: false, Status: 400, Message: "scripted terminal failure"}
	case "timeout":
		return GenerateResponse{}, &Error{Class: "provider_timeout", Retryable: false, Message: "scripted timeout"}
	}

	if step.NoUsage {
		served := step.ServedAs
		if served == "" {
			served = req.Model
		}
		return GenerateResponse{Text: step.Text, ServedModel: served, Usage: Usage{}}, nil
	}
	in := step.TokensIn
	if in == 0 {
		in = int64(len(req.Prompt)/4) + 1
	}
	out := step.TokensOut
	if out == 0 {
		out = int64(len(step.Text)/4) + 1
	}
	served := step.ServedAs
	if served == "" {
		served = req.Model
	}
	return GenerateResponse{
		Text:        step.Text,
		ServedModel: served,
		Usage: Usage{
			InputTokens:  &in,
			OutputTokens: &out,
			CostMicrousd: step.CostMicrousd,
		},
	}, nil
}
