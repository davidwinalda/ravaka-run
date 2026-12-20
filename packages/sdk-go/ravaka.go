// Package ravaka is the Go client for Ravaka Run: contract-based execution
// for AI operations. The same wire API as the TypeScript and Python SDKs.
//
//	client := ravaka.New("http://localhost:8080", "")
//	run, err := client.Run(ctx, ravaka.Request{
//	    ContractID: "invoice.extract", ContractVersion: 1,
//	    Input: map[string]any{"text": text},
//	    Trusted: map[string]any{"source": source},
//	}, ravaka.WithIdempotencyKey(ravaka.StepKey("job-1", 1)))
package ravaka

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// RunStatus values.
const (
	StatusQueued    = "queued"
	StatusRunning   = "running"
	StatusVerified  = "verified"
	StatusFailed    = "failed"
	StatusBlocked   = "blocked"
	StatusCancelled = "cancelled"
)

func isTerminal(status string) bool {
	switch status {
	case StatusVerified, StatusFailed, StatusBlocked, StatusCancelled:
		return true
	}
	return false
}

// Failure is the reason a run did not verify.
type Failure struct {
	Code          string   `json:"code"`
	Message       string   `json:"message"`
	FailedRuleIDs []string `json:"failed_rule_ids,omitempty"`
	Hint          string   `json:"hint,omitempty"`
}

// Usage is the reconciled cost of a run.
type Usage struct {
	InputTokens  *int64 `json:"input_tokens"`
	OutputTokens *int64 `json:"output_tokens"`
	CostMicrousd *int64 `json:"cost_microusd"`
	CostStatus   string `json:"cost_status"`
	Attempts     int    `json:"attempts"`
}

// Run is the result of submitting a contract. Result is non-nil only when
// Status is StatusVerified — check that first, or use Verified().
type Run struct {
	ID              string          `json:"id"`
	Status          string          `json:"status"`
	ContractID      string          `json:"contract_id"`
	ContractVersion int             `json:"contract_version"`
	ContractHash    string          `json:"contract_hash"`
	Mode            string          `json:"mode"`
	Model           string          `json:"model"`
	AttemptCount    int             `json:"attempt_count"`
	Result          json.RawMessage `json:"result"`
	Failure         *Failure        `json:"failure"`
	Usage           *Usage          `json:"usage"`
	DurationMs      *int64          `json:"duration_ms"`
	CreatedAt       string          `json:"created_at"`
}

// Verified reports whether the run produced a result that passed every check.
func (r *Run) Verified() bool { return r.Status == StatusVerified && len(r.Result) > 0 }

// DecodeResult unmarshals a verified result into v.
func (r *Run) DecodeResult(v any) error {
	if !r.Verified() {
		return fmt.Errorf("run %s is %s, not verified", r.ID, r.Status)
	}
	return json.Unmarshal(r.Result, v)
}

type Check struct {
	RuleID  string `json:"rule_id"`
	Kind    string `json:"kind"`
	State   string `json:"state"`
	Message string `json:"message,omitempty"`
}

type Attempt struct {
	Attempt             int     `json:"attempt"`
	Provider            string  `json:"provider"`
	RequestedModel      string  `json:"requested_model"`
	ServedModel         string  `json:"served_model"`
	Status              string  `json:"status"`
	ReservationMicrousd int64   `json:"reservation_microusd"`
	CostMicrousd        *int64  `json:"cost_microusd"`
	CostStatus          string  `json:"cost_status"`
	LatencyMs           *int64  `json:"latency_ms"`
	OutputPreview       string  `json:"output_preview"`
	Decision            string  `json:"decision"`
	Checks              []Check `json:"checks"`
}

type Event struct {
	Seq       int             `json:"seq"`
	Type      string          `json:"type"`
	Payload   json.RawMessage `json:"payload,omitempty"`
	CreatedAt string          `json:"created_at"`
}

type Trace struct {
	Attempts []Attempt `json:"attempts"`
	Events   []Event   `json:"events"`
}

// Request is a single-object run request.
type Request struct {
	ContractID      string `json:"contract_id"`
	ContractVersion int    `json:"contract_version,omitempty"`
	Input           any    `json:"input"`
	Trusted         any    `json:"trusted,omitempty"`
	Model           string `json:"model,omitempty"`
	Mode            string `json:"mode,omitempty"`
}

// Rule is one contract rule.
type Rule struct {
	ID      string         `json:"id"`
	Kind    string         `json:"kind,omitempty"`
	Class   string         `json:"class,omitempty"`
	Expr    string         `json:"expr,omitempty"`
	Message string         `json:"message,omitempty"`
	Params  map[string]any `json:"params,omitempty"`
}

// Policy bounds a run.
type Policy struct {
	MaxAttempts     int      `json:"maxAttempts,omitempty"`
	MaxDurationMs   int      `json:"maxDurationMs,omitempty"`
	MaxCostMicrousd int64    `json:"maxCostMicrousd,omitempty"`
	MaxOutputTokens int      `json:"maxOutputTokens,omitempty"`
	RetryOn         []string `json:"retryOn,omitempty"`
	FallbackModel   *string  `json:"fallbackModel,omitempty"`
	BudgetPolicy    string   `json:"budgetPolicy,omitempty"`
}

// Contract is a contract definition.
type Contract struct {
	ID           string          `json:"id"`
	Version      int             `json:"version"`
	Task         string          `json:"task"`
	OutputSchema json.RawMessage `json:"outputSchema"`
	Rules        []Rule          `json:"rules"`
	Policy       Policy          `json:"policy"`
	MockAction   string          `json:"mockAction,omitempty"`
	Context      []string        `json:"context,omitempty"`
}

// Error is a typed API error (HTTP status + server code + hint).
type Error struct {
	Status  int
	Code    string
	Message string
	Hint    string
	Body    any
}

func (e *Error) Error() string {
	if e.Hint != "" {
		return fmt.Sprintf("%s — %s", e.Message, e.Hint)
	}
	return e.Message
}

// TimeoutError means the run is still going on the server.
type TimeoutError struct {
	RunID     string
	TimeoutMs int
}

func (e *TimeoutError) Error() string {
	return fmt.Sprintf("run %s did not reach a terminal state within %dms — call WaitForRun(%q) or CancelRun(%q)",
		e.RunID, e.TimeoutMs, e.RunID, e.RunID)
}

// Client talks to a Ravaka Run server.
type Client struct {
	BaseURL    string
	APIKey     string
	HTTPClient *http.Client
	// PollInterval is the maximum poll interval (starts at 50ms and backs off).
	PollInterval time.Duration
	Timeout      time.Duration
}

// New returns a client. apiKey may be empty for a local server.
func New(baseURL, apiKey string) *Client {
	return &Client{
		BaseURL:      strings.TrimRight(baseURL, "/"),
		APIKey:       apiKey,
		HTTPClient:   &http.Client{Timeout: 120 * time.Second},
		PollInterval: 150 * time.Millisecond,
		Timeout:      60 * time.Second,
	}
}

// Option configures a call.
type Option func(*callOptions)

type callOptions struct {
	idempotencyKey string
	timeout        time.Duration
	onAttempt      func(runID string, attempts int)
}

// WithIdempotencyKey reuses a run: same key + same body returns the same run.
func WithIdempotencyKey(key string) Option {
	return func(o *callOptions) { o.idempotencyKey = key }
}

// WithTimeout bounds the client-side wait (the run keeps going on the server).
func WithTimeout(d time.Duration) Option { return func(o *callOptions) { o.timeout = d } }

// OnAttempt is called whenever the attempt count changes while waiting.
func OnAttempt(fn func(runID string, attempts int)) Option {
	return func(o *callOptions) { o.onAttempt = fn }
}

// StepKey builds a stable idempotency key for one logical step.
func StepKey(runID string, step any) string {
	return fmt.Sprintf("run:%s:step:%v", runID, step)
}

// FormatUSD renders micro-USD as a dollar string.
func FormatUSD(microusd *int64) string {
	if microusd == nil {
		return "—"
	}
	return fmt.Sprintf("$%d.%06d", *microusd/1_000_000, *microusd%1_000_000)
}

func (c *Client) do(ctx context.Context, method, path string, body any, headers map[string]string) ([]byte, error) {
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, rdr)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+c.APIKey)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, &Error{Status: 0, Code: "TRANSPORT",
			Message: fmt.Sprintf("cannot reach %s: %v", c.BaseURL, err),
			Hint:    "is the server running? try: cd backend && go run ./cmd/server"}
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode >= 400 {
		var env struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
				Hint    string `json:"hint"`
			} `json:"error"`
		}
		_ = json.Unmarshal(raw, &env)
		var parsed any
		_ = json.Unmarshal(raw, &parsed)
		code := env.Error.Code
		if code == "" {
			code = fmt.Sprintf("HTTP_%d", resp.StatusCode)
		}
		msg := env.Error.Message
		if msg == "" {
			msg = strings.TrimSpace(string(raw))
		}
		return nil, &Error{Status: resp.StatusCode, Code: code, Message: msg, Hint: env.Error.Hint, Body: parsed}
	}
	return raw, nil
}

// CreateRun submits a run and returns immediately (status queued).
func (c *Client) CreateRun(ctx context.Context, req Request, opts ...Option) (*Run, error) {
	o := callOptions{}
	for _, fn := range opts {
		fn(&o)
	}
	if req.ContractVersion == 0 {
		req.ContractVersion = 1
	}
	headers := map[string]string{}
	if o.idempotencyKey != "" {
		headers["Idempotency-Key"] = o.idempotencyKey
	}
	raw, err := c.do(ctx, http.MethodPost, "/v1/runs", req, headers)
	if err != nil {
		return nil, err
	}
	var run Run
	return &run, json.Unmarshal(raw, &run)
}

// GetRun reads a run.
func (c *Client) GetRun(ctx context.Context, id string) (*Run, error) {
	raw, err := c.do(ctx, http.MethodGet, "/v1/runs/"+id, nil, nil)
	if err != nil {
		return nil, err
	}
	var run Run
	return &run, json.Unmarshal(raw, &run)
}

// GetAttempts reads the evidence: attempts, checks and events.
func (c *Client) GetAttempts(ctx context.Context, id string) (*Trace, error) {
	raw, err := c.do(ctx, http.MethodGet, "/v1/runs/"+id+"/attempts", nil, nil)
	if err != nil {
		return nil, err
	}
	var t Trace
	return &t, json.Unmarshal(raw, &t)
}

// CancelRun asks the server to cancel a queued or running run.
func (c *Client) CancelRun(ctx context.Context, id string) (*Run, error) {
	raw, err := c.do(ctx, http.MethodPost, "/v1/runs/"+id+"/cancel", nil, nil)
	if err != nil {
		return nil, err
	}
	var run Run
	return &run, json.Unmarshal(raw, &run)
}

// WaitForRun polls until the run is terminal (50ms start, backing off).
func (c *Client) WaitForRun(ctx context.Context, id string, opts ...Option) (*Run, error) {
	o := callOptions{timeout: c.Timeout}
	for _, fn := range opts {
		fn(&o)
	}
	if o.timeout <= 0 {
		o.timeout = c.Timeout
	}
	maxInterval := c.PollInterval
	if maxInterval <= 0 {
		maxInterval = 150 * time.Millisecond
	}
	deadline := time.Now().Add(o.timeout)
	run, err := c.GetRun(ctx, id)
	if err != nil {
		return nil, err
	}
	last := run.AttemptCount
	interval := 50 * time.Millisecond
	if interval > maxInterval {
		interval = maxInterval
	}
	for !isTerminal(run.Status) {
		if time.Now().After(deadline) {
			return nil, &TimeoutError{RunID: id, TimeoutMs: int(o.timeout / time.Millisecond)}
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(interval):
		}
		run, err = c.GetRun(ctx, id)
		if err != nil {
			return nil, err
		}
		interval = time.Duration(float64(interval)*1.6) + time.Millisecond
		if interval > maxInterval {
			interval = maxInterval
		}
		if o.onAttempt != nil && run.AttemptCount != last {
			last = run.AttemptCount
			o.onAttempt(id, last)
		}
	}
	return run, nil
}

// Run submits a run and waits for its terminal state.
func (c *Client) Run(ctx context.Context, req Request, opts ...Option) (*Run, error) {
	created, err := c.CreateRun(ctx, req, opts...)
	if err != nil {
		return nil, err
	}
	if isTerminal(created.Status) {
		return created, nil
	}
	return c.WaitForRun(ctx, created.ID, opts...)
}

// CreateContract registers an immutable contract version (201 created / 200 same hash).
func (c *Client) CreateContract(ctx context.Context, contract Contract) (map[string]any, error) {
	raw, err := c.do(ctx, http.MethodPost, "/v1/contracts", contract, nil)
	if err != nil {
		return nil, err
	}
	var out map[string]any
	return out, json.Unmarshal(raw, &out)
}

// GetContract reads a contract definition.
func (c *Client) GetContract(ctx context.Context, id string, version int) (*Contract, error) {
	raw, err := c.do(ctx, http.MethodGet, fmt.Sprintf("/v1/contracts/%s/%d", id, version), nil, nil)
	if err != nil {
		return nil, err
	}
	var c2 Contract
	return &c2, json.Unmarshal(raw, &c2)
}

var explainWhy = map[string]string{
	"authorization_denied":  "a permission rule failed; retrying cannot grant permission",
	"budget_exceeded":       "the next attempt would have exceeded the budget, so it was never dispatched",
	"budget_policy_unknown": "the model's price is not known before dispatch, so a hard budget cannot be guaranteed",
	"source_inconsistent":   "the facts contradict each other; retrying cannot resolve it",
	"rule_failed":           "the answer never satisfied the contract within the attempt limit",
	"schema_invalid":        "the answer was not valid JSON in the expected shape",
	"provider_transient":    "the provider failed transiently and the retries were exhausted",
	"deadline_exceeded":     "the run ran out of its time budget",
	"cancelled":             "the run was cancelled by request",
}

// Explain returns one sentence for logs or a UI.
func Explain(run *Run) string {
	if run.Status == StatusVerified {
		if run.AttemptCount > 1 {
			return fmt.Sprintf("verified after %d attempts (the earlier answer was rejected and corrected)", run.AttemptCount)
		}
		return "verified on the first attempt"
	}
	if run.Failure == nil {
		return run.Status
	}
	base := fmt.Sprintf("%s: %s", run.Status, run.Failure.Message)
	if len(run.Failure.FailedRuleIDs) > 0 {
		base += " [" + strings.Join(run.Failure.FailedRuleIDs, ", ") + "]"
	}
	if why, ok := explainWhy[run.Failure.Code]; ok {
		base += " — " + why
	}
	return base
}

// IsCode reports whether err is an API error with this code.
func IsCode(err error, code string) bool {
	var e *Error
	if errors.As(err, &e) {
		return e.Code == code
	}
	return false
}
