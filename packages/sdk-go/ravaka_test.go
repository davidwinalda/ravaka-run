package ravaka

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

const verifiedJSON = `{
  "id":"run_1","status":"verified","contract_id":"invoice.extract","contract_version":1,
  "contract_hash":"abc","mode":"fixture","model":"m","attempt_count":2,
  "result":{"total":11100000},"failure":null,
  "usage":{"input_tokens":10,"output_tokens":20,"cost_microusd":40,"cost_status":"estimated","attempts":2},
  "duration_ms":12,"created_at":"2026-12-18T00:00:00Z"
}`

type call struct {
	method, path, idem, auth string
	body                     map[string]any
}

func fakeServer(t *testing.T, handler func(c call, n int) (int, string)) (*httptest.Server, *[]call) {
	t.Helper()
	var mu sync.Mutex
	var calls []call
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		c := call{method: r.Method, path: r.URL.Path, idem: r.Header.Get("Idempotency-Key"),
			auth: r.Header.Get("Authorization"), body: body}
		mu.Lock()
		calls = append(calls, c)
		n := len(calls)
		mu.Unlock()
		status, payload := handler(c, n)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(payload))
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func TestCreateRunSendsKeyAndBody(t *testing.T) {
	srv, calls := fakeServer(t, func(c call, n int) (int, string) {
		return 202, `{"id":"run_1","status":"queued"}`
	})
	client := New(srv.URL, "secret")
	_, err := client.CreateRun(context.Background(), Request{
		ContractID: "invoice.extract", Input: map[string]any{"text": "x"},
	}, WithIdempotencyKey("k-1"))
	if err != nil {
		t.Fatal(err)
	}
	c := (*calls)[0]
	if c.method != http.MethodPost || c.path != "/v1/runs" {
		t.Fatalf("unexpected call %+v", c)
	}
	if c.idem != "k-1" || c.auth != "Bearer secret" {
		t.Fatalf("headers: idem=%q auth=%q", c.idem, c.auth)
	}
	if c.body["contract_id"] != "invoice.extract" || c.body["contract_version"].(float64) != 1 {
		t.Fatalf("body = %v", c.body)
	}
}

func TestRunPollsUntilTerminal(t *testing.T) {
	srv, calls := fakeServer(t, func(c call, n int) (int, string) {
		switch n {
		case 1:
			return 202, `{"id":"run_1","status":"queued","result":null}`
		case 2:
			return 200, `{"id":"run_1","status":"running","result":null}`
		}
		return 200, verifiedJSON
	})
	client := New(srv.URL, "")
	client.PollInterval = 5 * time.Millisecond
	run, err := client.Run(context.Background(), Request{ContractID: "invoice.extract", Input: map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != StatusVerified || !run.Verified() {
		t.Fatalf("status = %s", run.Status)
	}
	var out struct {
		Total int64 `json:"total"`
	}
	if err := run.DecodeResult(&out); err != nil || out.Total != 11100000 {
		t.Fatalf("result decode: %v %+v", err, out)
	}
	if len(*calls) != 3 {
		t.Fatalf("calls = %d, want 3", len(*calls))
	}
}

func TestBlockedRunHasFailureAndNoResult(t *testing.T) {
	srv, _ := fakeServer(t, func(c call, n int) (int, string) {
		return 200, `{"id":"run_1","status":"blocked","result":null,"attempt_count":1,
		  "failure":{"code":"authorization_denied","message":"1 rule(s) failed","failed_rule_ids":["within_remaining"]}}`
	})
	client := New(srv.URL, "")
	client.PollInterval = 5 * time.Millisecond
	run, err := client.Run(context.Background(), Request{ContractID: "customer.refund", Input: map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	if run.Verified() {
		t.Fatal("a blocked run must not report verified")
	}
	if run.Failure == nil || run.Failure.Code != "authorization_denied" {
		t.Fatalf("failure = %+v", run.Failure)
	}
	line := Explain(run)
	if want := "retrying cannot grant permission"; !contains(line, want) {
		t.Fatalf("explain = %q, want it to mention %q", line, want)
	}
}

func TestConflictIsATypedError(t *testing.T) {
	srv, _ := fakeServer(t, func(c call, n int) (int, string) {
		return 409, `{"error":{"code":"IDEMPOTENCY_CONFLICT","message":"same key, different body"}}`
	})
	client := New(srv.URL, "")
	_, err := client.CreateRun(context.Background(), Request{ContractID: "c", Input: map[string]any{}}, WithIdempotencyKey("dup"))
	if err == nil || !IsCode(err, "IDEMPOTENCY_CONFLICT") {
		t.Fatalf("err = %v", err)
	}
}

func TestTimeoutKeepsTheRunID(t *testing.T) {
	srv, _ := fakeServer(t, func(c call, n int) (int, string) {
		return 200, `{"id":"run_1","status":"running","result":null}`
	})
	client := New(srv.URL, "")
	client.PollInterval = 5 * time.Millisecond
	_, err := client.Run(context.Background(), Request{ContractID: "c", Input: map[string]any{}}, WithTimeout(30*time.Millisecond))
	te, ok := err.(*TimeoutError)
	if !ok || te.RunID != "run_1" {
		t.Fatalf("err = %v, want TimeoutError for run_1", err)
	}
}

func TestContractsAndAttempts(t *testing.T) {
	srv, _ := fakeServer(t, func(c call, n int) (int, string) {
		switch {
		case c.method == http.MethodPost && c.path == "/v1/contracts":
			return 201, `{"id":"demo.echo","version":1,"hash":"abc","created":true}`
		case c.path == "/v1/runs/run_1/attempts":
			return 200, `{"attempts":[{"attempt":1,"status":"rejected","decision":"retry",
			  "checks":[{"rule_id":"balanced_total","kind":"cel","state":"failed"}]}],"events":[]}`
		}
		return 404, `{"error":{"code":"NOT_FOUND","message":"no"}}`
	})
	client := New(srv.URL, "")
	out, err := client.CreateContract(context.Background(), Contract{ID: "demo.echo", Version: 1, Task: "t"})
	if err != nil || out["created"] != true {
		t.Fatalf("create contract: %v %v", err, out)
	}
	trace, err := client.GetAttempts(context.Background(), "run_1")
	if err != nil || len(trace.Attempts) != 1 || trace.Attempts[0].Checks[0].RuleID != "balanced_total" {
		t.Fatalf("trace = %+v err=%v", trace, err)
	}
}

func TestTransportErrorIsTyped(t *testing.T) {
	client := New("http://127.0.0.1:1", "")
	_, err := client.GetRun(context.Background(), "run_1")
	if err == nil || !IsCode(err, "TRANSPORT") {
		t.Fatalf("err = %v", err)
	}
}

func TestHelpers(t *testing.T) {
	if StepKey("run_8f2", 3) != "run:run_8f2:step:3" {
		t.Fatal("StepKey")
	}
	if StepKey("run_8f2", "decide") != "run:run_8f2:step:decide" {
		t.Fatal("StepKey string step")
	}
	n := int64(45)
	if FormatUSD(&n) != "$0.000045" || FormatUSD(nil) != "—" {
		t.Fatalf("FormatUSD: %s %s", FormatUSD(&n), FormatUSD(nil))
	}
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && (func() bool {
		for i := 0; i+len(sub) <= len(s); i++ {
			if s[i:i+len(sub)] == sub {
				return true
			}
		}
		return false
	})()
}
