package stats_test

import (
	"math"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/stats"
)

func TestMcNemarExact(t *testing.T) {
	// b=4, c=0 → 2 * P(X<=0 | n=4) = 2 * 0.5^4 = 0.125
	if p := stats.McNemarExact(4, 0); math.Abs(p-0.125) > 1e-9 {
		t.Fatalf("McNemar(4,0) = %v, want 0.125", p)
	}
	// b=0, c=0 → no discordant pairs → p = 1
	if p := stats.McNemarExact(0, 0); p != 1 {
		t.Fatalf("McNemar(0,0) = %v, want 1", p)
	}
	// symmetric
	if a, b := stats.McNemarExact(3, 1), stats.McNemarExact(1, 3); math.Abs(a-b) > 1e-12 {
		t.Fatalf("McNemar should be symmetric: %v vs %v", a, b)
	}
	// large discordance → small p
	if p := stats.McNemarExact(20, 0); p > 1e-5 {
		t.Fatalf("McNemar(20,0) = %v, expected < 1e-5", p)
	}
}

func TestBootstrapDiffCI(t *testing.T) {
	// a all zero, b all one → diff = 1, CI must be [1,1]
	a := make([]float64, 40)
	b := make([]float64, 40)
	for i := range b {
		b[i] = 1
	}
	d := stats.BootstrapDiffCI(a, b, 2000, 7)
	if d.Diff != 1 || d.CI95Low != 1 || d.CI95High != 1 {
		t.Fatalf("degenerate case = %+v, want diff 1 CI [1,1]", d)
	}
	// identical arms → diff 0, CI contains 0
	d2 := stats.BootstrapDiffCI(b, b, 2000, 7)
	if d2.Diff != 0 || d2.CI95Low > 0 || d2.CI95High < 0 {
		t.Fatalf("identical arms = %+v, want diff 0 CI spanning 0", d2)
	}
	// reproducible with the same seed
	d3 := stats.BootstrapDiffCI(a, b, 2000, 7)
	if d3 != d {
		t.Fatalf("bootstrap not deterministic for a fixed seed")
	}
	// partial difference: 4 cases of 40 → 0.10
	pa := make([]float64, 40)
	pb := make([]float64, 40)
	for i := 0; i < 4; i++ {
		pb[i] = 1
	}
	d4 := stats.BootstrapDiffCI(pa, pb, 5000, 11)
	if math.Abs(d4.Diff-0.10) > 1e-9 {
		t.Fatalf("diff = %v, want 0.10", d4.Diff)
	}
	if d4.CI95Low < 0 || d4.CI95High > 0.25 {
		t.Fatalf("CI = [%v,%v] outside plausible range", d4.CI95Low, d4.CI95High)
	}
}
