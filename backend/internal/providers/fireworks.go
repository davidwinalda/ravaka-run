package providers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"
)

// Fireworks calls the Fireworks / Nexus OpenAI-compatible Chat Completions
// endpoint. It records the served model from the response rather than
// assuming the requested one (with model "auto" the router chooses).
type Fireworks struct {
	BaseURL string
	APIKey  string
	Client  *http.Client
}

func NewFireworks(baseURL, apiKey string, timeout time.Duration) *Fireworks {
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	return &Fireworks{
		BaseURL: strings.TrimRight(baseURL, "/"),
		APIKey:  apiKey,
		Client:  &http.Client{Timeout: timeout},
	}
}

func (f *Fireworks) Name() string { return "nexus" }

type fwMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type fwRequest struct {
	Model           string        `json:"model"`
	Messages        []fwMessage   `json:"messages"`
	MaxTokens       int           `json:"max_tokens,omitempty"`
	Temperature     float64       `json:"temperature,omitempty"`
	ReasoningEffort string        `json:"reasoning_effort,omitempty"`
	ResponseFormat  *fwRespFormat `json:"response_format,omitempty"`
}

type fwRespFormat struct {
	Type       string `json:"type"`
	JSONSchema *struct {
		Name   string          `json:"name"`
		Schema json.RawMessage `json:"schema"`
	} `json:"json_schema,omitempty"`
}

type fwResponse struct {
	ID      string `json:"id"`
	Model   string `json:"model"`
	Choices []struct {
		FinishReason string `json:"finish_reason"`
		Message      struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens     int64    `json:"prompt_tokens"`
		CompletionTokens int64    `json:"completion_tokens"`
		TotalTokens      int64    `json:"total_tokens"`
		Cost             *float64 `json:"cost"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
		Type    string `json:"type"`
	} `json:"error"`
}

func (f *Fireworks) Generate(ctx context.Context, req GenerateRequest) (GenerateResponse, error) {
	if f.APIKey == "" {
		return GenerateResponse{}, &Error{
			Class: "provider_terminal", Retryable: false,
			Message: "live mode disabled: no Fireworks/Nexus API key configured",
		}
	}
	payload := fwRequest{
		Model: req.Model, MaxTokens: req.MaxTokens, Temperature: req.Temperature,
		ReasoningEffort: req.ReasoningEffort,
	}
	if len(req.ResponseSchema) > 0 {
		payload.ResponseFormat = &fwRespFormat{Type: "json_schema"}
		payload.ResponseFormat.JSONSchema = &struct {
			Name   string          `json:"name"`
			Schema json.RawMessage `json:"schema"`
		}{Name: "contract", Schema: req.ResponseSchema}
	}
	if req.System != "" {
		payload.Messages = append(payload.Messages, fwMessage{Role: "system", Content: req.System})
	}
	payload.Messages = append(payload.Messages, fwMessage{Role: "user", Content: req.Prompt})

	body, err := json.Marshal(payload)
	if err != nil {
		return GenerateResponse{}, &Error{Class: "provider_terminal", Message: err.Error()}
	}
	url := f.BaseURL + "/chat/completions"
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return GenerateResponse{}, &Error{Class: "provider_terminal", Message: err.Error()}
	}
	httpReq.Header.Set("Authorization", "Bearer "+f.APIKey)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("X-Title", "ravaka-run")

	start := time.Now()
	resp, err := f.Client.Do(httpReq)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		class := "provider_transient"
		retryable := true
		if ctx.Err() != nil {
			class, retryable = "provider_timeout", false
		}
		return GenerateResponse{}, &Error{Class: class, Retryable: retryable, Message: err.Error()}
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		class, retryable := classifyStatus(resp.StatusCode)
		return GenerateResponse{}, &Error{
			Class: class, Retryable: retryable, Status: resp.StatusCode,
			Message: truncate(string(raw), 300),
		}
	}

	var parsed fwResponse
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return GenerateResponse{}, &Error{
			Class: "provider_transient", Retryable: true,
			Message: "unparseable provider response: " + err.Error(),
		}
	}
	if parsed.Error != nil {
		return GenerateResponse{}, &Error{
			Class: "provider_terminal", Retryable: false,
			Message: parsed.Error.Message,
		}
	}
	if len(parsed.Choices) == 0 {
		return GenerateResponse{}, &Error{
			Class: "provider_transient", Retryable: true,
			Message: "provider returned no choices",
		}
	}

	out := GenerateResponse{
		Text:              parsed.Choices[0].Message.Content,
		ServedModel:       parsed.Model,
		ProviderRequestID: parsed.ID,
		LatencyMs:         latency,
	}
	if parsed.Usage != nil {
		in := parsed.Usage.PromptTokens
		o := parsed.Usage.CompletionTokens
		out.Usage.InputTokens = &in
		out.Usage.OutputTokens = &o
		if parsed.Usage.Cost != nil {
			micro := int64(math.Round(*parsed.Usage.Cost * 1_000_000))
			out.Usage.CostMicrousd = &micro
		}
		out.Usage.Raw, _ = json.Marshal(parsed.Usage)
	}
	return out, nil
}

func classifyStatus(code int) (class string, retryable bool) {
	switch {
	case code == http.StatusTooManyRequests:
		return "provider_rate_limited", true
	case code >= 500:
		return "provider_transient", true
	default:
		return "provider_terminal", false
	}
}

func truncate(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

var _ Provider = (*Fireworks)(nil)

// Describe is used by GET /v1/models to report pricing status without leaking
// credentials.
func (f *Fireworks) Describe() string {
	if f.APIKey == "" {
		return "live disabled (no key)"
	}
	return fmt.Sprintf("live via %s", f.BaseURL)
}
