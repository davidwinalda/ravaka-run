-- Ravaka Run v0.1 schema. Money is integer micro-USD. Timestamps are UTC ISO 8601.

CREATE TABLE IF NOT EXISTS contracts (
  owner_id        TEXT NOT NULL DEFAULT 'local',
  id              TEXT NOT NULL,
  version         INTEGER NOT NULL,
  hash            TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  PRIMARY KEY (owner_id, id, version)
);

CREATE TABLE IF NOT EXISTS runs (
  id               TEXT PRIMARY KEY,
  owner_id         TEXT NOT NULL DEFAULT 'local',
  contract_id      TEXT NOT NULL,
  contract_version INTEGER NOT NULL,
  contract_hash    TEXT NOT NULL,
  mode             TEXT NOT NULL,              -- fixture | live
  model            TEXT NOT NULL,
  status           TEXT NOT NULL,              -- queued|running|verified|failed|blocked|cancelled
  input_json       TEXT NOT NULL,
  trusted_json     TEXT,
  policy_json      TEXT NOT NULL,
  result_json      TEXT,
  failure_json     TEXT,
  usage_json       TEXT,
  duration_ms      INTEGER,
  created_at       TEXT NOT NULL,
  started_at       TEXT,
  finished_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_owner_status_time ON runs(owner_id, status, created_at);

CREATE TABLE IF NOT EXISTS attempts (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id              TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  ordinal             INTEGER NOT NULL,
  requested_model     TEXT NOT NULL,
  served_model        TEXT,
  provider            TEXT NOT NULL,
  status              TEXT NOT NULL,           -- reserved|calling|validating|passed|rejected|provider_error|uncertain
  prompt_hash         TEXT,
  output_preview      TEXT,
  provider_request_id TEXT,
  usage_json          TEXT,
  reservation_microusd INTEGER NOT NULL DEFAULT 0,
  cost_microusd       INTEGER,
  cost_status         TEXT NOT NULL DEFAULT 'unknown', -- reported|estimated|unknown
  latency_ms          INTEGER,
  decision            TEXT,
  created_at          TEXT NOT NULL,
  finished_at         TEXT,
  UNIQUE(run_id, ordinal)
);
CREATE INDEX IF NOT EXISTS idx_attempts_run ON attempts(run_id);

CREATE TABLE IF NOT EXISTS checks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  rule_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  state      TEXT NOT NULL,                    -- passed|failed|not_evaluated
  message    TEXT
);
CREATE INDEX IF NOT EXISTS idx_checks_attempt ON checks(attempt_id);

CREATE TABLE IF NOT EXISTS run_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq          INTEGER NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE(run_id, seq)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  owner_id     TEXT NOT NULL,
  key          TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  run_id       TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (owner_id, key)
);

CREATE TABLE IF NOT EXISTS demo_quota (
  session_id        TEXT NOT NULL,
  period            TEXT NOT NULL,
  reserved_microusd INTEGER NOT NULL DEFAULT 0,
  consumed_microusd INTEGER NOT NULL DEFAULT 0,
  run_count         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, period)
);

CREATE TABLE IF NOT EXISTS benchmarks (
  id           TEXT PRIMARY KEY,
  manifest_json TEXT NOT NULL,
  status       TEXT NOT NULL,
  summary_json TEXT,
  started_at   TEXT NOT NULL,
  finished_at  TEXT
);

CREATE TABLE IF NOT EXISTS benchmark_cases (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  benchmark_id       TEXT NOT NULL REFERENCES benchmarks(id) ON DELETE CASCADE,
  case_id            TEXT NOT NULL,
  arm                TEXT NOT NULL,
  repeat             INTEGER NOT NULL DEFAULT 0,
  run_id             TEXT,
  ground_truth_json  TEXT,
  metrics_json       TEXT
);
CREATE INDEX IF NOT EXISTS idx_benchmark_cases ON benchmark_cases(benchmark_id, arm);

CREATE TABLE IF NOT EXISTS mock_actions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL,
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  payload_json TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE(kind, run_id)
);
