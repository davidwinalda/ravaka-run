// Package stats holds the paired statistics used by the benchmark: a paired
// bootstrap confidence interval for a difference in proportions and the exact
// McNemar test for paired binary outcomes.
package stats

import (
	"math"
	"math/rand"
	"sort"
)

// PairedDiff is a difference of proportions over paired observations.
type PairedDiff struct {
	Diff     float64 `json:"diff"` // mean(b) - mean(a)
	CI95Low  float64 `json:"ci95_low"`
	CI95High float64 `json:"ci95_high"`
	Iters    int     `json:"iters"`
}

// BootstrapDiffCI resamples paired case indices with replacement and returns
// the observed difference with a percentile 95% interval. Fixed seed → the
// interval is reproducible.
func BootstrapDiffCI(a, b []float64, iters int, seed int64) PairedDiff {
	n := len(a)
	if n == 0 || n != len(b) {
		return PairedDiff{}
	}
	if iters <= 0 {
		iters = 10000
	}
	obs := meanDiff(a, b)
	rng := rand.New(rand.NewSource(seed))
	diffs := make([]float64, iters)
	for it := 0; it < iters; it++ {
		var sa, sb float64
		for i := 0; i < n; i++ {
			j := rng.Intn(n)
			sa += a[j]
			sb += b[j]
		}
		diffs[it] = (sb - sa) / float64(n)
	}
	sort.Float64s(diffs)
	lo := diffs[int(0.025*float64(iters))]
	hi := diffs[int(0.975*float64(iters))-1]
	if hi < lo {
		hi = lo
	}
	return PairedDiff{Diff: obs, CI95Low: lo, CI95High: hi, Iters: iters}
}

func meanDiff(a, b []float64) float64 {
	var sa, sb float64
	for i := range a {
		sa += a[i]
		sb += b[i]
	}
	return (sb - sa) / float64(len(a))
}

// McNemarExact returns the two-sided exact McNemar p-value for paired binary
// outcomes, given the two discordant counts:
//
//	b = arm A positive, arm B negative
//	c = arm A negative, arm B positive
//
// Under H0 the discordant pairs are Binomial(b+c, 0.5).
func McNemarExact(b, c int) float64 {
	n := b + c
	if n == 0 {
		return 1
	}
	k := b
	if c < k {
		k = c
	}
	// two-sided: 2 * P(X <= min(b,c)), capped at 1
	p := 0.0
	for i := 0; i <= k; i++ {
		p += binomPMF(n, i)
	}
	p *= 2
	if p > 1 {
		p = 1
	}
	return p
}

func binomPMF(n, k int) float64 {
	if k < 0 || k > n {
		return 0
	}
	return math.Exp(lgamma(float64(n)+1) - lgamma(float64(k)+1) - lgamma(float64(n-k)+1) - float64(n)*math.Ln2)
}

// lgamma is a small Lanczos approximation so the package has no external deps.
func lgamma(x float64) float64 {
	g := 7.0
	cof := []float64{0.99999999999980993, 676.5203681218851, -1259.1392167224028,
		771.32342877765313, -176.61502916214059, 12.507343278686905,
		-0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7}
	if x < 0.5 {
		return math.Log(math.Pi/math.Sin(math.Pi*x)) - lgamma(1-x)
	}
	x -= 1
	a := cof[0]
	t := x + g + 0.5
	for i := 1; i < len(cof); i++ {
		a += cof[i] / (x + float64(i))
	}
	return 0.5*math.Log(2*math.Pi) + (x+0.5)*math.Log(t) - t + math.Log(a)
}
