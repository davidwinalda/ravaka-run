// Package policy holds the pricing registry and the pre-dispatch budget
// reservation arithmetic. Money is integer micro-USD everywhere.
package policy

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
)

var (
	ErrUnknownPrice = errors.New("price unknown for model")
	ErrUnknownAuto  = errors.New("auto_candidates missing or incomplete")
	ErrBadPolicy    = errors.New("unknown budget policy")
)

const (
	PolicyStrict      = "strict"
	PolicyBoundedAuto = "bounded_auto"
	PolicyBestEffort  = "best_effort"
)

type ModelPrice struct {
	Provider              string `json:"provider"`
	Label                 string `json:"label"`
	InputMicrousdPerMtok  int64  `json:"input_microusd_per_mtok"`
	OutputMicrousdPerMtok int64  `json:"output_microusd_per_mtok"`
	VerifiedAt            string `json:"verified_at"`
	SourceURL             string `json:"source_url"`
}

type AutoSpec struct {
	ID             string   `json:"id"`
	Provider       string   `json:"provider"`
	Label          string   `json:"label"`
	Pricing        string   `json:"pricing"`
	AutoCandidates []string `json:"auto_candidates"`
}

type Registry struct {
	PricingVersion string                `json:"pricing_version"`
	VerifiedAt     string                `json:"verified_at"`
	SourceURL      string                `json:"source_url"`
	Models         map[string]ModelPrice `json:"models"`
	Auto           AutoSpec              `json:"auto"`
}

func LoadRegistry(path string) (*Registry, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read pricing config: %w", err)
	}
	var r Registry
	if err := json.Unmarshal(b, &r); err != nil {
		return nil, fmt.Errorf("parse pricing config: %w", err)
	}
	if len(r.Models) == 0 {
		return nil, errors.New("pricing config has no models")
	}
	return &r, nil
}

func (r *Registry) ModelIDs() []string {
	out := make([]string, 0, len(r.Models))
	for id := range r.Models {
		out = append(out, id)
	}
	return out
}

// Rate returns the input/output rate for a model. "auto" is resolved to the
// maximum rate across the declared candidate set (an upper bound only).
func (r *Registry) Rate(model string) (in, out int64, exact bool, err error) {
	if model == r.Auto.ID || model == "" {
		if len(r.Auto.AutoCandidates) == 0 {
			return 0, 0, false, ErrUnknownAuto
		}
		for _, c := range r.Auto.AutoCandidates {
			p, ok := r.Models[c]
			if !ok {
				return 0, 0, false, fmt.Errorf("%w: candidate %s has no price", ErrUnknownAuto, c)
			}
			if p.InputMicrousdPerMtok > in {
				in = p.InputMicrousdPerMtok
			}
			if p.OutputMicrousdPerMtok > out {
				out = p.OutputMicrousdPerMtok
			}
		}
		return in, out, false, nil
	}
	p, ok := r.Models[model]
	if !ok {
		return 0, 0, false, fmt.Errorf("%w: %s", ErrUnknownPrice, model)
	}
	return p.InputMicrousdPerMtok, p.OutputMicrousdPerMtok, true, nil
}

// Reserve computes the conservative pre-dispatch reservation.
//
//	reservation = ceil(inTokensMax * inRate / 1e6) + ceil(outTokensMax * outRate / 1e6)
//
// guaranteed=false means the number is an estimate, not a hard upper bound
// (best_effort with unknown pricing).
func (r *Registry) Reserve(policyName, model string, inTokensMax, outTokensMax int64) (microusd int64, guaranteed bool, err error) {
	if inTokensMax < 0 || outTokensMax < 0 {
		return 0, false, errors.New("negative token bound")
	}
	switch policyName {
	case "", PolicyStrict, PolicyBoundedAuto, PolicyBestEffort:
	default:
		return 0, false, fmt.Errorf("%w: %q", ErrBadPolicy, policyName)
	}
	if policyName == "" {
		policyName = PolicyStrict
	}

	inRate, outRate, exact, rateErr := r.Rate(model)
	isAuto := model == r.Auto.ID || model == ""

	switch policyName {
	case PolicyStrict:
		if isAuto {
			return 0, false, fmt.Errorf("%w: strict policy requires a pinned model, got auto", ErrUnknownPrice)
		}
		if rateErr != nil {
			return 0, false, rateErr
		}
		return ceilMul(inTokensMax, inRate) + ceilMul(outTokensMax, outRate), true, nil
	case PolicyBoundedAuto:
		if rateErr != nil {
			return 0, false, rateErr
		}
		if !isAuto && exact {
			return ceilMul(inTokensMax, inRate) + ceilMul(outTokensMax, outRate), true, nil
		}
		return ceilMul(inTokensMax, inRate) + ceilMul(outTokensMax, outRate), true, nil
	default: // best_effort
		if rateErr != nil {
			return 0, false, nil // unknown price: estimate 0, no guarantee
		}
		return ceilMul(inTokensMax, inRate) + ceilMul(outTokensMax, outRate), false, nil
	}
}

// ceilMul returns ceil(tokens * microusdPerMtok / 1e6) without overflow for
// realistic token counts (tokens < 1e9, rate < 1e9).
func ceilMul(tokens, microusdPerMtok int64) int64 {
	if tokens <= 0 || microusdPerMtok <= 0 {
		return 0
	}
	return (tokens*microusdPerMtok + 999_999) / 1_000_000
}

// CostMicrousd converts reported token usage into micro-USD using an exact
// pinned rate. Returns nil when the rate is not exact (e.g. auto) so callers
// store null rather than a fabricated number.
func (r *Registry) CostMicrousd(model string, inTokens, outTokens int64) *int64 {
	inRate, outRate, exact, err := r.Rate(model)
	if err != nil || !exact {
		return nil
	}
	c := ceilMul(inTokens, inRate) + ceilMul(outTokens, outRate)
	return &c
}

// USD formats micro-USD as a decimal string with 6 places.
func USD(microusd int64) string {
	neg := ""
	if microusd < 0 {
		neg = "-"
		microusd = -microusd
	}
	return fmt.Sprintf("%s$%d.%06d", neg, microusd/1_000_000, microusd%1_000_000)
}
