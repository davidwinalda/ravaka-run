package validation

import (
	"fmt"
	"strings"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
)

const (
	StatePassed       = "passed"
	StateFailed       = "failed"
	StateNotEvaluated = "not_evaluated"

	CodeSchemaInvalid = "schema_invalid"
	CodeRuleFailed    = "rule_failed"
)

const maxOutputBytes = 64 * 1024

// Check is one deterministic check outcome, stored as evidence.
type Check struct {
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	State   string `json:"state"`
	Message string `json:"message,omitempty"`
}

// Result is the outcome of validating one candidate output.
type Result struct {
	Checks        []Check
	Parsed        any
	Code          string   // "" when everything passed
	Message       string   //
	FailedRuleIDs []string //
}

func (r Result) Passed() bool { return r.Code == "" }

// FailedKinds returns the set of rule kinds that produced a failed check.
func (r Result) FailedKinds() map[string]bool {
	out := map[string]bool{}
	for _, ch := range r.Checks {
		if ch.State == StateFailed {
			out[ch.Kind] = true
		}
	}
	return out
}

// FailedKind reports whether a rule of this kind failed.
func (r Result) FailedKind(kind string) bool { return r.FailedKinds()[kind] }

// Preflight evaluates the rules that do not depend on the model's answer
// (authorization over trusted facts, ledger consistency, input checks). A
// failure here means the run can be decided without spending a model call.
func Preflight(c *contracts.Contract, input, trusted any) []Check {
	vars := map[string]any{
		"input":   Normalize(cloneAny(input)),
		"trusted": Normalize(cloneAny(trusted)),
	}
	var failed []Check
	for _, rule := range c.Rules {
		if rule.NeedsOutput() {
			continue
		}
		kind := rule.Kind
		if kind == "" {
			kind = "cel"
		}
		if kind == "protected_facts" {
			continue
		}
		prg, ok := c.Programs[rule.ID]
		if !ok {
			continue
		}
		out, _, err := prg.Eval(vars)
		if err != nil {
			failed = append(failed, Check{ID: rule.ID, Kind: kind, State: StateFailed,
				Message: fmt.Sprintf("%s (%v)", rule.Message, err)})
			continue
		}
		if b, ok := out.Value().(bool); !ok || !b {
			msg := rule.Message
			if msg == "" {
				msg = "rule failed"
			}
			failed = append(failed, Check{ID: rule.ID, Kind: kind, State: StateFailed, Message: msg})
		}
	}
	return failed
}

// ValidateOutput runs the contract against a candidate output: strict JSON
// parse, JSON Schema, then CEL rules. Schema failure skips CEL evaluation and
// records those rules as not_evaluated.
func ValidateOutput(c *contracts.Contract, rawText string, input, trusted any) Result {
	res := Result{}

	parsed, err := DecodeStrict([]byte(rawText), maxOutputBytes)
	if err != nil {
		res.Checks = append(res.Checks, Check{
			ID: "schema", Kind: "schema", State: StateFailed, Message: err.Error(),
		})
		res.Checks = append(res.Checks, notEvaluatedRules(c)...)
		res.Code = CodeSchemaInvalid
		res.Message = err.Error()
		return res
	}
	doc := Normalize(parsed)
	res.Parsed = doc

	if err := c.Schema.Validate(doc); err != nil {
		msg := compactSchemaError(err)
		res.Checks = append(res.Checks, Check{
			ID: "schema", Kind: "schema", State: StateFailed, Message: msg,
		})
		res.Checks = append(res.Checks, notEvaluatedRules(c)...)
		res.Code = CodeSchemaInvalid
		res.Message = msg
		return res
	}
	res.Checks = append(res.Checks, Check{ID: "schema", Kind: "schema", State: StatePassed})

	vars := map[string]any{
		"output":  doc,
		"input":   Normalize(cloneAny(input)),
		"trusted": Normalize(cloneAny(trusted)),
	}

	for _, rule := range c.Rules {
		kind := rule.Kind
		if kind == "" {
			kind = "cel"
		}
		switch kind {
		case "protected_facts":
			ok, msg := evalProtectedFacts(rule.Params, doc, vars)
			if ok {
				res.Checks = append(res.Checks, Check{ID: rule.ID, Kind: kind, State: StatePassed})
			} else {
				res.Checks = append(res.Checks, Check{ID: rule.ID, Kind: kind, State: StateFailed, Message: msg})
				res.FailedRuleIDs = append(res.FailedRuleIDs, rule.ID)
			}
			continue
		case "cel", "authorization":
		default:
			res.Checks = append(res.Checks, Check{
				ID: rule.ID, Kind: kind, State: StateNotEvaluated, Message: "unknown rule kind",
			})
			continue
		}

		prg, ok := c.Programs[rule.ID]
		if !ok {
			res.Checks = append(res.Checks, Check{
				ID: rule.ID, Kind: kind, State: StateFailed, Message: "rule program missing",
			})
			res.FailedRuleIDs = append(res.FailedRuleIDs, rule.ID)
			continue
		}
		out, _, evalErr := prg.Eval(vars)
		if evalErr != nil {
			msg := rule.Message
			if msg == "" {
				msg = "rule could not be evaluated"
			}
			res.Checks = append(res.Checks, Check{
				ID: rule.ID, Kind: kind, State: StateFailed,
				Message: fmt.Sprintf("%s (%v)", msg, evalErr),
			})
			res.FailedRuleIDs = append(res.FailedRuleIDs, rule.ID)
			continue
		}
		b, ok := out.Value().(bool)
		if !ok || !b {
			msg := rule.Message
			if msg == "" {
				msg = "rule failed"
			}
			res.Checks = append(res.Checks, Check{
				ID: rule.ID, Kind: kind, State: StateFailed, Message: msg,
			})
			res.FailedRuleIDs = append(res.FailedRuleIDs, rule.ID)
			continue
		}
		res.Checks = append(res.Checks, Check{ID: rule.ID, Kind: kind, State: StatePassed})
	}

	if len(res.FailedRuleIDs) > 0 {
		res.Code = CodeRuleFailed
		res.Message = fmt.Sprintf("%d rule(s) failed: %v", len(res.FailedRuleIDs), res.FailedRuleIDs)
	}
	return res
}

func notEvaluatedRules(c *contracts.Contract) []Check {
	out := make([]Check, 0, len(c.Rules))
	for _, r := range c.Rules {
		kind := r.Kind
		if kind == "" {
			kind = "cel"
		}
		out = append(out, Check{
			ID: r.ID, Kind: kind, State: StateNotEvaluated,
			Message: "skipped: schema invalid",
		})
	}
	return out
}

func compactSchemaError(err error) string {
	s := strings.Join(strings.Fields(err.Error()), " ")
	if len(s) > 400 {
		s = s[:400] + "…"
	}
	return s
}

func cloneAny(v any) any {
	switch t := v.(type) {
	case map[string]any:
		m := make(map[string]any, len(t))
		for k, val := range t {
			m[k] = cloneAny(val)
		}
		return m
	case []any:
		a := make([]any, len(t))
		for i, val := range t {
			a[i] = cloneAny(val)
		}
		return a
	default:
		return v
	}
}
