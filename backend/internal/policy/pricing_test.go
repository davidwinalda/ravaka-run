package policy_test

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
)

func registry(t *testing.T) *policy.Registry {
	t.Helper()
	r, err := policy.LoadRegistry(filepath.Join("..", "..", "..", "config", "models.json"))
	if err != nil {
		t.Fatalf("load registry: %v", err)
	}
	return r
}

const ultrafast = "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast"

func TestStrictReservationMath(t *testing.T) {
	r := registry(t)
	// 2000 input * 0.375/M = 750 micro-USD; 1000 output * 1.50/M = 1500.
	got, guaranteed, err := r.Reserve(policy.PolicyStrict, ultrafast, 2000, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if !guaranteed {
		t.Fatal("strict reservation must be guaranteed")
	}
	if got != 2250 {
		t.Fatalf("reservation = %d, want 2250", got)
	}
}

func TestStrictRefusesAuto(t *testing.T) {
	r := registry(t)
	if _, _, err := r.Reserve(policy.PolicyStrict, "auto", 1000, 1000); !errors.Is(err, policy.ErrUnknownPrice) {
		t.Fatalf("want ErrUnknownPrice for auto under strict, got %v", err)
	}
}

func TestStrictRefusesUnknownModel(t *testing.T) {
	r := registry(t)
	if _, _, err := r.Reserve(policy.PolicyStrict, "not/a-model", 1000, 1000); !errors.Is(err, policy.ErrUnknownPrice) {
		t.Fatalf("want ErrUnknownPrice, got %v", err)
	}
}

func TestBoundedAutoUsesMaxCandidateRate(t *testing.T) {
	r := registry(t)
	// max input 0.80/M (minimax), max output 3.10/M (minimax)
	got, guaranteed, err := r.Reserve(policy.PolicyBoundedAuto, "auto", 1000, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if !guaranteed {
		t.Fatal("bounded_auto with declared candidates must be a guarantee")
	}
	if want := int64(800 + 3100); got != want {
		t.Fatalf("reservation = %d, want %d", got, want)
	}
}

func TestBoundedAutoRefusesWithoutCandidates(t *testing.T) {
	r := registry(t)
	r.Auto.AutoCandidates = nil
	if _, _, err := r.Reserve(policy.PolicyBoundedAuto, "auto", 1000, 1000); !errors.Is(err, policy.ErrUnknownAuto) {
		t.Fatalf("want ErrUnknownAuto, got %v", err)
	}
}

func TestBestEffortUnknownIsNotGuaranteed(t *testing.T) {
	r := registry(t)
	r.Auto.AutoCandidates = nil
	got, guaranteed, err := r.Reserve(policy.PolicyBestEffort, "auto", 1000, 1000)
	if err != nil {
		t.Fatalf("best_effort should not error on unknown price: %v", err)
	}
	if guaranteed {
		t.Fatal("best_effort with unknown price must not claim a guarantee")
	}
	if got != 0 {
		t.Fatalf("unknown price estimate = %d, want 0", got)
	}
}

func TestCostMicrousdNullForAuto(t *testing.T) {
	r := registry(t)
	if c := r.CostMicrousd("auto", 1000, 1000); c != nil {
		t.Fatalf("auto cost must be nil (unknown), got %d", *c)
	}
	if c := r.CostMicrousd(ultrafast, 1000, 1000); c == nil || *c != 1875 {
		t.Fatalf("ultrafast cost = %v, want 1875", c)
	}
}
