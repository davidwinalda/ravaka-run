package validation_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/validation"
)

func loadInvoiceContract(t *testing.T) *contracts.Contract {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", "invoice.extract.v1.json"))
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	c, err := contracts.Parse(raw)
	if err != nil {
		t.Fatalf("parse contract: %v", err)
	}
	return c
}

func TestDecodeStrictRejectsModelGarbage(t *testing.T) {
	cases := map[string]string{
		"trailing":       `{"a":1} extra`,
		"two values":     `{"a":1}{"b":2}`,
		"duplicate key":  `{"a":1,"a":2}`,
		"nested dup":     `{"x":{"a":1,"a":2}}`,
		"empty":          ``,
		"markdown fence": "```json\n{\"a\":1}\n```",
		"prose":          `Here is the JSON: {"a":1}`,
	}
	for name, in := range cases {
		if _, err := validation.DecodeStrict([]byte(in), 4096); err == nil {
			t.Errorf("%s: expected rejection, got none", name)
		}
	}
	if _, err := validation.DecodeStrict([]byte(`{"a":1}`), 4096); err != nil {
		t.Fatalf("valid json rejected: %v", err)
	}
}

func TestNormalizeKeepsIntegers(t *testing.T) {
	v, err := validation.DecodeStrict([]byte(`{"n":1400000,"f":1.5}`), 4096)
	if err != nil {
		t.Fatal(err)
	}
	n := validation.Normalize(v).(map[string]any)
	if _, ok := n["n"].(int64); !ok {
		t.Fatalf("expected int64 for integer literal, got %T", n["n"])
	}
	if _, ok := n["f"].(float64); !ok {
		t.Fatalf("expected float64 for 1.5, got %T", n["f"])
	}
}

func TestValidateOutputInvoice(t *testing.T) {
	c := loadInvoiceContract(t)
	input := map[string]any{"text": "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR"}
	trusted := map[string]any{"source": map[string]any{
		"invoice_id": "INV-2026-001",
		"subtotal":   int64(10000000),
		"tax":        int64(1100000),
		"total":      int64(11100000),
		"currency":   "IDR",
	}}

	t.Run("balanced passes", func(t *testing.T) {
		res := validation.ValidateOutput(c, `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":11100000,"currency":"IDR"}`, input, trusted)
		if !res.Passed() {
			t.Fatalf("expected pass, got %+v", res)
		}
		for _, ch := range res.Checks {
			if ch.State != validation.StatePassed {
				t.Errorf("check %s = %s", ch.ID, ch.State)
			}
		}
	})

	t.Run("arithmetic rule fails", func(t *testing.T) {
		res := validation.ValidateOutput(c, `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":1100000,"currency":"IDR"}`, input, trusted)
		if res.Passed() {
			t.Fatal("expected failure")
		}
		if res.Code != validation.CodeRuleFailed {
			t.Fatalf("code = %q, want %q", res.Code, validation.CodeRuleFailed)
		}
		found := false
		for _, id := range res.FailedRuleIDs {
			if id == "balanced_total" {
				found = true
			}
		}
		if !found {
			t.Fatalf("failed rules = %v, want balanced_total included", res.FailedRuleIDs)
		}
	})

	t.Run("schema failure skips cel", func(t *testing.T) {
		res := validation.ValidateOutput(c, `{"invoice_id":"INV-2026-001","subtotal":10000000,"currency":"IDR"}`, input, trusted)
		if res.Code != validation.CodeSchemaInvalid {
			t.Fatalf("code = %q, want schema_invalid", res.Code)
		}
		for _, ch := range res.Checks {
			if ch.ID != "schema" && ch.State != validation.StateNotEvaluated {
				t.Errorf("rule %s should be not_evaluated, got %s", ch.ID, ch.State)
			}
		}
	})

	t.Run("extra field rejected", func(t *testing.T) {
		res := validation.ValidateOutput(c, `{"invoice_id":"INV-2026-001","subtotal":10000000,"tax":1100000,"total":11100000,"currency":"IDR","extra":1}`, input, trusted)
		if res.Code != validation.CodeSchemaInvalid {
			t.Fatalf("expected schema_invalid for additionalProperties, got %q", res.Code)
		}
	})

	t.Run("wrong type rejected", func(t *testing.T) {
		res := validation.ValidateOutput(c, `{"invoice_id":"INV-2026-001","subtotal":"10000000","tax":1100000,"total":11100000,"currency":"IDR"}`, input, trusted)
		if res.Code != validation.CodeSchemaInvalid {
			t.Fatalf("expected schema_invalid, got %q", res.Code)
		}
	})

	t.Run("invalid json rejected", func(t *testing.T) {
		res := validation.ValidateOutput(c, `{"invoice_id":`, input, trusted)
		if res.Code != validation.CodeSchemaInvalid {
			t.Fatalf("expected schema_invalid, got %q", res.Code)
		}
	})
}

func TestContractRejectsBadDefinitions(t *testing.T) {
	bad := map[string]string{
		"non-bool rule":  `{"id":"x","version":1,"task":"t","outputSchema":{"type":"object"},"rules":[{"id":"r","expr":"1 + 1"}],"policy":{}}`,
		"unknown field":  `{"id":"x","version":1,"task":"t","outputSchema":{"type":"object"},"rules":[],"policy":{},"nope":1}`,
		"no schema":      `{"id":"x","version":1,"task":"t","rules":[],"policy":{}}`,
		"bad policy":     `{"id":"x","version":1,"task":"t","outputSchema":{"type":"object"},"rules":[],"policy":{"budgetPolicy":"magic"}}`,
		"compile error":  `{"id":"x","version":1,"task":"t","outputSchema":{"type":"object"},"rules":[{"id":"r","expr":"output.total ==="}],"policy":{}}`,
		"duplicate rule": `{"id":"x","version":1,"task":"t","outputSchema":{"type":"object"},"rules":[{"id":"r","expr":"true"},{"id":"r","expr":"true"}],"policy":{}}`,
	}
	for name, raw := range bad {
		if _, err := contracts.Parse([]byte(raw)); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}
}
