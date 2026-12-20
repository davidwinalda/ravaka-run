// Package api is the HTTP surface. It owns request validation, idempotency and
// the worker queue; it never contains contract logic.
package api

import (
	"context"
	"crypto/rand"
	_ "embed"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/davidwinalda/ravaka-run/backend/internal/config"
	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
	"github.com/davidwinalda/ravaka-run/backend/internal/validation"
)

const maxBodyBytes = 128 * 1024

type Server struct {
	cfg       config.Config
	store     *store.Store
	engine    *engine.Engine
	pricing   *policy.Registry
	contracts map[string]*contracts.Contract // key "id@version"
	queue     chan string
	now       func() time.Time

	mu      sync.Mutex
	cancels map[string]context.CancelFunc
}

// NewServer wires the API. contractList are already compiled and persisted.
func NewServer(cfg config.Config, st *store.Store, eng *engine.Engine, pricing *policy.Registry, contractList []*contracts.Contract) *Server {
	m := make(map[string]*contracts.Contract, len(contractList))
	for _, c := range contractList {
		m[c.Key()] = c
	}
	return &Server{
		cfg:       cfg,
		store:     st,
		engine:    eng,
		pricing:   pricing,
		contracts: m,
		queue:     make(chan string, cfg.MaxQueue),
		now:       time.Now,
		cancels:   map[string]context.CancelFunc{},
	}
}

// StartWorkers launches the bounded worker pool.
func (s *Server) StartWorkers(ctx context.Context) {
	n := s.cfg.MaxWorkers
	if n < 1 {
		n = 1
	}
	for i := 0; i < n; i++ {
		go func() {
			for {
				select {
				case <-ctx.Done():
					return
				case runID := <-s.queue:
					s.execute(ctx, runID)
				}
			}
		}()
	}
}

func (s *Server) execute(ctx context.Context, runID string) {
	run, err := s.store.GetRun(runID)
	if err != nil {
		return
	}
	if run.Status == "cancelled" {
		return
	}
	runCtx, cancel := context.WithCancel(ctx)
	s.mu.Lock()
	s.cancels[runID] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.cancels, runID)
		s.mu.Unlock()
		cancel()
	}()
	ctx = runCtx
	c, ok := s.contracts[fmt.Sprintf("%s@%d", run.ContractID, run.ContractVersion)]
	if !ok {
		_ = s.store.FinishRun(runID, engine.StatusFailed, nil,
			strPtr(`{"code":"contract_missing","message":"contract definition not loaded"}`), nil, 0)
		return
	}
	var input, trusted any
	_ = json.Unmarshal([]byte(run.InputJSON), &input)
	if run.TrustedJSON != "" {
		_ = json.Unmarshal([]byte(run.TrustedJSON), &trusted)
	}
	s.engine.Execute(ctx, run, c, input, trusted)
}

//go:embed llms.txt
var llmsText string

// handleLLMs serves the machine-readable API description (llms.txt convention)
// so an agent pointed at the server can read the whole contract in one file.
func (s *Server) handleLLMs(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.WriteString(w, llmsText)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /llms.txt", s.handleLLMs)
	mux.HandleFunc("GET /v1/models", s.auth(s.handleModels))
	mux.HandleFunc("GET /v1/contracts", s.auth(s.handleListContracts))
	mux.HandleFunc("POST /v1/contracts", s.auth(s.handleCreateContract))
	mux.HandleFunc("POST /v1/contracts/draft", s.auth(s.handleDraftContract))
	mux.HandleFunc("GET /v1/contracts/{id}/{version}", s.auth(s.handleGetContract))
	mux.HandleFunc("GET /v1/presets", s.auth(s.handlePresets))
	mux.HandleFunc("POST /v1/runs", s.auth(s.handleCreateRun))
	mux.HandleFunc("GET /v1/runs", s.auth(s.handleListRuns))
	mux.HandleFunc("GET /v1/runs/{id}", s.auth(s.handleGetRun))
	mux.HandleFunc("GET /v1/runs/{id}/attempts", s.auth(s.handleGetAttempts))
	mux.HandleFunc("POST /v1/runs/{id}/cancel", s.auth(s.handleCancelRun))
	mux.HandleFunc("GET /v1/benchmarks", s.auth(s.handleListBenchmarks))
	mux.HandleFunc("GET /v1/benchmarks/{id}", s.auth(s.handleGetBenchmark))
	mux.HandleFunc("GET /v1/metrics", s.auth(s.handleMetrics))
	mux.HandleFunc("GET /v1/insights/routing", s.auth(s.handleRoutingInsights))
	mux.HandleFunc("GET /v1/insights/rules", s.auth(s.handleRuleInsights))
	return mux
}

// ------------------------------------------------------------------ helpers

func (s *Server) auth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.RavakaAPIKey != "" {
			tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if tok != s.cfg.RavakaAPIKey {
				writeErr(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing or invalid application token", nil)
				return
			}
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, msg string, details any) {
	body := map[string]any{"error": map[string]any{"code": code, "message": msg}}
	if details != nil {
		body["error"].(map[string]any)["details"] = details
	}
	writeJSON(w, status, body)
}

func strPtr(s string) *string { return &s }

func newRunID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "run_" + hex.EncodeToString(b)
}

func (s *Server) owner(*http.Request) string { return "local" }

// ----------------------------------------------------------------- handlers

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	dbOK := s.store.DB().Ping() == nil
	status := http.StatusOK
	if !dbOK {
		status = http.StatusServiceUnavailable
	}
	writeJSON(w, status, map[string]any{
		"status": map[bool]string{true: "ok", false: "degraded"}[dbOK],
		"db":     map[bool]string{true: "ok", false: "unavailable"}[dbOK],
		"live":   s.cfg.EnableLive,
		"time":   s.now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleModels(w http.ResponseWriter, _ *http.Request) {
	ids := s.pricing.ModelIDs()
	sort.Strings(ids)
	models := make([]map[string]any, 0, len(ids)+1)
	for _, id := range ids {
		p := s.pricing.Models[id]
		models = append(models, map[string]any{
			"id": id, "provider": p.Provider, "label": p.Label,
			"pricing_status":           "known",
			"input_microusd_per_mtok":  p.InputMicrousdPerMtok,
			"output_microusd_per_mtok": p.OutputMicrousdPerMtok,
			"verified_at":              p.VerifiedAt, "source_url": p.SourceURL,
		})
	}
	models = append(models, map[string]any{
		"id": s.pricing.Auto.ID, "provider": s.pricing.Auto.Provider,
		"label": s.pricing.Auto.Label, "pricing_status": "unknown",
		"auto_candidates": s.pricing.Auto.AutoCandidates,
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"models": models,
		"pricing": map[string]any{
			"version": s.pricing.PricingVersion, "verified_at": s.pricing.VerifiedAt,
			"source_url": s.pricing.SourceURL,
		},
		"live_enabled":       s.cfg.EnableLive,
		"default_live_model": s.cfg.FireworksModel,
	})
}

func (s *Server) handleListContracts(w http.ResponseWriter, r *http.Request) {
	recs, err := s.store.ListContracts(s.owner(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	out := make([]map[string]any, 0, len(recs))
	for _, rec := range recs {
		out = append(out, map[string]any{
			"id": rec.ID, "version": rec.Version, "hash": rec.Hash, "created_at": rec.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"contracts": out})
}

func (s *Server) handleGetContract(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var version int
	if _, err := fmt.Sscanf(r.PathValue("version"), "%d", &version); err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "version must be an integer", nil)
		return
	}
	c, ok := s.contracts[fmt.Sprintf("%s@%d", id, version)]
	if !ok {
		writeErr(w, http.StatusNotFound, "NOT_FOUND", "contract not found", nil)
		return
	}
	out := map[string]any{
		"id": c.ID, "version": c.Version, "hash": c.Hash, "task": c.Task,
		"outputSchema": c.OutputSchema, "rules": c.Rules, "policy": c.Policy,
	}
	if c.MockAction != "" {
		out["mockAction"] = c.MockAction
	}
	if len(c.Context) > 0 {
		out["context"] = c.Context
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handlePresets(w http.ResponseWriter, _ *http.Request) {
	dir := filepath.Join(s.cfg.FixtureDir, "cases")
	entries, err := os.ReadDir(dir)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	type preset struct {
		ID              string `json:"id"`
		Label           string `json:"label,omitempty"`
		ContractID      string `json:"contract_id"`
		ContractVersion int    `json:"contract_version"`
		Input           any    `json:"input"`
		Trusted         any    `json:"trusted,omitempty"`
		Expected        any    `json:"expected,omitempty"`
	}
	var out []preset
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			continue
		}
		var p preset
		if json.Unmarshal(raw, &p) == nil && p.ID != "" {
			out = append(out, p)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"presets": out})
}

type createRunRequest struct {
	ContractID      string `json:"contract_id"`
	ContractVersion int    `json:"contract_version"`
	Input           any    `json:"input"`
	Trusted         any    `json:"trusted,omitempty"`
	Model           string `json:"model,omitempty"`
	Mode            string `json:"mode,omitempty"`
}

func (s *Server) handleCreateRun(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes+1))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "cannot read body", nil)
		return
	}
	if len(body) > maxBodyBytes {
		writeErr(w, http.StatusRequestEntityTooLarge, "TOO_LARGE", "request body exceeds 128 KiB", nil)
		return
	}
	if ct := r.Header.Get("Content-Type"); ct != "" && !strings.HasPrefix(ct, "application/json") {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "Content-Type must be application/json", nil)
		return
	}
	var req createRunRequest
	if err := json.Unmarshal(body, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "malformed JSON: "+err.Error(), nil)
		return
	}
	if req.ContractVersion == 0 {
		req.ContractVersion = 1
	}
	c, ok := s.contracts[fmt.Sprintf("%s@%d", req.ContractID, req.ContractVersion)]
	if !ok {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST",
			fmt.Sprintf("unknown contract %s@%d", req.ContractID, req.ContractVersion), nil)
		return
	}
	if req.Input == nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "input is required", nil)
		return
	}
	mode := req.Mode
	if mode == "" {
		mode = "fixture"
	}
	if mode != "fixture" && mode != "live" {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "mode must be fixture or live", nil)
		return
	}
	if mode == "live" && !s.cfg.EnableLive {
		writeErr(w, http.StatusServiceUnavailable, "LIVE_DISABLED", "live mode is disabled on this server", nil)
		return
	}
	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = s.cfg.FireworksModel
	}
	if mode == "live" {
		if _, _, _, err := s.pricing.Rate(model); err != nil && c.Policy.BudgetPolicy != policy.PolicyBestEffort {
			writeErr(w, http.StatusBadRequest, "INVALID_REQUEST",
				fmt.Sprintf("model %q has no known price for budget policy %q", model, c.Policy.BudgetPolicy), nil)
			return
		}
	}

	inputJSON, _ := json.Marshal(req.Input)
	trustedJSON := ""
	if req.Trusted != nil {
		b, _ := json.Marshal(req.Trusted)
		trustedJSON = string(b)
	}
	policyJSON, _ := json.Marshal(map[string]any{
		"policy": c.Policy, "pricing_version": s.pricing.PricingVersion,
		"pricing_verified_at": s.pricing.VerifiedAt,
	})

	owner := s.owner(r)
	runID := newRunID()
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey != "" {
		sum := sha256.Sum256(body)
		existing, created, err := s.store.ClaimIdempotency(owner, idemKey, hex.EncodeToString(sum[:]), runID)
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, http.StatusConflict, "IDEMPOTENCY_CONFLICT",
				"same Idempotency-Key used with a different request body", nil)
			return
		}
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
			return
		}
		if !created {
			run, err := s.store.GetRun(existing)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
				return
			}
			writeJSON(w, http.StatusOK, s.runView(run))
			return
		}
	}

	err = s.store.CreateRun(store.Run{
		ID: runID, OwnerID: owner, ContractID: c.ID, ContractVersion: c.Version,
		ContractHash: c.Hash, Mode: mode, Model: model, Status: "queued",
		InputJSON: string(inputJSON), TrustedJSON: trustedJSON, PolicyJSON: string(policyJSON),
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}

	select {
	case s.queue <- runID:
	default:
		_ = s.store.FinishRun(runID, engine.StatusFailed, nil,
			strPtr(`{"code":"queue_full","message":"server queue is full"}`), nil, 0)
		writeErr(w, http.StatusTooManyRequests, "QUEUE_FULL", "server queue is full, retry later", nil)
		return
	}

	run, _ := s.store.GetRun(runID)
	writeJSON(w, http.StatusAccepted, s.runView(run))
}

func (s *Server) runView(run *store.Run) map[string]any {
	attempts, _ := s.store.ListAttempts(run.ID)
	out := map[string]any{
		"id":               run.ID,
		"status":           run.Status,
		"contract_id":      run.ContractID,
		"contract_version": run.ContractVersion,
		"contract_hash":    run.ContractHash,
		"mode":             run.Mode,
		"model":            run.Model,
		"attempt_count":    len(attempts),
		"created_at":       run.CreatedAt,
	}
	out["result"] = rawOrNil(run.ResultJSON)
	out["failure"] = rawOrNil(run.FailureJSON)
	out["usage"] = rawOrNil(run.UsageJSON)
	if run.DurationMs != nil {
		out["duration_ms"] = *run.DurationMs
	} else {
		out["duration_ms"] = nil
	}
	if run.StartedAt != nil {
		out["started_at"] = *run.StartedAt
	}
	if run.FinishedAt != nil {
		out["finished_at"] = *run.FinishedAt
	}
	return out
}

func rawOrNil(s *string) any {
	if s == nil || *s == "" {
		return nil
	}
	var v any
	if json.Unmarshal([]byte(*s), &v) == nil {
		return v
	}
	return *s
}

func (s *Server) handleGetRun(w http.ResponseWriter, r *http.Request) {
	run, err := s.store.GetRun(r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "NOT_FOUND", "run not found", nil)
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	writeJSON(w, http.StatusOK, s.runView(run))
}

func (s *Server) handleListRuns(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		_, _ = fmt.Sscanf(v, "%d", &limit)
	}
	cursor := r.URL.Query().Get("cursor")
	runs, err := s.store.ListRuns(s.owner(r), limit, cursor)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	out := make([]map[string]any, 0, len(runs))
	for _, run := range runs {
		out = append(out, s.runView(run))
	}
	next := ""
	if len(runs) == limit && len(runs) > 0 {
		next = runs[len(runs)-1].CreatedAt
	}
	writeJSON(w, http.StatusOK, map[string]any{"runs": out, "next_cursor": next})
}

func (s *Server) handleGetAttempts(w http.ResponseWriter, r *http.Request) {
	runID := r.PathValue("id")
	if _, err := s.store.GetRun(runID); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "NOT_FOUND", "run not found", nil)
		return
	}
	attempts, err := s.store.ListAttempts(runID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	out := make([]map[string]any, 0, len(attempts))
	for _, a := range attempts {
		checks, _ := s.store.ListChecks(a.ID)
		checkViews := make([]map[string]any, 0, len(checks))
		for _, c := range checks {
			checkViews = append(checkViews, map[string]any{
				"rule_id": c.RuleID, "kind": c.Kind, "state": c.State, "message": c.Message,
			})
		}
		view := map[string]any{
			"attempt":              a.Ordinal,
			"provider":             a.Provider,
			"requested_model":      a.RequestedModel,
			"served_model":         deref(a.ServedModel),
			"status":               a.Status,
			"reservation_microusd": a.ReservationMicro,
			"cost_microusd":        a.CostMicro,
			"cost_status":          a.CostStatus,
			"latency_ms":           a.LatencyMs,
			"output_preview":       deref(a.OutputPreview),
			"provider_request_id":  deref(a.ProviderRequestID),
			"usage":                rawOrNil(a.UsageJSON),
			"checks":               checkViews,
			"decision":             deref(a.Decision),
		}
		out = append(out, view)
	}
	events, _ := s.store.ListEvents(runID)
	writeJSON(w, http.StatusOK, map[string]any{"attempts": out, "events": events})
}

func deref(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

func (s *Server) handleCreateContract(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 64*1024+1))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "cannot read body", nil)
		return
	}
	if len(body) > 64*1024 {
		writeErr(w, http.StatusRequestEntityTooLarge, "TOO_LARGE", "contract body exceeds 64 KiB", nil)
		return
	}
	c, err := contracts.Parse(body)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_CONTRACT", err.Error(), nil)
		return
	}
	key := c.Key()
	if existing, ok := s.contracts[key]; ok {
		if existing.Hash == c.Hash {
			writeJSON(w, http.StatusOK, map[string]any{
				"id": c.ID, "version": c.Version, "hash": c.Hash, "created": false,
			})
			return
		}
		writeErr(w, http.StatusConflict, "CONTRACT_CONFLICT",
			fmt.Sprintf("contract %s already exists with a different definition (hash %s)", key, existing.Hash), nil)
		return
	}
	if err := s.store.SaveContract(s.owner(r), c.ID, c.Version, c.Hash, string(c.Raw)); err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	s.mu.Lock()
	s.contracts[key] = c
	s.mu.Unlock()
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": c.ID, "version": c.Version, "hash": c.Hash, "created": true,
	})
}

const draftSystem = `You author Ravaka Run contracts. Reply with ONE JSON object and nothing else.
A contract is: {"id","version","task","outputSchema","rules","policy"}.
- id: dot.case, e.g. "customer.refund"
- outputSchema: JSON Schema object with additionalProperties:false and required fields
- rules: array of {"id","kind","class","expr","message"}
    kind "cel" or "authorization" (both use expr over output, input, trusted)
    kind "authorization" = permission rule: failing it blocks the run and is never retried
    class "consistency" = a document invariant (e.g. arithmetic); class "source" = fidelity to trusted facts
    kind "protected_facts" uses params {"field","tokens","forbid_extra"} instead of expr
- policy: {"maxAttempts":1-5,"maxDurationMs":1000-120000,"maxCostMicrousd":int,"maxOutputTokens":1-8192,"budgetPolicy":"strict"|"bounded_auto"|"best_effort","retryOn":["schema_invalid","rule_failed","provider_transient"]}
Prefer a small number of precise rules. Never invent fields that the model cannot produce.

CEL rules (strict subset — anything else fails to compile):
- operators: == != < <= > >= && || ! + - * / %
- string: size(s), s.matches('regex'), s.startsWith(), s.contains(), s.lowerAscii()
- lists: size(l), l.exists(x, ...), l.all(x, ...), l.filter(x, ...), l.map(x, ...), x in l
- has(output.field), int(x), string(x), double(x)
- NOT available: reduce, fold, sum(), lambdas as values, regex literals
- never aggregate a list of objects: keep rules to scalar comparisons and arithmetic
  (a ? b : c is fine)
- a rule expression must be a boolean.
- to verify a number against a record, compare it with trusted.* — do not re-derive it.
- ids: dot.case; rule ids: snake_case.`

func draftPrompt(description, feedback string) string {
	var b strings.Builder
	b.WriteString("Build a contract for this request:\n\n")
	b.WriteString(description)
	b.WriteString("\n\nRules of thumb:\n")
	b.WriteString("- If the task can be wrong numerically, add a consistency rule and a source rule.\n")
	b.WriteString("- If the task grants money, permission or a deployment, add an authorization rule.\n")
	b.WriteString("- If the task rewrites text, use a protected_facts rule.\n")
	b.WriteString("- Keep maxAttempts <= 3 and budgetPolicy strict unless told otherwise.\n")
	if feedback != "" {
		b.WriteString("\nThe previous draft was rejected:\n")
		b.WriteString(feedback)
		low := strings.ToLower(feedback)
		if strings.Contains(low, "fold") || strings.Contains(low, "reduce") || strings.Contains(low, "sum") {
			b.WriteString("\nHint: CEL has no fold/reduce. To check a value against a record use " +
				"`output.X == trusted.X`, or a simple arithmetic rule over fields that exist in outputSchema.\n")
		}
		if strings.Contains(low, "undeclared reference to 'output.") || strings.Contains(low, "no such key") {
			b.WriteString("\nHint: a rule may only read fields declared in outputSchema, plus input and trusted.\n")
		}
		b.WriteString("\nReturn a corrected contract JSON object only.\n")
	}
	return b.String()
}

// handleDraftContract turns a plain-language request into a validated contract.
// It drafts with the model, then runs the draft through the same parser a
// submitted contract goes through, feeding rejections back for a bounded retry.
func (s *Server) handleDraftContract(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 16*1024))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "cannot read body", nil)
		return
	}
	var req struct {
		Description string `json:"description"`
		Mode        string `json:"mode"`
		Model       string `json:"model"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "malformed JSON", nil)
		return
	}
	req.Description = strings.TrimSpace(req.Description)
	if len(req.Description) < 8 {
		writeErr(w, http.StatusBadRequest, "INVALID_REQUEST", "describe what the contract should check", nil)
		return
	}
	mode := req.Mode
	if mode == "" {
		mode = "fixture"
	}
	var provider = s.engine.Fixture
	if mode == "live" {
		if !s.cfg.EnableLive || s.engine.Live == nil {
			writeErr(w, http.StatusServiceUnavailable, "LIVE_DISABLED", "live drafting is disabled on this server", nil)
			return
		}
		provider = s.engine.Live
	}
	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = s.cfg.FireworksModel
	}

	var problems []string
	for attempt := 1; attempt <= 3; attempt++ {
		ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
		resp, err := provider.Generate(ctx, providers.GenerateRequest{
			Model: model, System: draftSystem, Prompt: draftPrompt(req.Description, strings.Join(problems, "; ")),
			MaxTokens: 1200, ReasoningEffort: "none", Scenario: "contract.draft",
		})
		cancel()
		if err != nil {
			writeErr(w, http.StatusBadGateway, "PROVIDER_ERROR", err.Error(), nil)
			return
		}
		parsed, derr := validation.DecodeStrict([]byte(resp.Text), 64*1024)
		if derr != nil {
			problems = []string{"invalid JSON: " + derr.Error()}
			continue
		}
		raw, _ := json.Marshal(parsed)
		c, perr := contracts.Parse(raw)
		if perr != nil {
			problems = []string{perr.Error()}
			continue
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"valid": true, "attempts": attempt, "hash": c.Hash,
			"contract": json.RawMessage(c.Raw),
		})
		return
	}
	writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
		"valid": false, "problems": problems,
		"error": map[string]any{
			"code": "DRAFT_INVALID", "message": "the drafted contract did not pass validation",
			"hint": "describe the task more concretely, or write the contract by hand",
		},
	})
}

func (s *Server) handleCancelRun(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	run, err := s.store.GetRun(id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "NOT_FOUND", "run not found", nil)
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	changed, err := s.store.CancelRun(id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	if changed {
		s.mu.Lock()
		cancel := s.cancels[id]
		s.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		_ = s.store.AppendEvent(id, "run_cancelled", map[string]any{"requested": true})
	}
	run, _ = s.store.GetRun(id)
	view := s.runView(run)
	view["cancel_requested"] = changed
	writeJSON(w, http.StatusOK, view)
}

func (s *Server) handleListBenchmarks(w http.ResponseWriter, _ *http.Request) {
	list, err := s.store.ListBenchmarks()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, b := range list {
		out = append(out, map[string]any{
			"id": b.ID, "status": b.Status, "started_at": b.StartedAt, "finished_at": b.FinishedAt,
			"manifest": rawOrNil(&b.Manifest), "summary": rawOrNil(&b.Summary),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"benchmarks": out})
}

func (s *Server) handleGetBenchmark(w http.ResponseWriter, r *http.Request) {
	b, err := s.store.GetBenchmark(r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "NOT_FOUND", "benchmark not found", nil)
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	cases, _ := s.store.ListBenchmarkCases(b.ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"id": b.ID, "status": b.Status, "started_at": b.StartedAt, "finished_at": b.FinishedAt,
		"manifest": rawOrNil(&b.Manifest), "summary": rawOrNil(&b.Summary), "cases": cases,
	})
}

func (s *Server) handleRoutingInsights(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.store.RoutingInsights()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"routing": rows})
}

func (s *Server) handleRuleInsights(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.store.RuleInsights()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rules": rows})
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	m, err := s.store.Metrics(s.owner(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "INTERNAL", err.Error(), nil)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"total_runs": m.TotalRuns, "verified": m.Verified, "failed": m.Failed,
		"blocked": m.Blocked, "running": m.Running, "recovered": m.Recovered,
		"attempts": m.Attempts, "cost_known_microusd": m.CostKnownMicro,
		"cost_unknown_runs": m.CostUnknownRuns,
	})
}
