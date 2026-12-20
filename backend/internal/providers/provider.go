// Package providers abstracts the model call. Two implementations exist: a
// deterministic fixture provider (offline, used by tests and demos) and the
// Fireworks/Nexus OpenAI-compatible adapter (live).
package providers

import (
	"context"
	"encoding/json"
	"fmt"
)

type GenerateRequest struct {
	Model       string  `json:"model"`
	System      string  `json:"system"`
	Prompt      string  `json:"prompt"`
	MaxTokens   int     `json:"max_tokens"`
	Temperature float64 `json:"temperature"`
	// ReasoningEffort is sent to providers that support it ("none" keeps a
	// routed reasoning model from spending tokens thinking on a small JSON answer).
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	// ResponseSchema, when set, is sent as response_format json_schema so the
	// provider enforces the shape during generation (cheaper than repeating the
	// whole schema in the prompt).
	ResponseSchema json.RawMessage `json:"response_schema,omitempty"`
	// Scenario selects a fixture sequence. Live providers ignore it.
	Scenario string `json:"scenario,omitempty"`
}

type Usage struct {
	InputTokens  *int64          `json:"input_tokens"`
	OutputTokens *int64          `json:"output_tokens"`
	CostMicrousd *int64          `json:"cost_microusd"`
	Raw          json.RawMessage `json:"raw,omitempty"`
}

type GenerateResponse struct {
	Text              string `json:"text"`
	ServedModel       string `json:"served_model"`
	ProviderRequestID string `json:"provider_request_id,omitempty"`
	Usage             Usage  `json:"usage"`
	LatencyMs         int64  `json:"latency_ms"`
}

// Error is a classified provider failure.
type Error struct {
	Class     string // provider_transient | provider_rate_limited | provider_terminal | provider_timeout
	Retryable bool
	Status    int
	Message   string
}

func (e *Error) Error() string {
	if e.Status > 0 {
		return fmt.Sprintf("%s (%d): %s", e.Class, e.Status, e.Message)
	}
	return fmt.Sprintf("%s: %s", e.Class, e.Message)
}

type Provider interface {
	Name() string
	Generate(ctx context.Context, req GenerateRequest) (GenerateResponse, error)
}
