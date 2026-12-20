package config

import (
	"os"
	"strconv"
	"strings"
)

type Config struct {
	AppEnv            string
	Port              string
	DatabasePath      string
	RavakaAPIKey   string
	FireworksAPIKey   string
	FireworksBaseURL  string
	FireworksModel    string
	FireworksFallback string
	PricingConfig     string
	EnableLive        bool
	MaxWorkers        int
	MaxQueue          int
	DemoGlobalBudget  int64 // micro-USD
	FixtureDir        string
	// SchemaInPrompt repeats the output schema inside the prompt. Default true:
	// an A/B on our own benchmark showed response_format json_schema saved ~184
	// input tokens per call but produced 2 more false rejections and a higher
	// cost per correct result (constrained decoding can distort content quality
	// — Park et al., NeurIPS 2024; Tam et al., 2024).
	SchemaInPrompt bool
}

func env(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

func envInt(k string, def int) int {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func envInt64(k string, def int64) int64 {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			return n
		}
	}
	return def
}

func envBool(k string, def bool) bool {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		b, err := strconv.ParseBool(v)
		if err == nil {
			return b
		}
	}
	return def
}

func Load() Config {
	return Config{
		AppEnv:            env("APP_ENV", "development"),
		Port:              env("PORT", "8080"),
		DatabasePath:      env("DATABASE_PATH", "./data/ravaka.db"),
		RavakaAPIKey:   env("RAVAKA_API_KEY", ""),
		FireworksAPIKey:   env("FIREWORKS_API_KEY", ""),
		FireworksBaseURL:  env("FIREWORKS_BASE_URL", "https://api.fireworks.ai/inference/v1"),
		FireworksModel:    env("FIREWORKS_MODEL", "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast"),
		FireworksFallback: env("FIREWORKS_FALLBACK_MODEL", ""),
		PricingConfig:     env("MODEL_PRICING_CONFIG", "./config/models.json"),
		EnableLive:        envBool("ENABLE_LIVE", false),
		MaxWorkers:        envInt("MAX_WORKERS", 2),
		MaxQueue:          envInt("MAX_QUEUE", 16),
		DemoGlobalBudget:  envInt64("DEMO_GLOBAL_BUDGET_MICROUSD", 5_000_000),
		FixtureDir:        env("FIXTURE_DIR", "./fixtures"),
		SchemaInPrompt:    envBool("RAVAKA_SCHEMA_IN_PROMPT", true),
	}
}
