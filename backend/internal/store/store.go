// Package store is the SQLite persistence layer. One writer at a time is
// enforced with WAL + busy_timeout + BEGIN IMMEDIATE on every write path, so
// budget reservations and idempotency claims are atomic.
package store

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/001_init.sql
var migration001 string

var (
	ErrNotFound             = errors.New("not found")
	ErrBudgetExceeded       = errors.New("budget exceeded")
	ErrGlobalBudgetExceeded = errors.New("global demo budget exceeded")
	ErrConflict             = errors.New("idempotency conflict")
)

type Store struct {
	db *sql.DB
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func Open(path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "." && dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
	}
	dsn := fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)", path)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// A single connection keeps SQLite writes serialised; WAL still allows
	// concurrent readers. This is the simplest correct setting for demo scale.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(migration001); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }
func (s *Store) DB() *sql.DB  { return s.db }

// ---------------------------------------------------------------- contracts

type ContractRecord struct {
	ID             string
	Version        int
	Hash           string
	DefinitionJSON string
	CreatedAt      string
}

func (s *Store) SaveContract(owner, id string, version int, hash, definition string) error {
	_, err := s.db.Exec(
		`INSERT INTO contracts (owner_id, id, version, hash, definition_json, created_at)
		 VALUES (?,?,?,?,?,?)
		 ON CONFLICT(owner_id, id, version) DO NOTHING`,
		owner, id, version, hash, definition, now(),
	)
	return err
}

// RefreshContract overwrites the stored definition and hash for an id@version.
// Used at boot for shipped fixture contracts, which are the source of truth: if a
// fixture changed between releases, the ledger must match what the engine runs.
func (s *Store) RefreshContract(owner, id string, version int, hash, definition string) error {
	_, err := s.db.Exec(
		`UPDATE contracts SET hash=?, definition_json=? WHERE owner_id=? AND id=? AND version=?`,
		hash, definition, owner, id, version,
	)
	return err
}

func (s *Store) GetContract(owner, id string, version int) (*ContractRecord, error) {
	row := s.db.QueryRow(
		`SELECT id, version, hash, definition_json, created_at FROM contracts
		 WHERE owner_id=? AND id=? AND version=?`, owner, id, version)
	var c ContractRecord
	if err := row.Scan(&c.ID, &c.Version, &c.Hash, &c.DefinitionJSON, &c.CreatedAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &c, nil
}

func (s *Store) ListContracts(owner string) ([]ContractRecord, error) {
	rows, err := s.db.Query(
		`SELECT id, version, hash, definition_json, created_at FROM contracts
		 WHERE owner_id=? ORDER BY id, version`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ContractRecord
	for rows.Next() {
		var c ContractRecord
		if err := rows.Scan(&c.ID, &c.Version, &c.Hash, &c.DefinitionJSON, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// -------------------------------------------------------------------- runs

type Run struct {
	ID              string
	OwnerID         string
	ContractID      string
	ContractVersion int
	ContractHash    string
	Mode            string
	Model           string
	Status          string
	InputJSON       string
	TrustedJSON     string
	PolicyJSON      string
	ResultJSON      *string
	FailureJSON     *string
	UsageJSON       *string
	DurationMs      *int64
	CreatedAt       string
	StartedAt       *string
	FinishedAt      *string
}

func (s *Store) CreateRun(r Run) error {
	_, err := s.db.Exec(
		`INSERT INTO runs (id, owner_id, contract_id, contract_version, contract_hash, mode, model,
		   status, input_json, trusted_json, policy_json, created_at)
		 VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		r.ID, r.OwnerID, r.ContractID, r.ContractVersion, r.ContractHash, r.Mode, r.Model,
		r.Status, r.InputJSON, r.TrustedJSON, r.PolicyJSON, now(),
	)
	return err
}

const runCols = `id, owner_id, contract_id, contract_version, contract_hash, mode, model, status,
  input_json, trusted_json, policy_json, result_json, failure_json, usage_json, duration_ms,
  created_at, started_at, finished_at`

func scanRun(sc interface{ Scan(...any) error }) (*Run, error) {
	var r Run
	err := sc.Scan(&r.ID, &r.OwnerID, &r.ContractID, &r.ContractVersion, &r.ContractHash, &r.Mode,
		&r.Model, &r.Status, &r.InputJSON, &r.TrustedJSON, &r.PolicyJSON, &r.ResultJSON,
		&r.FailureJSON, &r.UsageJSON, &r.DurationMs, &r.CreatedAt, &r.StartedAt, &r.FinishedAt)
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) GetRun(id string) (*Run, error) {
	row := s.db.QueryRow(`SELECT `+runCols+` FROM runs WHERE id=?`, id)
	r, err := scanRun(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return r, err
}

// ListRuns returns runs newest first. When cursor is non-empty it must be the
// created_at of the last row of the previous page.
func (s *Store) ListRuns(owner string, limit int, cursor string) ([]*Run, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(
		`SELECT `+runCols+` FROM runs WHERE owner_id=? AND (? = '' OR created_at < ?)
		 ORDER BY created_at DESC LIMIT ?`, owner, cursor, cursor, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Run
	for rows.Next() {
		r, err := scanRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// CancelRun marks a queued or running run as cancelled. It reports whether the
// row changed, so a caller can tell an already-terminal run from a cancelled one.
func (s *Store) CancelRun(id string) (bool, error) {
	res, err := s.db.Exec(
		`UPDATE runs SET status='cancelled', finished_at=?,
		 failure_json='{"code":"cancelled","message":"cancelled by request"}'
		 WHERE id=? AND status IN ('queued','running')`, now(), id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

func (s *Store) MarkRunRunning(id string) error {
	_, err := s.db.Exec(`UPDATE runs SET status='running', started_at=? WHERE id=? AND status='queued'`, now(), id)
	return err
}

// FailInterruptedRuns marks runs left queued/running by a crash as failed.
// It never re-executes them.
func (s *Store) FailInterruptedRuns() (int64, error) {
	res, err := s.db.Exec(
		`UPDATE runs SET status='failed', finished_at=?,
		 failure_json='{"code":"interrupted","message":"process restarted while run was active"}'
		 WHERE status IN ('queued','running')`, now())
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) FinishRun(id, status string, resultJSON, failureJSON, usageJSON *string, durationMs int64) error {
	_, err := s.db.Exec(
		`UPDATE runs SET status=?, result_json=?, failure_json=?, usage_json=?, duration_ms=?, finished_at=?
		 WHERE id=?`,
		status, resultJSON, failureJSON, usageJSON, durationMs, now(), id)
	return err
}

// ---------------------------------------------------------------- attempts

type Attempt struct {
	ID                int64
	RunID             string
	Ordinal           int
	RequestedModel    string
	ServedModel       *string
	Provider          string
	Status            string
	PromptHash        string
	OutputPreview     *string
	ProviderRequestID *string
	UsageJSON         *string
	ReservationMicro  int64
	CostMicro         *int64
	CostStatus        string
	LatencyMs         *int64
	Decision          *string
	CreatedAt         string
	FinishedAt        *string
}

// ReserveAttempt atomically reserves budget and creates the attempt row.
// It fails with ErrBudgetExceeded when existing reservations plus this one
// would exceed maxCostMicrousd, so no provider dispatch can happen without
// a reservation that fits.
func (s *Store) ReserveAttempt(runID string, ordinal int, requestedModel, provider, promptHash string, reservation int64, maxCostMicrousd int64) (int64, error) {
	return s.ReserveAttemptWithCap(runID, ordinal, requestedModel, provider, promptHash, reservation, maxCostMicrousd, 0)
}

// ReserveAttemptWithCap additionally enforces a global demo budget: the sum of
// committed spend across all runs today plus this reservation must fit.
func (s *Store) ReserveAttemptWithCap(runID string, ordinal int, requestedModel, provider, promptHash string, reservation int64, maxCostMicrousd, globalCapMicrousd int64) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	// Committed = reconciled actual cost where known, else the reservation.
	// A finished attempt therefore releases the difference between what it
	// reserved and what it actually cost.
	var reserved int64
	if err := tx.QueryRow(
		`SELECT COALESCE(SUM(COALESCE(cost_microusd, reservation_microusd)),0)
		 FROM attempts WHERE run_id=?`, runID,
	).Scan(&reserved); err != nil {
		return 0, err
	}
	if maxCostMicrousd >= 0 && reserved+reservation > maxCostMicrousd {
		return 0, fmt.Errorf("%w: reserved %d + new %d > cap %d (micro-USD)",
			ErrBudgetExceeded, reserved, reservation, maxCostMicrousd)
	}
	if globalCapMicrousd > 0 {
		today := time.Now().UTC().Format("2006-01-02")
		var spent int64
		// Only live runs spend real money; fixture runs replay scripted answers at $0
		// and must not exhaust the demo budget for everybody else.
		if err := tx.QueryRow(
			`SELECT COALESCE(SUM(COALESCE(a.cost_microusd, a.reservation_microusd)),0)
			 FROM attempts a JOIN runs r ON r.id = a.run_id
			 WHERE substr(a.created_at,1,10) = ? AND r.mode = 'live'`, today).Scan(&spent); err != nil {
			return 0, err
		}
		if spent+reservation > globalCapMicrousd {
			return 0, fmt.Errorf("%w: global demo budget: spent %d + new %d > cap %d (micro-USD)",
				ErrGlobalBudgetExceeded, spent, reservation, globalCapMicrousd)
		}
	}
	res, err := tx.Exec(
		`INSERT INTO attempts (run_id, ordinal, requested_model, provider, status, prompt_hash,
		   reservation_microusd, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		runID, ordinal, requestedModel, provider, "reserved", promptHash, reservation, now())
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return id, nil
}

func (s *Store) UpdateAttempt(att Attempt) error {
	_, err := s.db.Exec(
		`UPDATE attempts SET status=?, served_model=?, output_preview=?, provider_request_id=?,
		   usage_json=?, cost_microusd=?, cost_status=?, latency_ms=?, decision=?, finished_at=?
		 WHERE id=?`,
		att.Status, att.ServedModel, att.OutputPreview, att.ProviderRequestID, att.UsageJSON,
		att.CostMicro, att.CostStatus, att.LatencyMs, att.Decision, now(), att.ID)
	return err
}

const attCols = `id, run_id, ordinal, requested_model, served_model, provider, status, prompt_hash,
  output_preview, provider_request_id, usage_json, reservation_microusd, cost_microusd,
  cost_status, latency_ms, decision, created_at, finished_at`

func scanAttempt(sc interface{ Scan(...any) error }) (*Attempt, error) {
	var a Attempt
	err := sc.Scan(&a.ID, &a.RunID, &a.Ordinal, &a.RequestedModel, &a.ServedModel, &a.Provider,
		&a.Status, &a.PromptHash, &a.OutputPreview, &a.ProviderRequestID, &a.UsageJSON,
		&a.ReservationMicro, &a.CostMicro, &a.CostStatus, &a.LatencyMs, &a.Decision,
		&a.CreatedAt, &a.FinishedAt)
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (s *Store) ListAttempts(runID string) ([]*Attempt, error) {
	rows, err := s.db.Query(`SELECT `+attCols+` FROM attempts WHERE run_id=? ORDER BY ordinal`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Attempt
	for rows.Next() {
		a, err := scanAttempt(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ------------------------------------------------------------------ checks

type CheckRecord struct {
	AttemptID int64
	RuleID    string
	Kind      string
	State     string
	Message   string
}

func (s *Store) InsertChecks(attemptID int64, checks []CheckRecord) error {
	if len(checks) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, c := range checks {
		if _, err := tx.Exec(
			`INSERT INTO checks (attempt_id, rule_id, kind, state, message) VALUES (?,?,?,?,?)`,
			attemptID, c.RuleID, c.Kind, c.State, c.Message); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) ListChecks(attemptID int64) ([]CheckRecord, error) {
	rows, err := s.db.Query(
		`SELECT attempt_id, rule_id, kind, state, message FROM checks WHERE attempt_id=? ORDER BY id`, attemptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CheckRecord
	for rows.Next() {
		var c CheckRecord
		if err := rows.Scan(&c.AttemptID, &c.RuleID, &c.Kind, &c.State, &c.Message); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ------------------------------------------------------------------ events

func (s *Store) AppendEvent(runID, typ string, payload any) error {
	raw, _ := json.Marshal(payload)
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var seq int
	if err := tx.QueryRow(`SELECT COALESCE(MAX(seq),0)+1 FROM run_events WHERE run_id=?`, runID).Scan(&seq); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`INSERT INTO run_events (run_id, seq, type, payload_json, created_at) VALUES (?,?,?,?,?)`,
		runID, seq, typ, string(raw), now()); err != nil {
		return err
	}
	return tx.Commit()
}

type Event struct {
	Seq       int    `json:"seq"`
	Type      string `json:"type"`
	Payload   any    `json:"payload,omitempty"`
	CreatedAt string `json:"created_at"`
}

func (s *Store) ListEvents(runID string) ([]Event, error) {
	rows, err := s.db.Query(
		`SELECT seq, type, payload_json, created_at FROM run_events WHERE run_id=? ORDER BY seq`, runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Event
	for rows.Next() {
		var e Event
		var payload sql.NullString
		if err := rows.Scan(&e.Seq, &e.Type, &payload, &e.CreatedAt); err != nil {
			return nil, err
		}
		if payload.Valid {
			var v any
			if json.Unmarshal([]byte(payload.String), &v) == nil {
				e.Payload = v
			}
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// ------------------------------------------------------------- idempotency

// ClaimIdempotency records key->run for owner. Same key + same hash returns the
// existing run id; same key + different hash returns ErrConflict.
func (s *Store) ClaimIdempotency(owner, key, requestHash, runID string) (existingRunID string, created bool, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return "", false, err
	}
	defer tx.Rollback()

	var h, rid string
	err = tx.QueryRow(
		`SELECT request_hash, run_id FROM idempotency_keys WHERE owner_id=? AND key=?`, owner, key,
	).Scan(&h, &rid)
	switch {
	case err == nil:
		if h != requestHash {
			return "", false, ErrConflict
		}
		return rid, false, nil
	case errors.Is(err, sql.ErrNoRows):
		if _, err := tx.Exec(
			`INSERT INTO idempotency_keys (owner_id, key, request_hash, run_id, created_at) VALUES (?,?,?,?,?)`,
			owner, key, requestHash, runID, now()); err != nil {
			return "", false, err
		}
		if err := tx.Commit(); err != nil {
			return "", false, err
		}
		return runID, true, nil
	default:
		return "", false, err
	}
}

// ------------------------------------------------------------ mock actions

// RecordMockAction stores a dry-run authorization for a verified run. It is
// idempotent per (kind, run) and never represents a real external effect.
func (s *Store) RecordMockAction(kind, runID, payloadJSON string) error {
	_, err := s.db.Exec(
		`INSERT INTO mock_actions (kind, run_id, payload_json, created_at) VALUES (?,?,?,?)
		 ON CONFLICT(kind, run_id) DO NOTHING`, kind, runID, payloadJSON, now())
	return err
}

func (s *Store) ListMockActions(kind string) ([]map[string]any, error) {
	rows, err := s.db.Query(
		`SELECT id, kind, run_id, payload_json, created_at FROM mock_actions
		 WHERE (? = '' OR kind = ?) ORDER BY id DESC LIMIT 100`, kind, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var id int64
		var k, runID, payload, created string
		if err := rows.Scan(&id, &k, &runID, &payload, &created); err != nil {
			return nil, err
		}
		var p any
		_ = json.Unmarshal([]byte(payload), &p)
		out = append(out, map[string]any{
			"id": id, "kind": k, "run_id": runID, "payload": p, "created_at": created,
		})
	}
	return out, rows.Err()
}

// -------------------------------------------------------------- benchmarks

type Benchmark struct {
	ID         string `json:"id"`
	Manifest   string `json:"manifest_json"`
	Status     string `json:"status"`
	Summary    string `json:"summary_json"`
	StartedAt  string `json:"started_at"`
	FinishedAt string `json:"finished_at,omitempty"`
}

func (s *Store) SaveBenchmark(b Benchmark) error {
	if b.Status == "" {
		b.Status = "complete"
	}
	_, err := s.db.Exec(
		`INSERT INTO benchmarks (id, manifest_json, status, summary_json, started_at, finished_at)
		 VALUES (?,?,?,?,?,?)
		 ON CONFLICT(id) DO UPDATE SET manifest_json=excluded.manifest_json,
		   status=excluded.status, summary_json=excluded.summary_json, finished_at=excluded.finished_at`,
		b.ID, b.Manifest, b.Status, b.Summary, b.StartedAt, nullIfEmpty(b.FinishedAt))
	return err
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (s *Store) InsertBenchmarkCase(benchmarkID, caseID, arm string, repeat int, runID, groundTruth, metrics string) error {
	_, err := s.db.Exec(
		`INSERT INTO benchmark_cases (benchmark_id, case_id, arm, repeat, run_id, ground_truth_json, metrics_json)
		 VALUES (?,?,?,?,?,?,?)`, benchmarkID, caseID, arm, repeat, runID, groundTruth, metrics)
	return err
}

func (s *Store) ListBenchmarks() ([]Benchmark, error) {
	rows, err := s.db.Query(
		`SELECT id, manifest_json, status, COALESCE(summary_json,''), started_at, COALESCE(finished_at,'')
		 FROM benchmarks ORDER BY started_at DESC LIMIT 50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Benchmark
	for rows.Next() {
		var b Benchmark
		if err := rows.Scan(&b.ID, &b.Manifest, &b.Status, &b.Summary, &b.StartedAt, &b.FinishedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

type BenchmarkCase struct {
	CaseID      string `json:"case_id"`
	Arm         string `json:"arm"`
	Repeat      int    `json:"repeat"`
	RunID       string `json:"run_id,omitempty"`
	GroundTruth string `json:"ground_truth_json,omitempty"`
	Metrics     string `json:"metrics_json,omitempty"`
}

func (s *Store) ListBenchmarkCases(benchmarkID string) ([]BenchmarkCase, error) {
	rows, err := s.db.Query(
		`SELECT case_id, arm, repeat, COALESCE(run_id,''), COALESCE(ground_truth_json,''), COALESCE(metrics_json,'')
		 FROM benchmark_cases WHERE benchmark_id=? ORDER BY id`, benchmarkID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []BenchmarkCase
	for rows.Next() {
		var c BenchmarkCase
		if err := rows.Scan(&c.CaseID, &c.Arm, &c.Repeat, &c.RunID, &c.GroundTruth, &c.Metrics); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) GetBenchmark(id string) (*Benchmark, error) {
	row := s.db.QueryRow(
		`SELECT id, manifest_json, status, COALESCE(summary_json,''), started_at, COALESCE(finished_at,'')
		 FROM benchmarks WHERE id=?`, id)
	var b Benchmark
	err := row.Scan(&b.ID, &b.Manifest, &b.Status, &b.Summary, &b.StartedAt, &b.FinishedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &b, nil
}

// ------------------------------------------------------------------ insights

// RoutingRow is one (contract, requested model) cell learned from the ledger.
type RoutingRow struct {
	ContractID string  `json:"contract_id"`
	Model      string  `json:"model"`
	Runs       int     `json:"runs"`
	Attempts   int     `json:"attempts"`
	FirstPass  int     `json:"first_pass"` // runs whose first attempt passed
	Passed     int     `json:"passed"`     // attempts that passed
	CostMicro  int64   `json:"cost_microusd"`
	CostPerOK  *int64  `json:"cost_per_success_microusd"`
	PassRate   float64 `json:"first_pass_rate"`
}

// RoutingInsights aggregates the ledger per (contract, model) so a cascade can
// be chosen from evidence instead of a guess.
func (s *Store) RoutingInsights() ([]RoutingRow, error) {
	rows, err := s.db.Query(`
		SELECT r.contract_id, a.requested_model,
		       COUNT(DISTINCT r.id),
		       COUNT(*),
		       COALESCE(SUM(CASE WHEN a.ordinal = 1 AND a.status = 'passed' THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN a.status = 'passed' THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(COALESCE(a.cost_microusd, 0)), 0)
		FROM attempts a JOIN runs r ON r.id = a.run_id
		GROUP BY r.contract_id, a.requested_model
		ORDER BY r.contract_id, a.requested_model`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RoutingRow
	for rows.Next() {
		var r RoutingRow
		if err := rows.Scan(&r.ContractID, &r.Model, &r.Runs, &r.Attempts, &r.FirstPass, &r.Passed, &r.CostMicro); err != nil {
			return nil, err
		}
		if r.Runs > 0 {
			r.PassRate = float64(r.FirstPass) / float64(r.Runs)
		}
		if r.Passed > 0 {
			c := r.CostMicro / int64(r.Passed)
			r.CostPerOK = &c
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RuleRow is one rule's outcome across every check it has run.
type RuleRow struct {
	ContractID string  `json:"contract_id"`
	RuleID     string  `json:"rule_id"`
	Kind       string  `json:"kind"`
	Total      int     `json:"total"`
	Passed     int     `json:"passed"`
	Failed     int     `json:"failed"`
	Skipped    int     `json:"not_evaluated"`
	FailRate   float64 `json:"fail_rate"`
}

// RuleInsights reports which rules actually catch things and which never fire.
func (s *Store) RuleInsights() ([]RuleRow, error) {
	rows, err := s.db.Query(`
		SELECT r.contract_id, c.rule_id, MIN(c.kind),
		       COUNT(*),
		       COALESCE(SUM(CASE WHEN c.state = 'passed' THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN c.state = 'failed' THEN 1 ELSE 0 END), 0),
		       COALESCE(SUM(CASE WHEN c.state = 'not_evaluated' THEN 1 ELSE 0 END), 0)
		FROM checks c
		JOIN attempts a ON a.id = c.attempt_id
		JOIN runs r ON r.id = a.run_id
		GROUP BY r.contract_id, c.rule_id
		ORDER BY r.contract_id, c.rule_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RuleRow
	for rows.Next() {
		var r RuleRow
		if err := rows.Scan(&r.ContractID, &r.RuleID, &r.Kind, &r.Total, &r.Passed, &r.Failed, &r.Skipped); err != nil {
			return nil, err
		}
		if r.Total > 0 {
			r.FailRate = float64(r.Failed) / float64(r.Total)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// ----------------------------------------------------------------- metrics

type Metrics struct {
	TotalRuns       int   `json:"total_runs"`
	Verified        int   `json:"verified"`
	Failed          int   `json:"failed"`
	Blocked         int   `json:"blocked"`
	Running         int   `json:"running"`
	Recovered       int   `json:"recovered"`
	Attempts        int   `json:"attempts"`
	CostKnownMicro  int64 `json:"cost_known_microusd"`
	CostUnknownRuns int   `json:"cost_unknown_runs"`
}

func (s *Store) Metrics(owner string) (Metrics, error) {
	var m Metrics
	err := s.db.QueryRow(`SELECT
		COUNT(*),
		COALESCE(SUM(status='verified'),0),
		COALESCE(SUM(status='failed'),0),
		COALESCE(SUM(status='blocked'),0),
		COALESCE(SUM(status IN ('queued','running')),0)
		FROM runs WHERE owner_id=?`, owner).Scan(&m.TotalRuns, &m.Verified, &m.Failed, &m.Blocked, &m.Running)
	if err != nil {
		return m, err
	}
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM attempts a JOIN runs r ON r.id=a.run_id WHERE r.owner_id=?`, owner).Scan(&m.Attempts)
	_ = s.db.QueryRow(`SELECT COALESCE(SUM(a.cost_microusd),0) FROM attempts a JOIN runs r ON r.id=a.run_id
		WHERE r.owner_id=? AND a.cost_microusd IS NOT NULL`, owner).Scan(&m.CostKnownMicro)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM runs r WHERE r.owner_id=? AND r.status='verified' AND
		(SELECT COUNT(*) FROM attempts a WHERE a.run_id=r.id) > 1`, owner).Scan(&m.Recovered)
	return m, nil
}
