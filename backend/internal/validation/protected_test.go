package validation_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/validation"
)

func loadContract(t *testing.T, name string) *contracts.Contract {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "fixtures", "contracts", name))
	if err != nil {
		t.Fatal(err)
	}
	c, err := contracts.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func rewriteTrusted() map[string]any {
	return map[string]any{"protected": []any{
		map[string]any{"type": "entity", "value": "Samsung Galaxy S26"},
		map[string]any{"type": "percent", "value": 25},
		map[string]any{"type": "date", "value": "2026-12-31"},
		map[string]any{"type": "money", "value": 9999000, "currency": "IDR"},
		map[string]any{"type": "url", "value": "https://contoh.id/promo-s26"},
	}}
}

func TestProtectedFacts(t *testing.T) {
	c := loadContract(t, "content.rewrite.v1.json")
	trusted := rewriteTrusted()
	input := map[string]any{"text": "source"}

	cases := []struct {
		name    string
		rewrite string
		pass    bool
	}{
		{
			name: "preserved exactly", pass: true,
			rewrite: "Lagi cari HP baru? Samsung Galaxy S26 sedang diskon 25% sampai 31 Desember 2026, lho! Harganya mulai Rp9.999.000. Info lengkap di https://contoh.id/promo-s26",
		},
		{
			name: "preserved with different formatting", pass: true,
			rewrite: "Samsung Galaxy S26: promo 25 persen hingga 31 Des 2026, harga mulai Rp 9.999.000, cek contoh.id/promo-s26",
		},
		{
			name: "changed discount", pass: false,
			rewrite: "Lagi cari HP baru? Samsung Galaxy S26 lagi diskon 30% sampai akhir Januari! Harganya mulai Rp8.999.000. https://contoh.id/promo-s26",
		},
		{
			name: "invented extra percentage", pass: false,
			rewrite: "Samsung Galaxy S26 diskon 25% plus cashback 10% sampai 31 Desember 2026, mulai Rp9.999.000 https://contoh.id/promo-s26",
		},
		{
			name: "changed price only", pass: false,
			rewrite: "Samsung Galaxy S26 diskon 25% sampai 31 Desember 2026, mulai Rp8.999.000 https://contoh.id/promo-s26",
		},
		{
			name: "missing date", pass: false,
			rewrite: "Samsung Galaxy S26 diskon 25%, mulai Rp9.999.000 https://contoh.id/promo-s26",
		},
		{
			name: "missing url", pass: false,
			rewrite: "Samsung Galaxy S26 diskon 25% sampai 31 Desember 2026, mulai Rp9.999.000",
		},
		{
			name: "wrong product", pass: false,
			rewrite: "Samsung Galaxy S25 diskon 25% sampai 31 Desember 2026, mulai Rp9.999.000 https://contoh.id/promo-s26",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			out := `{"rewrite":` + quote(tc.rewrite) + `}`
			res := validation.ValidateOutput(c, out, input, trusted)
			if res.Passed() != tc.pass {
				t.Fatalf("passed=%v want %v (checks %+v)", res.Passed(), tc.pass, res.Checks)
			}
		})
	}
}

func TestProtectedFactsMissingTokensFailClosed(t *testing.T) {
	c := loadContract(t, "content.rewrite.v1.json")
	res := validation.ValidateOutput(c, `{"rewrite":"Samsung Galaxy S26 diskon 25% sampai 31 Desember 2026 mulai Rp9.999.000 https://contoh.id/promo-s26"}`,
		map[string]any{"text": "x"}, nil)
	if res.Passed() {
		t.Fatal("protected_facts must fail when trusted tokens are absent")
	}
}

func TestAuthorizationRulesReportKind(t *testing.T) {
	c := loadContract(t, "customer.refund.v1.json")
	trusted := map[string]any{
		"order": map[string]any{"id": "ORD-1024", "paid": 500000, "refund_window_open": true,
			"approval_required_above": 500000, "approval_present": false},
		"ledger": map[string]any{"already_refunded": 200000, "remaining_refundable": 300000, "duplicate_refund": false},
	}
	out := `{"action":"refund","order_id":"ORD-1024","amount":500000,"reason":"customer request"}`
	res := validation.ValidateOutput(c, out, map[string]any{"text": "x"}, trusted)
	if res.Passed() {
		t.Fatal("over-limit refund must fail")
	}
	if !res.FailedKind("authorization") {
		t.Fatalf("expected an authorization failure, got checks %+v", res.Checks)
	}
	if res.FailedKind("cel") {
		t.Fatalf("unexpected cel-kind failure: %+v", res.Checks)
	}
}

func quote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
