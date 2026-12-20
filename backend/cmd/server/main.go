// Command server runs the Ravaka Run API: contract registry, execution engine
// and HTTP surface. Fixture mode is the default; live mode requires
// ENABLE_LIVE=true and a Fireworks/Nexus key.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/davidwinalda/ravaka-run/backend/internal/api"
	"github.com/davidwinalda/ravaka-run/backend/internal/config"
	"github.com/davidwinalda/ravaka-run/backend/internal/contracts"
	"github.com/davidwinalda/ravaka-run/backend/internal/engine"
	"github.com/davidwinalda/ravaka-run/backend/internal/policy"
	"github.com/davidwinalda/ravaka-run/backend/internal/providers"
	"github.com/davidwinalda/ravaka-run/backend/internal/store"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe /healthz on the local port and exit 0/1 (for container health checks)")
	flag.Parse()

	cfg := config.Load()
	if *healthcheck {
		client := &http.Client{Timeout: 3 * time.Second}
		resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%s/healthz", cfg.Port))
		if err != nil || resp.StatusCode != http.StatusOK {
			fmt.Fprintln(os.Stderr, "unhealthy")
			os.Exit(1)
		}
		_ = resp.Body.Close()
		return
	}
	logger := log.New(os.Stdout, "ravaka ",  log.LstdFlags|log.LUTC)

	pricing, err := policy.LoadRegistry(cfg.PricingConfig)
	if err != nil {
		logger.Fatalf("pricing: %v", err)
	}
	st, err := store.Open(cfg.DatabasePath)
	if err != nil {
		logger.Fatalf("store: %v", err)
	}
	defer st.Close()

	if n, err := st.FailInterruptedRuns(); err != nil {
		logger.Fatalf("recover interrupted runs: %v", err)
	} else if n > 0 {
		logger.Printf("marked %d interrupted run(s) as failed (never re-executed)", n)
	}

	contractList, err := contracts.LoadDir(filepath.Join(cfg.FixtureDir, "contracts"))
	if err != nil {
		logger.Fatalf("contracts: %v", err)
	}
	seen := map[string]bool{}
	for _, c := range contractList {
		if err := st.SaveContract("local", c.ID, c.Version, c.Hash, string(c.Raw)); err != nil {
			logger.Fatalf("persist contract %s: %v", c.Key(), err)
		}
		// A shipped fixture can change between releases; the ledger must match what
		// the engine actually loads (same id@version, different hash => refresh).
		if rec, err := st.GetContract("local", c.ID, c.Version); err == nil && rec.Hash != c.Hash {
			if err := st.RefreshContract("local", c.ID, c.Version, c.Hash, string(c.Raw)); err != nil {
				logger.Fatalf("refresh contract %s: %v", c.Key(), err)
			}
			logger.Printf("refreshed contract %s from fixtures (%s -> %s)", c.Key(), rec.Hash[:8], c.Hash[:8])
		}
		seen[c.Key()] = true
	}
	// Contracts created at runtime through POST /v1/contracts live in the
	// database; load them back so they survive a restart.
	if recs, err := st.ListContracts("local"); err == nil {
		for _, rec := range recs {
			key := fmt.Sprintf("%s@%d", rec.ID, rec.Version)
			if seen[key] {
				continue
			}
			c, err := contracts.Parse([]byte(rec.DefinitionJSON))
			if err != nil {
				logger.Printf("skip stored contract %s: %v", key, err)
				continue
			}
			contractList = append(contractList, c)
			seen[key] = true
		}
	}

	fixture := providers.NewFixture()
	if err := fixture.LoadCases(filepath.Join(cfg.FixtureDir, "cases")); err != nil {
		logger.Fatalf("fixtures: %v", err)
	}

	// Scripted answer for POST /v1/contracts/draft in fixture mode: the demo
	// contract author. Live mode calls the model instead.
	fixture.Register("contract.draft", providers.FixtureStep{Text: draftFixture})

	var live providers.Provider
	if cfg.EnableLive {
		if cfg.FireworksAPIKey == "" {
			logger.Printf("ENABLE_LIVE=true but no FIREWORKS_API_KEY: live runs will fail closed")
		} else {
			live = providers.NewFireworks(cfg.FireworksBaseURL, cfg.FireworksAPIKey, 60*time.Second)
			logger.Printf("live provider enabled: %s (model %s)", cfg.FireworksBaseURL, cfg.FireworksModel)
		}
	}

	eng := engine.New(st, pricing, fixture, live)
	eng.GlobalBudgetMicro = cfg.DemoGlobalBudget
	eng.SchemaInPrompt = cfg.SchemaInPrompt
	srv := api.NewServer(cfg, st, eng, pricing, contractList)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv.StartWorkers(ctx)

	httpSrv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutdownCtx)
	}()

	logger.Printf("listening on :%s (contracts: %d, pricing %s, live=%v)",
		cfg.Port, len(contractList), pricing.PricingVersion, cfg.EnableLive)
	if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logger.Fatalf("http: %v", err)
	}
}

// draftFixture is the fixture-mode answer for a contract draft.
const draftFixture = `{"id": "ticket.triage", "version": 1, "task": "Read the support ticket, classify it, and decide whether a refund may be offered. Reply with one JSON object only.", "outputSchema": {"type": "object", "additionalProperties": false, "required": ["category", "refund_allowed", "reason"], "properties": {"category": {"type": "string", "enum": ["billing", "shipping", "other"]}, "refund_allowed": {"type": "boolean"}, "reason": {"type": "string", "minLength": 3}}}, "rules": [{"id": "refund_within_balance", "kind": "authorization", "expr": "!output.refund_allowed || trusted.ledger.remaining_refundable > 0", "message": "A refund cannot be offered when nothing is left to refund"}, {"id": "reason_present", "kind": "cel", "class": "source", "expr": "size(output.reason) >= 3", "message": "A reason is required"}], "policy": {"maxAttempts": 3, "maxDurationMs": 30000, "maxCostMicrousd": 100000, "maxOutputTokens": 512, "budgetPolicy": "strict", "retryOn": ["schema_invalid", "rule_failed", "provider_transient"], "fallbackModel": null}}`
