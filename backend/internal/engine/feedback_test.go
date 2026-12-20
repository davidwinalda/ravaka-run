package engine

import (
	"strings"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/validation"
)

func testContract(t *testing.T) *contracts.Contract {
	t.Helper()
	raw := []byte(`{
	  "id":"invoice.extract","version":1,"task":"t",
	  "outputSchema":{"type":"object","required":["subtotal","tax","total"]},
	  "rules":[
	    {"id":"balanced_total","kind":"cel","class":"consistency","expr":"output.total == output.subtotal + output.tax","message":"Total must equal subtotal plus tax"},
	    {"id":"source_total","kind":"cel","class":"source","expr":"output.total == trusted.source.total","message":"Total must match the invoice record"}
	  ],
	  "policy":{"maxAttempts":3}
	}`)
	c, err := contracts.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestDerivedDiagnosticsSpellsOutTheArithmetic(t *testing.T) {
	c := testContract(t)
	parsed := map[string]any{"subtotal": int64(10000000), "tax": int64(1100000), "total": int64(1100000)}
	got := derivedDiagnostics(c, "balanced_total", parsed)
	want := "subtotal + tax = 11100000, but you returned total = 1100000"
	if got != want {
		t.Fatalf("diagnostics = %q, want %q", got, want)
	}
}

func TestDerivedDiagnosticsEchoesFieldsForOtherRules(t *testing.T) {
	c := testContract(t)
	parsed := map[string]any{"total": int64(1100000)}
	got := derivedDiagnostics(c, "source_total", parsed)
	if got != "you returned total=1100000" {
		t.Fatalf("diagnostics = %q", got)
	}
}

func TestFeedbackNeverLeaksTrustedValues(t *testing.T) {
	c := testContract(t)
	vr := validation.Result{
		Code: validation.CodeRuleFailed,
		Checks: []validation.Check{
			{ID: "balanced_total", Kind: "cel", State: validation.StateFailed, Message: "Total must equal subtotal plus tax"},
			{ID: "source_total", Kind: "cel", State: validation.StateFailed, Message: "Total must match the invoice record"},
		},
		FailedRuleIDs: []string{"balanced_total", "source_total"},
	}
	parsed := map[string]any{"subtotal": int64(10000000), "tax": int64(1100000), "total": int64(1100000)}
	fb := feedbackFor(c, vr, `{"total":1100000}`, parsed)

	if !strings.Contains(fb, "subtotal + tax = 11100000") {
		t.Fatalf("feedback missing derived arithmetic: %s", fb)
	}
	if !strings.Contains(fb, "You returned:") {
		t.Fatalf("feedback missing the model's previous answer: %s", fb)
	}
	// the expected total (11100000) is in trusted and must never appear as "expected"
	if strings.Contains(fb, "trusted") || strings.Contains(fb, "expected 11100000") {
		t.Fatalf("feedback leaked trusted context: %s", fb)
	}
}
