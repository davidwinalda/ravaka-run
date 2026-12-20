package validation

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ProtectedFactsParams is the typed contract for a protected_facts rule.
//
//	{"field": "rewrite", "tokens": "trusted.protected", "forbid_extra": ["percent", "money"]}
//
// Tokens are trusted, server-supplied values: entity, money, percent, date, url.
// The validator normalises formatting (Rp9.999.000 / Rp 9.999.000 / 9999000,
// "31 Desember 2026" / "2026-12-31") and rejects changed or invented values of
// the types listed in forbid_extra.
func evalProtectedFacts(params map[string]any, out any, vars map[string]any) (bool, string) {
	field, _ := params["field"].(string)
	if field == "" {
		return false, "protected_facts: params.field is required"
	}
	m, ok := out.(map[string]any)
	if !ok {
		return false, "output is not an object"
	}
	text, ok := m[field].(string)
	if !ok {
		return false, fmt.Sprintf("output.%s is missing or not a string", field)
	}
	tokenPath, _ := params["tokens"].(string)
	tokens := asTokenList(lookupPath(vars, tokenPath))

	protectedPercent := map[float64]bool{}
	protectedMoney := map[int64]bool{}

	for _, tok := range tokens {
		typ, _ := tok["type"].(string)
		switch typ {
		case "entity":
			v, _ := tok["value"].(string)
			if !strings.Contains(strings.ToLower(text), strings.ToLower(v)) {
				return false, fmt.Sprintf("protected entity missing: %q", v)
			}
		case "percent":
			v, ok := toFloat(tok["value"])
			if !ok {
				return false, "protected percent token has no numeric value"
			}
			protectedPercent[v] = true
			if !containsFloat(extractPercents(text), v) {
				return false, fmt.Sprintf("protected percentage missing or changed: %s%%", trimFloat(v))
			}
		case "money":
			v, ok := toInt(tok["value"])
			if !ok {
				return false, "protected money token has no integer value"
			}
			protectedMoney[v] = true
			if !containsInt(extractMoney(text), v) {
				return false, fmt.Sprintf("protected amount missing or changed: %d", v)
			}
		case "date":
			v, _ := tok["value"].(string)
			if !datePresent(text, v) {
				return false, fmt.Sprintf("protected date missing or changed: %s", v)
			}
		case "url":
			v, _ := tok["value"].(string)
			if !urlPresent(text, v) {
				return false, fmt.Sprintf("protected URL missing: %s", v)
			}
		default:
			return false, fmt.Sprintf("unknown protected token type %q", typ)
		}
	}

	// Reject invented values of the protected types (e.g. "diskon 30%" when
	// only 25% is supported by the source).
	if raw, ok := params["forbid_extra"].([]any); ok {
		for _, item := range raw {
			kind, _ := item.(string)
			switch kind {
			case "percent":
				for _, v := range extractPercents(text) {
					if !protectedPercent[v] {
						return false, fmt.Sprintf("unsupported percentage claim in output: %s%%", trimFloat(v))
					}
				}
			case "money":
				for _, v := range extractMoney(text) {
					if !protectedMoney[v] {
						return false, fmt.Sprintf("unsupported monetary claim in output: %d", v)
					}
				}
			}
		}
	}
	return true, ""
}

var (
	rePercent = regexp.MustCompile(`(\d+(?:[.,]\d+)?)\s*(?:%|persen|percent)`)
	reMoney   = regexp.MustCompile(`(?:Rp\.?|IDR|\$|€)\s?([0-9][0-9.,]*)`)
	reDigits  = regexp.MustCompile(`[^0-9]`)
)

func extractPercents(text string) []float64 {
	var out []float64
	for _, m := range rePercent.FindAllStringSubmatch(text, -1) {
		if v, err := strconv.ParseFloat(strings.ReplaceAll(m[1], ",", "."), 64); err == nil {
			out = append(out, v)
		}
	}
	return out
}

func extractMoney(text string) []int64 {
	var out []int64
	for _, m := range reMoney.FindAllStringSubmatch(text, -1) {
		digits := reDigits.ReplaceAllString(m[1], "")
		if digits == "" {
			continue
		}
		if v, err := strconv.ParseInt(digits, 10, 64); err == nil {
			out = append(out, v)
		}
	}
	return out
}

var monthNames = map[int][]string{
	1:  {"januari", "january", "jan"},
	2:  {"februari", "february", "feb", "peb"},
	3:  {"maret", "march", "mar"},
	4:  {"april", "apr"},
	5:  {"mei", "may"},
	6:  {"juni", "june", "jun"},
	7:  {"juli", "july", "jul"},
	8:  {"agustus", "august", "aug", "agu", "agt"},
	9:  {"september", "sep", "sept"},
	10: {"oktober", "october", "oct", "okt"},
	11: {"november", "nov"},
	12: {"desember", "december", "dec", "des"},
}

// datePresent accepts the ISO value plus the common Indonesian and English
// spellings of the same calendar day.
func datePresent(text, iso string) bool {
	t, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return strings.Contains(text, iso)
	}
	lower := strings.ToLower(text)
	forms := []string{
		iso,
		fmt.Sprintf("%02d/%02d/%04d", t.Day(), int(t.Month()), t.Year()),
		fmt.Sprintf("%02d-%02d-%04d", t.Day(), int(t.Month()), t.Year()),
		fmt.Sprintf("%02d.%02d.%04d", t.Day(), int(t.Month()), t.Year()),
		fmt.Sprintf("%d %d %d", t.Day(), int(t.Month()), t.Year()),
	}
	for _, name := range monthNames[int(t.Month())] {
		forms = append(forms,
			fmt.Sprintf("%d %s %d", t.Day(), name, t.Year()),
			fmt.Sprintf("%02d %s %d", t.Day(), name, t.Year()),
		)
	}
	for _, f := range forms {
		if strings.Contains(lower, strings.ToLower(f)) {
			return true
		}
	}
	return false
}

func urlPresent(text, url string) bool {
	if strings.Contains(text, url) {
		return true
	}
	trimmed := strings.TrimRight(url, "/")
	if trimmed != url && strings.Contains(text, trimmed) {
		return true
	}
	// tolerate a missing scheme
	if i := strings.Index(url, "://"); i >= 0 {
		rest := url[i+3:]
		return strings.Contains(text, rest)
	}
	return false
}

func asTokenList(v any) []map[string]any {
	var out []map[string]any
	switch t := v.(type) {
	case []any:
		for _, item := range t {
			if m, ok := item.(map[string]any); ok {
				out = append(out, m)
			}
		}
	case []map[string]any:
		out = t
	}
	return out
}

func lookupPath(vars map[string]any, path string) any {
	if path == "" {
		return nil
	}
	parts := strings.Split(path, ".")
	var cur any = vars
	for _, p := range parts {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur, ok = m[p]
		if !ok {
			return nil
		}
	}
	return cur
}

func toFloat(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case int64:
		return float64(t), true
	case int:
		return float64(t), true
	}
	return 0, false
}

func toInt(v any) (int64, bool) {
	switch t := v.(type) {
	case int64:
		return t, true
	case float64:
		return int64(t), t == float64(int64(t))
	case int:
		return int64(t), true
	}
	return 0, false
}

func containsFloat(list []float64, v float64) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func containsInt(list []int64, v int64) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func trimFloat(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}
