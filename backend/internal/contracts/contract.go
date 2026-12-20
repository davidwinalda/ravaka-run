// Package contracts loads, validates and compiles immutable execution
// contracts: a JSON Schema plus typed deterministic CEL rules and a policy.
package contracts

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"cel.dev/cel-go/cel"
	"github.com/santhosh-tekuri/jsonschema/v5"
)

const (
	maxExprLen    = 512
	celCostLimit  = 200_000
	maxRulesCount = 32
)

type Rule struct {
	ID      string         `json:"id"`
	Kind    string         `json:"kind,omitempty"`  // "" | "cel" | "authorization"
	Class   string         `json:"class,omitempty"` // "source" (extraction fidelity) | "consistency" (document invariant)
	Expr    string         `json:"expr,omitempty"`
	Message string         `json:"message,omitempty"`
	Params  map[string]any `json:"params,omitempty"`
}

// NeedsOutput reports whether a rule can only be evaluated once the model has
// answered. Rules that read only `trusted` or `input` can be checked before
// dispatch — and a failure there means no model call is needed at all.
func (r Rule) NeedsOutput() bool {
	if r.Kind == "protected_facts" {
		return true
	}
	return strings.Contains(r.Expr, "output")
}

// RuleClass returns "source" or "consistency" (default).
func (r Rule) RuleClass() string {
	if r.Class == "source" || r.Kind == "protected_facts" {
		return "source"
	}
	return "consistency"
}

type Policy struct {
	MaxAttempts     int      `json:"maxAttempts"`
	MaxDurationMs   int      `json:"maxDurationMs"`
	MaxCostMicrousd int64    `json:"maxCostMicrousd"`
	MaxOutputTokens int      `json:"maxOutputTokens"`
	RetryOn         []string `json:"retryOn"`
	FallbackModel   *string  `json:"fallbackModel"`
	// SchemaInPrompt repeats the full output schema inside the prompt instead of
	// relying on response_format json_schema. Constrained decoding can distort
	// content quality (Park et al., NeurIPS 2024; Tam et al., 2024), so this is
	// a per-contract choice.
	SchemaInPrompt *bool `json:"schemaInPrompt,omitempty"`
	// StopOnNoProgress (default true) stops retrying when two attempts produce
	// the same answer with the same failed rules — more retries then add no
	// information (Huang et al., 2023). Set false for fixtures that script
	// repeated identical failures on purpose.
	StopOnNoProgress *bool `json:"stopOnNoProgress,omitempty"`
	// Models is an explicit cascade: attempt 1 uses Models[0], attempt 2
	// Models[1], and the last entry repeats. Cheapest-first, escalate on failure
	// (FrugalGPT-style), bounded by maxAttempts.
	Models       []string `json:"models,omitempty"`
	BudgetPolicy string   `json:"budgetPolicy,omitempty"`
}

// Contract is the immutable, versioned definition. Compiled fields are
// derived and never serialised.
type Contract struct {
	ID           string          `json:"id"`
	Version      int             `json:"version"`
	Task         string          `json:"task"`
	OutputSchema json.RawMessage `json:"outputSchema"`
	Rules        []Rule          `json:"rules"`
	Policy       Policy          `json:"policy"`
	// MockAction names the dry-run authorization recorded when a run verifies
	// (e.g. "refund", "deploy_authorization"). Never a real external effect.
	MockAction string `json:"mockAction,omitempty"`
	// Context lists trusted paths the model may see as context (e.g.
	// "trusted.order"). Omitted paths stay server-side; for an extraction
	// contract trusted holds the answer key and must NOT be shared.
	Context []string `json:"context,omitempty"`

	Hash     string                 `json:"-"`
	Raw      []byte                 `json:"-"`
	Schema   *jsonschema.Schema     `json:"-"`
	Programs map[string]cel.Program `json:"-"`
}

func (c *Contract) Key() string { return fmt.Sprintf("%s@%d", c.ID, c.Version) }

// Parse decodes and compiles a contract definition. Invalid contracts are
// rejected here, before any model execution is possible.
func Parse(raw []byte) (*Contract, error) {
	var c Contract
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&c); err != nil {
		return nil, fmt.Errorf("decode contract: %w", err)
	}
	if strings.TrimSpace(c.ID) == "" {
		return nil, fmt.Errorf("contract id is required")
	}
	if c.Version < 1 {
		return nil, fmt.Errorf("contract version must be >= 1")
	}
	if strings.TrimSpace(c.Task) == "" {
		return nil, fmt.Errorf("contract task is required")
	}
	if len(c.OutputSchema) == 0 {
		return nil, fmt.Errorf("contract outputSchema is required")
	}
	if len(c.Rules) > maxRulesCount {
		return nil, fmt.Errorf("too many rules (max %d)", maxRulesCount)
	}

	sum := sha256.Sum256(raw)
	c.Hash = hex.EncodeToString(sum[:])
	c.Raw = append([]byte(nil), raw...)

	if err := c.compileSchema(); err != nil {
		return nil, err
	}
	if err := c.compileRules(); err != nil {
		return nil, err
	}
	if err := c.normalizePolicy(); err != nil {
		return nil, err
	}
	return &c, nil
}

func (c *Contract) compileSchema() error {
	comp := jsonschema.NewCompiler()
	comp.Draft = jsonschema.Draft2020
	url := fmt.Sprintf("contract://%s/%d/schema.json", c.ID, c.Version)
	if err := comp.AddResource(url, bytes.NewReader(c.OutputSchema)); err != nil {
		return fmt.Errorf("outputSchema: %w", err)
	}
	sch, err := comp.Compile(url)
	if err != nil {
		return fmt.Errorf("outputSchema does not compile: %w", err)
	}
	c.Schema = sch
	return nil
}

func (c *Contract) compileRules() error {
	c.Programs = map[string]cel.Program{}
	if len(c.Rules) == 0 {
		return nil
	}
	env, err := cel.NewEnv(
		cel.Variable("output", cel.DynType),
		cel.Variable("input", cel.DynType),
		cel.Variable("trusted", cel.DynType),
	)
	if err != nil {
		return fmt.Errorf("cel env: %w", err)
	}
	seen := map[string]bool{}
	for i, r := range c.Rules {
		if strings.TrimSpace(r.ID) == "" {
			return fmt.Errorf("rule %d: id is required", i)
		}
		if seen[r.ID] {
			return fmt.Errorf("duplicate rule id %q", r.ID)
		}
		seen[r.ID] = true
		kind := r.Kind
		if kind == "" {
			kind = "cel"
		}
		if kind == "protected_facts" {
			if _, err := r.Params["field"].(string); !err {
				return fmt.Errorf("rule %q: protected_facts requires params.field", r.ID)
			}
			continue // evaluated by the validation package
		}
		if kind != "cel" && kind != "authorization" {
			return fmt.Errorf("rule %q: unknown kind %q", r.ID, kind)
		}
		expr := strings.TrimSpace(r.Expr)
		if expr == "" {
			return fmt.Errorf("rule %q: expr is required", r.ID)
		}
		if len(expr) > maxExprLen {
			return fmt.Errorf("rule %q: expression too long (max %d)", r.ID, maxExprLen)
		}
		ast, iss := env.Compile(expr)
		if iss != nil && iss.Err() != nil {
			return fmt.Errorf("rule %q: %w", r.ID, iss.Err())
		}
		if ast.OutputType() != cel.BoolType {
			return fmt.Errorf("rule %q: expression must evaluate to bool, got %s", r.ID, ast.OutputType())
		}
		prg, err := env.Program(ast, cel.CostLimit(celCostLimit))
		if err != nil {
			return fmt.Errorf("rule %q: %w", r.ID, err)
		}
		c.Programs[r.ID] = prg
	}
	return nil
}

func (c *Contract) normalizePolicy() error {
	p := &c.Policy
	if p.MaxAttempts == 0 {
		p.MaxAttempts = 1
	}
	if p.MaxAttempts < 1 || p.MaxAttempts > 5 {
		return fmt.Errorf("policy.maxAttempts must be 1..5")
	}
	if p.MaxDurationMs == 0 {
		p.MaxDurationMs = 30_000
	}
	if p.MaxDurationMs < 100 || p.MaxDurationMs > 120_000 {
		return fmt.Errorf("policy.maxDurationMs must be 100..120000")
	}
	if p.MaxCostMicrousd < 0 {
		return fmt.Errorf("policy.maxCostMicrousd must be >= 0")
	}
	if p.MaxOutputTokens == 0 {
		p.MaxOutputTokens = 512
	}
	if p.MaxOutputTokens < 1 || p.MaxOutputTokens > 8192 {
		return fmt.Errorf("policy.maxOutputTokens must be 1..8192")
	}
	for _, m := range p.Models {
		if strings.TrimSpace(m) == "" {
			return fmt.Errorf("policy.models entries must be non-empty")
		}
	}
	if len(p.Models) > 0 && p.MaxAttempts < len(p.Models) {
		p.MaxAttempts = len(p.Models)
	}
	if len(p.RetryOn) == 0 {
		p.RetryOn = []string{"schema_invalid", "rule_failed", "provider_transient"}
	}
	switch p.BudgetPolicy {
	case "":
		p.BudgetPolicy = "strict"
	case "strict", "bounded_auto", "best_effort":
	default:
		return fmt.Errorf("policy.budgetPolicy must be strict, bounded_auto or best_effort")
	}
	return nil
}

func (c *Contract) Retryable(code string) bool {
	for _, r := range c.Policy.RetryOn {
		if r == code {
			return true
		}
	}
	return false
}

// LoadDir loads every *.json contract in a directory.
func LoadDir(dir string) ([]*Contract, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var out []*Contract
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, err
		}
		c, err := Parse(raw)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", e.Name(), err)
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key() < out[j].Key() })
	return out, nil
}
