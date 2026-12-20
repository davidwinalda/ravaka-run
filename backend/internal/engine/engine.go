// Package engine executes one contract run: bounded attempts, pre-dispatch
// budget reservation, validation, recovery feedback and evidence.
package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
	"github.com/davidwinalda/ravaka-run/backend/internal/validation"
)

const (
	StatusVerified  = "verified"
	StatusFailed    = "failed"
	StatusBlocked   = "blocked"
	StatusCancelled = "cancelled"
)

type Engine struct {
	Store   *store.Store
	Pricing *policy.Registry
	Fixture providers.Provider
	Live    providers.Provider
	Now     func() time.Time
	// GlobalBudgetMicro caps total committed spend across all runs per UTC day
	// (0 = unlimited). It is the DEMO_GLOBAL_BUDGET_MICROUSD control.
	GlobalBudgetMicro int64
	// SchemaInPrompt repeats the full output schema inside the prompt. Off by
	// default: the schema travels as response_format json_schema, which the
	// provider enforces during generation (~150 fewer input tokens per call).
	SchemaInPrompt bool
}

func New(st *store.Store, pricing *policy.Registry, fixture, live providers.Provider) *Engine {
	return &Engine{Store: st, Pricing: pricing, Fixture: fixture, Live: live, Now: time.Now}
}

type Failure struct {
	Code          string   `json:"code"`
	Message       string   `json:"message"`
	FailedRuleIDs []string `json:"failed_rule_ids,omitempty"`
}

type UsageSummary struct {
	InputTokens  *int64 `json:"input_tokens"`
	OutputTokens *int64 `json:"output_tokens"`
	CostMicrousd *int64 `json:"cost_microusd"`
	CostStatus   string `json:"cost_status"`
	Attempts     int    `json:"attempts"`
}

// Execute runs the contract for a persisted run row. It never panics on model
// output and never returns an unverified result as verified.
func (e *Engine) Execute(ctx context.Context, run *store.Run, c *contracts.Contract, input, trusted any) {
	started := e.Now()
	_ = e.Store.MarkRunRunning(run.ID)
	_ = e.Store.AppendEvent(run.ID, "run_started", map[string]any{
		"contract": c.Key(), "mode": run.Mode, "model": run.Model,
	})

	deadline := started.Add(time.Duration(c.Policy.MaxDurationMs) * time.Millisecond)
	runCtx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()

	var provider providers.Provider
	if run.Mode == "live" {
		if e.Live == nil {
			e.finish(run, StatusFailed, nil, &Failure{
				Code: "live_unavailable", Message: "live mode is disabled: no provider configured",
			}, &UsageSummary{CostStatus: "unknown"}, started)
			return
		}
		provider = e.Live
	} else {
		provider = e.Fixture
	}

	// Pre-flight: rules that read only trusted/input are decided before any
	// model call. A failure here costs nothing — no dispatch, no tokens.
	if pre := validation.Preflight(c, input, trusted); len(pre) > 0 {
		ids := make([]string, 0, len(pre))
		msg := make([]string, 0, len(pre))
		auth := false
		consistencyOnly := true
		for _, ch := range pre {
			ids = append(ids, ch.ID)
			msg = append(msg, ch.Message)
			if ch.Kind == "authorization" {
				auth = true
			}
			if classOf(c, ch.ID) != "consistency" {
				consistencyOnly = false
			}
		}
		code := "rule_failed"
		status := StatusFailed
		if auth {
			code, status = "authorization_denied", StatusBlocked
		} else if consistencyOnly {
			code, status = "source_inconsistent", StatusFailed
		}
		f := &Failure{Code: code, Message: strings.Join(msg, "; "), FailedRuleIDs: ids}
		_ = e.Store.AppendEvent(run.ID, "preflight_failed", map[string]any{
			"code": code, "failed_rule_ids": ids, "model_called": false,
		})
		e.finish(run, status, nil, f, &UsageSummary{CostStatus: "unknown", Attempts: 0}, started)
		return
	}

	var feedback string
	var lastFailure *Failure
	// No-progress guard: if two attempts in a row produce the same answer with
	// the same failed rules, another retry is intrinsic self-correction with no
	// new information (Huang et al., 2023) — stop instead of paying for it.
	lastSignature := ""
	var totalIn, totalOut int64
	var totalCost int64
	costStatus := "unknown"
	costSeen := false
	attemptsUsed := 0

	for ordinal := 1; ordinal <= c.Policy.MaxAttempts; ordinal++ {
		if runCtx.Err() != nil {
			if ctx.Err() == context.Canceled {
				lastFailure = &Failure{Code: "cancelled", Message: "cancelled by request"}
			} else {
				lastFailure = &Failure{Code: "deadline_exceeded", Message: "run deadline exceeded before attempt " + fmt.Sprint(ordinal)}
			}
			break
		}
		model := run.Model
		if len(c.Policy.Models) > 0 {
			idx := ordinal - 1
			if idx >= len(c.Policy.Models) {
				idx = len(c.Policy.Models) - 1
			}
			model = c.Policy.Models[idx]
		} else if ordinal > 1 && c.Policy.FallbackModel != nil && strings.TrimSpace(*c.Policy.FallbackModel) != "" {
			model = *c.Policy.FallbackModel
		}

		schemaInPrompt := e.SchemaInPrompt
		if c.Policy.SchemaInPrompt != nil {
			schemaInPrompt = *c.Policy.SchemaInPrompt
		}
		prompt := BuildPromptWithContext(c, input, trusted, feedback, schemaInPrompt)
		promptHash := sha256Hex(prompt)

		// Conservative token upper bound: BPE tokens are never more than one
		// byte each, so len(prompt) + per-message overhead is a defensible
		// upper bound for the prompt; output is capped by policy.
		inMax := int64(len(prompt)) + 64
		outMax := int64(c.Policy.MaxOutputTokens)

		reservation, guaranteed, err := e.Pricing.Reserve(c.Policy.BudgetPolicy, model, inMax, outMax)
		if err != nil {
			code := "budget_policy_unknown"
			lastFailure = &Failure{Code: code, Message: err.Error()}
			_ = e.Store.AppendEvent(run.ID, "attempt_blocked", map[string]any{
				"ordinal": ordinal, "reason": err.Error(), "policy": c.Policy.BudgetPolicy, "model": model,
			})
			break
		}
		if !guaranteed {
			_ = e.Store.AppendEvent(run.ID, "budget_estimate_only", map[string]any{
				"ordinal": ordinal, "policy": c.Policy.BudgetPolicy, "model": model,
			})
		}

		attemptID, err := e.Store.ReserveAttemptWithCap(run.ID, ordinal, model, provider.Name(), promptHash,
			reservation, c.Policy.MaxCostMicrousd, e.GlobalBudgetMicro)
		if err != nil {
			if errors.Is(err, store.ErrGlobalBudgetExceeded) {
				lastFailure = &Failure{Code: "budget_exceeded", Message: err.Error()}
				_ = e.Store.AppendEvent(run.ID, "attempt_blocked", map[string]any{
					"ordinal": ordinal, "reason": "global_demo_budget_exceeded",
				})
			} else if errors.Is(err, store.ErrBudgetExceeded) {
				lastFailure = &Failure{Code: "budget_exceeded", Message: err.Error()}
				_ = e.Store.AppendEvent(run.ID, "attempt_blocked", map[string]any{
					"ordinal": ordinal, "reason": "budget_exceeded", "reservation_microusd": reservation,
				})
			} else {
				lastFailure = &Failure{Code: "internal_error", Message: err.Error()}
			}
			break
		}
		attemptsUsed = ordinal

		resp, callErr := provider.Generate(runCtx, providers.GenerateRequest{
			Model:           model,
			System:          "You are a deterministic extraction component. Output must satisfy the contract.",
			Prompt:          prompt,
			MaxTokens:       c.Policy.MaxOutputTokens,
			Temperature:     0,
			ReasoningEffort: "none",
			Scenario:        c.ID,
		})
		if callErr != nil {
			pe := &providers.Error{Class: "provider_transient", Retryable: true, Message: callErr.Error()}
			errors.As(callErr, &pe)
			decision := "fail"
			if ctx.Err() == context.Canceled {
				_ = e.Store.UpdateAttempt(store.Attempt{
					ID: attemptID, Status: "provider_error", CostStatus: "unknown", Decision: stringPtr("cancelled"),
				})
				lastFailure = &Failure{Code: "cancelled", Message: "cancelled by request"}
				break
			}
			retry := pe.Retryable && ordinal < c.Policy.MaxAttempts && c.Retryable("provider_transient") && runCtx.Err() == nil
			if retry {
				decision = "retry"
			}
			_ = e.Store.UpdateAttempt(store.Attempt{
				ID: attemptID, Status: "provider_error", CostStatus: "unknown", Decision: &decision,
			})
			_ = e.Store.AppendEvent(run.ID, "attempt_provider_error", map[string]any{
				"ordinal": ordinal, "class": pe.Class, "message": pe.Message, "decision": decision,
			})
			lastFailure = &Failure{Code: pe.Class, Message: pe.Message}
			if retry {
				feedback = "The previous call failed at the provider. Return the JSON object only."
				continue
			}
			break
		}

		// Reconcile cost: reported > estimated (exact rate) > unknown.
		var costMicro *int64
		status := "unknown"
		if resp.Usage.CostMicrousd != nil {
			costMicro = resp.Usage.CostMicrousd
			status = "reported"
		} else if resp.Usage.InputTokens != nil && resp.Usage.OutputTokens != nil {
			if est := e.Pricing.CostMicrousd(model, *resp.Usage.InputTokens, *resp.Usage.OutputTokens); est != nil {
				costMicro = est
				status = "estimated"
			}
		}
		if resp.Usage.InputTokens != nil {
			totalIn += *resp.Usage.InputTokens
		}
		if resp.Usage.OutputTokens != nil {
			totalOut += *resp.Usage.OutputTokens
		}
		if costMicro != nil {
			totalCost += *costMicro
			costSeen = true
			if status == "reported" {
				costStatus = "reported"
			} else if costStatus == "unknown" {
				costStatus = "estimated"
			}
		}

		// A reported cost above the reservation is a budget incident.
		if costMicro != nil && *costMicro > reservation {
			_ = e.Store.AppendEvent(run.ID, "budget_incident", map[string]any{
				"ordinal": ordinal, "reserved_microusd": reservation, "actual_microusd": *costMicro,
			})
		}

		usageJSON, _ := json.Marshal(resp.Usage)
		served := resp.ServedModel
		reqID := resp.ProviderRequestID
		preview := truncate(resp.Text, 600)
		latency := resp.LatencyMs

		vr := validation.ValidateOutput(c, resp.Text, input, trusted)
		checks := make([]store.CheckRecord, 0, len(vr.Checks))
		for _, ch := range vr.Checks {
			checks = append(checks, store.CheckRecord{
				AttemptID: attemptID, RuleID: ch.ID, Kind: ch.Kind, State: ch.State, Message: ch.Message,
			})
		}
		_ = e.Store.InsertChecks(attemptID, checks)

		decision := "accept"
		if !vr.Passed() {
			decision = "reject"
		}
		attemptStatus := "passed"
		if !vr.Passed() {
			attemptStatus = "rejected"
		}
		_ = e.Store.UpdateAttempt(store.Attempt{
			ID: attemptID, Status: attemptStatus, ServedModel: &served,
			OutputPreview: &preview, ProviderRequestID: &reqID, UsageJSON: stringPtr(string(usageJSON)),
			CostMicro: costMicro, CostStatus: status, LatencyMs: &latency, Decision: &decision,
		})
		_ = e.Store.AppendEvent(run.ID, "attempt_validated", map[string]any{
			"ordinal": ordinal, "status": attemptStatus, "code": vr.Code,
			"served_model": served, "decision": decision,
		})

		if vr.Passed() {
			resultJSON, _ := json.Marshal(vr.Parsed)
			raw := json.RawMessage(resultJSON)
			if c.MockAction != "" {
				// Dry-run authorization only. No external system is touched.
				if err := e.Store.RecordMockAction(c.MockAction, run.ID, string(resultJSON)); err == nil {
					_ = e.Store.AppendEvent(run.ID, "mock_action_authorized", map[string]any{
						"kind": c.MockAction, "dry_run": true,
					})
				}
			}
			usage := &UsageSummary{
				InputTokens: ptr(totalIn), OutputTokens: ptr(totalOut),
				CostMicrousd: ptrOrNil(totalCost, costSeen), CostStatus: costStatus, Attempts: attemptsUsed,
			}
			e.finish(run, StatusVerified, &raw, nil, usage, started)
			return
		}

		lastFailure = &Failure{Code: vr.Code, Message: vr.Message, FailedRuleIDs: vr.FailedRuleIDs}

		// Authorization failure is terminal: a model retry cannot grant
		// permission, so the run is blocked and never retried.
		if vr.FailedKind("authorization") {
			_ = e.Store.UpdateAttempt(store.Attempt{
				ID: attemptID, Status: attemptStatus, ServedModel: &served,
				OutputPreview: &preview, ProviderRequestID: &reqID, UsageJSON: stringPtr(string(usageJSON)),
				CostMicro: costMicro, CostStatus: status, LatencyMs: &latency, Decision: stringPtr("deny"),
			})
			lastFailure = &Failure{
				Code:          "authorization_denied",
				Message:       vr.Message,
				FailedRuleIDs: vr.FailedRuleIDs,
			}
			_ = e.Store.AppendEvent(run.ID, "attempt_blocked", map[string]any{
				"ordinal": ordinal, "reason": "authorization_denied", "failed_rule_ids": vr.FailedRuleIDs,
			})
			break
		}

		// Unrecoverable conflict: the extraction faithfully matches the trusted
		// source record, but the document violates one of its own invariants
		// (e.g. printed total != subtotal + tax). Retrying cannot fix the
		// document, so escalate for human review instead of burning attempts.
		if vr.Code == validation.CodeRuleFailed && inconsistentSource(c, vr.FailedRuleIDs) {
			_ = e.Store.UpdateAttempt(store.Attempt{
				ID: attemptID, Status: attemptStatus, ServedModel: &served,
				OutputPreview: &preview, ProviderRequestID: &reqID, UsageJSON: stringPtr(string(usageJSON)),
				CostMicro: costMicro, CostStatus: status, LatencyMs: &latency, Decision: stringPtr("escalate"),
			})
			lastFailure = &Failure{
				Code: "source_inconsistent",
				Message: "the facts supplied to the contract contradict each other (or the document does); " +
					"retrying cannot resolve it — human review required",
				FailedRuleIDs: vr.FailedRuleIDs,
			}
			_ = e.Store.AppendEvent(run.ID, "escalated_unrecoverable", map[string]any{
				"ordinal": ordinal, "failed_rule_ids": vr.FailedRuleIDs,
			})
			break
		}

		signature := strings.Join(sortedStrings(vr.FailedRuleIDs), ",") + "|" + sha256Hex(resp.Text)[:16]
		stopOnNoProgress := c.Policy.StopOnNoProgress == nil || *c.Policy.StopOnNoProgress
		noProgress := stopOnNoProgress && signature == lastSignature
		lastSignature = signature
		retry := c.Retryable(vr.Code) && ordinal < c.Policy.MaxAttempts && runCtx.Err() == nil && !noProgress
		if noProgress && ordinal < c.Policy.MaxAttempts {
			_ = e.Store.AppendEvent(run.ID, "retry_stopped_no_progress", map[string]any{
				"ordinal": ordinal, "failed_rule_ids": vr.FailedRuleIDs,
			})
		}
		if retry {
			_ = e.Store.UpdateAttempt(store.Attempt{
				ID: attemptID, Status: attemptStatus, ServedModel: &served,
				OutputPreview: &preview, ProviderRequestID: &reqID, UsageJSON: stringPtr(string(usageJSON)),
				CostMicro: costMicro, CostStatus: status, LatencyMs: &latency, Decision: stringPtr("retry"),
			})
			feedback = feedbackFor(c, vr, resp.Text, vr.Parsed)
			continue
		}
		break
	}

	if lastFailure == nil {
		lastFailure = &Failure{Code: "failed", Message: "run ended without a verified result"}
	}
	usage := &UsageSummary{
		InputTokens: ptr(totalIn), OutputTokens: ptr(totalOut),
		CostMicrousd: ptrOrNil(totalCost, costSeen), CostStatus: costStatus, Attempts: attemptsUsed,
	}
	status := StatusFailed
	switch lastFailure.Code {
	case "budget_exceeded", "budget_policy_unknown", "authorization_denied":
		status = StatusBlocked
	case "cancelled":
		status = StatusCancelled
	}
	e.finish(run, status, nil, lastFailure, usage, started)
}

func classOf(c *contracts.Contract, ruleID string) string {
	for _, r := range c.Rules {
		if r.ID == ruleID {
			return r.RuleClass()
		}
	}
	return "consistency"
}

// inconsistentSource reports whether every failed rule is a document-consistency
// rule and no source-fidelity rule failed. In that case the model read the
// document correctly and the document itself is inconsistent.
func inconsistentSource(c *contracts.Contract, failed []string) bool {
	if len(failed) == 0 {
		return false
	}
	class := map[string]string{}
	for _, r := range c.Rules {
		class[r.ID] = r.RuleClass()
	}
	for _, id := range failed {
		if class[id] != "consistency" {
			return false
		}
	}
	return true
}

func (e *Engine) finish(run *store.Run, status string, result *json.RawMessage, failure *Failure, usage *UsageSummary, started time.Time) {
	var resultStr, failureStr, usageStr *string
	if result != nil {
		s := string(*result)
		resultStr = &s
	}
	if failure != nil {
		b, _ := json.Marshal(failure)
		s := string(b)
		failureStr = &s
	}
	if usage != nil {
		b, _ := json.Marshal(usage)
		s := string(b)
		usageStr = &s
	}
	dur := e.Now().Sub(started).Milliseconds()
	_ = e.Store.FinishRun(run.ID, status, resultStr, failureStr, usageStr, dur)
	_ = e.Store.AppendEvent(run.ID, "run_finished", map[string]any{
		"status": status, "duration_ms": dur,
	})
}

// BuildPrompt assembles the prompt without trusted context (used by the
// benchmark, where trusted is the answer key and must stay hidden).
func BuildPrompt(c *contracts.Contract, input any, feedback string) string {
	return BuildPromptWithContext(c, input, nil, feedback, true)
}

// BuildPromptWithContext adds the trusted paths the contract declared in
// `context` (e.g. trusted.order) as read-only context for the model. Paths not
// listed are never shown.
func BuildPromptWithContext(c *contracts.Contract, input, trusted any, feedback string, schemaInPrompt bool) string {
	base := buildPromptText(c, input, feedback, schemaInPrompt)
	if len(c.Context) == 0 {
		return base
	}
	ctx := map[string]any{}
	if m, ok := trusted.(map[string]any); ok {
		for _, path := range c.Context {
			p := strings.TrimPrefix(path, "trusted.")
			if v, ok := m[p]; ok {
				ctx[p] = v
			}
		}
	}
	if len(ctx) == 0 {
		return base
	}
	var b strings.Builder
	b.WriteString(base)
	b.WriteString("\n\nCONTEXT (read-only facts from our system; do not change them):\n")
	b.WriteString(mustJSON(ctx))
	return b.String()
}

func buildPromptText(c *contracts.Contract, input any, feedback string, schemaInPrompt bool) string {
	var b strings.Builder
	b.WriteString("TASK: ")
	b.WriteString(c.Task)
	if schemaInPrompt {
		b.WriteString("\n\nOUTPUT SCHEMA:\n")
		b.Write(c.OutputSchema)
	} else {
		// The full schema travels as response_format json_schema (the provider
		// enforces the shape). The model still needs the field names, so send
		// just the required list — ~20 tokens instead of ~150.
		if req := requiredFields(c.OutputSchema); len(req) > 0 {
			b.WriteString("\n\nReturn one JSON object with exactly these fields: ")
			b.WriteString(strings.Join(req, ", "))
			b.WriteString(".")
		} else {
			b.WriteString("\n\nThe response format is enforced as a JSON schema by the provider.")
		}
	}
	b.WriteString("\n\nINPUT:\n")
	b.WriteString(mustJSON(input))
	if feedback != "" {
		b.WriteString("\n\nPREVIOUS ATTEMPT WAS REJECTED. Fix exactly these problems and return the full JSON object again:\n")
		b.WriteString(feedback)
	}
	b.WriteString("\n\nReturn one JSON object only.")
	return b.String()
}

// requiredFields reads the top-level "required" list from an output schema.
func requiredFields(schema json.RawMessage) []string {
	var doc struct {
		Required []string `json:"required"`
	}
	if err := json.Unmarshal(schema, &doc); err != nil {
		return nil
	}
	return doc.Required
}

var (
	reOutputField = regexp.MustCompile(`output\.([A-Za-z_][A-Za-z0-9_]*)`)
	reSumRule     = regexp.MustCompile(`^\s*output\.([A-Za-z_][A-Za-z0-9_]*)\s*==\s*output\.([A-Za-z_][A-Za-z0-9_]*)\s*\+\s*output\.([A-Za-z_][A-Za-z0-9_]*)\s*$`)
)

// derivedDiagnostics turns a failed rule into evidence the model did not have
// before: the values it returned for the fields the rule reads, and for a simple
// "A == B + C" rule the arithmetic it should have produced. Everything here is
// computed from the model's own answer — trusted values are never revealed.
func derivedDiagnostics(c *contracts.Contract, ruleID string, parsed any) string {
	out, _ := parsed.(map[string]any)
	for _, r := range c.Rules {
		if r.ID != ruleID || r.Expr == "" {
			continue
		}
		// simple sum rule: spell out the arithmetic
		if m := reSumRule.FindStringSubmatch(r.Expr); m != nil {
			lhs, a, b := m[1], m[2], m[3]
			av, aok := numeric(out, a)
			bv, bok := numeric(out, b)
			lv, lok := numeric(out, lhs)
			if aok && bok && lok {
				return fmt.Sprintf("%s + %s = %s, but you returned %s = %s", a, b, fmtInt(av+bv), lhs, fmtInt(lv))
			}
		}
		// otherwise: echo the values of the fields the rule reads
		var parts []string
		seen := map[string]bool{}
		for _, m := range reOutputField.FindAllStringSubmatch(r.Expr, -1) {
			f := m[1]
			if seen[f] {
				continue
			}
			seen[f] = true
			if v, ok := out[f]; ok {
				parts = append(parts, fmt.Sprintf("%s=%v", f, v))
			}
		}
		if len(parts) > 0 {
			return "you returned " + strings.Join(parts, ", ")
		}
	}
	return ""
}

func numeric(out map[string]any, field string) (int64, bool) {
	if out == nil {
		return 0, false
	}
	switch v := out[field].(type) {
	case int64:
		return v, true
	case int:
		return int64(v), true
	case float64:
		return int64(v), v == float64(int64(v))
	}
	return 0, false
}

func fmtInt(v int64) string { return strconv.FormatInt(v, 10) }

// feedbackFor builds the external feedback for a retry: which rules failed, why,
// the derived evidence (from the model's own answer), and what it returned.
// Trusted values are never included — the expected answer stays server-side.
func feedbackFor(c *contracts.Contract, vr validation.Result, previousOutput string, parsed any) string {
	var b strings.Builder
	if vr.Message != "" {
		b.WriteString("- ")
		b.WriteString(vr.Message)
		b.WriteString("\n")
	}
	for _, ch := range vr.Checks {
		if ch.State == validation.StateFailed {
			b.WriteString("- ")
			b.WriteString(ch.ID)
			b.WriteString(": ")
			b.WriteString(ch.Message)
			if diag := derivedDiagnostics(c, ch.ID, parsed); diag != "" {
				b.WriteString(" (")
				b.WriteString(diag)
				b.WriteString(")")
			}
			b.WriteString("\n")
		}
	}
	if previousOutput != "" {
		b.WriteString("You returned:\n")
		b.WriteString(truncate(previousOutput, 400))
	}
	return strings.TrimSpace(b.String())
}

func sortedStrings(in []string) []string {
	out := append([]string(nil), in...)
	sort.Strings(out)
	return out
}

func mustJSON(v any) string {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return "null"
	}
	return string(b)
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

func ptr[T any](v T) *T { return &v }
func ptrOrNil(v int64, ok bool) *int64 {
	if !ok {
		return nil
	}
	return &v
}
func stringPtr(s string) *string { return &s }
