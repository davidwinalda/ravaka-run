/**
 * Ravaka Run SDK — contract-based execution for AI operations.
 *
 *   import { createClient, createContract } from "@ravakalabs/run";
 *
 *   const Invoice = createContract<{ invoice_id: string; total: number }>({ ... });
 *
 *   const ai = createClient({ baseUrl: "http://localhost:8080" });
 *   await ai.contracts.create(Invoice);                // register once before the first run
 *   const run = await ai.run(Invoice, { input, trusted });
 *   if (run.status === "verified") run.result.total;   // typed
 *   else console.error(ai.explain(run));               // one sentence
 */

// ----------------------------------------------------------------- contracts

export type ContractRule = {
  id: string;
  kind?: "cel" | "authorization" | "protected_facts";
  class?: "source" | "consistency";
  expr?: string;
  message?: string;
  params?: Record<string, unknown>;
};

export type ContractPolicy = {
  maxAttempts?: number;
  maxDurationMs?: number;
  maxCostMicrousd?: number;
  maxOutputTokens?: number;
  retryOn?: string[];
  fallbackModel?: string | null;
  budgetPolicy?: "strict" | "bounded_auto" | "best_effort";
};

export type ContractDefinition = {
  id: string;
  version: number;
  task: string;
  outputSchema: Record<string, unknown>;
  rules?: ContractRule[];
  policy?: ContractPolicy;
  mockAction?: string;
};

/** A contract definition plus its inferred output type. `T` is erased at runtime. */
export type Contract<T = unknown> = {
  readonly id: string;
  readonly version: number;
  readonly key: string;
  readonly definition: ContractDefinition;
  /** phantom type carrier — never set at runtime */
  readonly __output?: T;
};

/** Define a contract in code. Pass the output type as a generic to get a typed result. */
export function defineContract<T = unknown>(definition: ContractDefinition): Contract<T> {
  if (!definition.id) throw new Error("defineContract: id is required");
  if (!definition.version) throw new Error("defineContract: version is required");
  return {
    id: definition.id,
    version: definition.version,
    key: `${definition.id}@${definition.version}`,
    definition,
  };
}

// --------------------------------------------------------------------- types

export type RunStatus = "queued" | "running" | "verified" | "failed" | "blocked" | "cancelled";

export type Failure = {
  code: string;
  message: string;
  failed_rule_ids?: string[];
  hint?: string;
};

export type Usage = {
  input_tokens: number | null;
  output_tokens: number | null;
  cost_microusd: number | null;
  cost_status: "reported" | "estimated" | "unknown";
  attempts: number;
};

type RunBase = {
  id: string;
  contract_id: string;
  contract_version: number;
  contract_hash: string;
  mode: "fixture" | "live";
  model: string;
  attempt_count: number;
  usage: Usage | null;
  duration_ms: number | null;
  created_at: string;
  started_at?: string;
  finished_at?: string;
};

export type VerifiedRun<T = unknown> = RunBase & { status: "verified"; result: T; failure: null };
export type BlockedRun = RunBase & {
  status: "failed" | "blocked" | "cancelled";
  result: null;
  failure: Failure;
};
export type PendingRun = RunBase & { status: "queued" | "running"; result: null; failure: null };
export type Run<T = unknown> = VerifiedRun<T> | BlockedRun | PendingRun;

export type Check = {
  rule_id: string;
  kind: string;
  state: "passed" | "failed" | "not_evaluated";
  message?: string;
};

export type Attempt = {
  attempt: number;
  provider: string;
  requested_model: string;
  served_model: string | null;
  status: string;
  reservation_microusd: number;
  cost_microusd: number | null;
  cost_status: string;
  latency_ms: number | null;
  output_preview: string | null;
  provider_request_id: string | null;
  usage: unknown;
  checks: Check[];
  decision: string | null;
};

export type RunEvent = { seq: number; type: string; payload?: unknown; created_at: string };
export type AttemptsResponse = { attempts: Attempt[]; events: RunEvent[] };

export type RunTarget = Contract<any> | { contract_id: string; contract_version?: number };

export type RunParams = {
  input: unknown;
  trusted?: unknown;
  model?: string;
  mode?: "fixture" | "live";
};

/** Single-object form: ai.run({ contract_id, input, trusted, ... }). */
export type RunRequest = {
  contract_id: string;
  contract_version?: number;
  input: unknown;
  trusted?: unknown;
  model?: string;
  mode?: "fixture" | "live";
};

export type RunOptions = {
  /** Sent as Idempotency-Key. Same key + same body returns the same run. */
  idempotencyKey?: string;
  /** Client-side polling timeout for run(). Does not cancel the server run. */
  timeoutMs?: number;
  /** Max poll interval in ms (default 150; starts at 50 and backs off). */
  pollIntervalMs?: number;
  signal?: AbortSignal;
  /** Called whenever the attempt count changes while polling. */
  onAttempt?: (info: { runId: string; attemptCount: number }) => void;
};

export type RavakaOptions = {
  baseUrl: string;
  apiKey?: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
};

// -------------------------------------------------------------------- errors

export class RavakaError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly body: unknown;
  constructor(status: number, code: string, message: string, body: unknown, hint?: string, docs?: string) {
    super(hint ? `${message} — ${hint}` : message);
    this.name = "RavakaError";
    this.status = status;
    this.code = code;
    this.hint = hint;
    this.docs = docs;
    this.body = body;
  }
}

export class RavakaTimeoutError extends Error {
  readonly runId: string;
  constructor(runId: string, timeoutMs: number) {
    super(
      `run ${runId} did not reach a terminal state within ${timeoutMs}ms — it is still running on the server; ` +
        `call ai.waitForRun("${runId}") or ai.cancelRun("${runId}")`,
    );
    this.name = "RavakaTimeoutError";
    this.runId = runId;
  }
}

const TERMINAL: RunStatus[] = ["verified", "failed", "blocked", "cancelled"];
export const isTerminal = (s: RunStatus): boolean => TERMINAL.includes(s);
export const isVerified = <T>(r: Run<T>): r is VerifiedRun<T> => r.status === "verified";

/** Build a stable idempotency key for one logical step of a workflow. */
export function stepKey(runId: string, step: string | number): string {
  return `run:${runId}:step:${step}`;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// -------------------------------------------------------------------- client

export class Ravaka {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly f: typeof fetch;

  constructor(opts: RavakaOptions) {
    if (!opts?.baseUrl) throw new Error("Ravaka Run: baseUrl is required (e.g. http://localhost:8080)");
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.apiKey = opts.apiKey;
    this.pollIntervalMs = opts.pollIntervalMs ?? 150;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.f = opts.fetch ?? fetch;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { Accept: "application/json", ...extra };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.f(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers(body === undefined ? headers : { "Content-Type": "application/json", ...headers }),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new RavakaError(
        0,
        "TRANSPORT",
        `cannot reach ${this.baseUrl}: ${(e as Error).message}`,
        null,
        "is the server running? try: cd backend && go run ./cmd/server",
      );
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const err = (parsed as { error?: { code?: string; message?: string; hint?: string; docs?: string } })?.error;
      throw new RavakaError(
        res.status,
        err?.code ?? `HTTP_${res.status}`,
        err?.message ?? text.slice(0, 200),
        parsed,
        err?.hint,
        err?.docs,
      );
    }
    return parsed as T;
  }

  // ---- runs

  createRun<T = unknown>(
    target: RunTarget | RunRequest,
    params?: RunParams | RunOptions,
    opts: RunOptions = {},
  ): Promise<Run<T>> {
    const { runParams, options } = splitArgs(params, opts);
    const headers: Record<string, string> = {};
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    return this.request<Run<T>>("POST", "/v1/runs", buildRunBody(target, runParams), headers);
  }

  getRun<T = unknown>(id: string): Promise<Run<T>> {
    return this.request<Run<T>>("GET", `/v1/runs/${encodeURIComponent(id)}`);
  }

  getAttempts(id: string): Promise<AttemptsResponse> {
    return this.request<AttemptsResponse>("GET", `/v1/runs/${encodeURIComponent(id)}/attempts`);
  }

  /** Request cancellation. A run that is already terminal is returned unchanged. */
  cancelRun<T = unknown>(id: string): Promise<Run<T>> {
    return this.request<Run<T>>("POST", `/v1/runs/${encodeURIComponent(id)}/cancel`);
  }

  /** Poll until the run reaches a terminal state. */
  async waitForRun<T = unknown>(id: string, opts: RunOptions = {}): Promise<Run<T>> {
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    const maxInterval = opts.pollIntervalMs ?? this.pollIntervalMs;
    const deadline = Date.now() + timeoutMs;
    let run = await this.getRun<T>(id);
    let lastAttempts = run.attempt_count;
    // Start fast and back off: a run that finishes in ~500 ms should not wait a
    // whole poll interval before the caller notices.
    let interval = Math.min(50, maxInterval);
    while (!isTerminal(run.status)) {
      if (opts.signal?.aborted) throw new RavakaError(0, "ABORTED", "polling aborted", null);
      if (Date.now() > deadline) throw new RavakaTimeoutError(id, timeoutMs);
      await sleep(interval);
      run = await this.getRun<T>(id);
      interval = Math.min(Math.round(interval * 1.6), maxInterval);
      if (opts.onAttempt && run.attempt_count !== lastAttempts) {
        lastAttempts = run.attempt_count;
        opts.onAttempt({ runId: id, attemptCount: run.attempt_count });
      }
    }
    return run;
  }

  /**
   * Submit a run and wait for its terminal state.
   *
   *   ai.run({ contract_id: "invoice.extract", input, trusted })   // one object
   *   ai.run(InvoiceContract, { input, trusted })                  // typed contract
   */
  async run<T = unknown>(
    target: RunTarget | RunRequest,
    params?: RunParams | RunOptions,
    opts: RunOptions = {},
  ): Promise<Run<T>> {
    const { runParams, options } = splitArgs(params, opts);
    const created = await this.createRun<T>(target, runParams, options);
    if (isTerminal(created.status)) return created;
    return this.waitForRun<T>(created.id, options);
  }

  // ---- contracts

  readonly contracts = {
    create: (contract: Contract<any> | ContractDefinition): Promise<{ id: string; version: number; hash: string; created: boolean }> => {
      const def = "definition" in contract ? contract.definition : contract;
      return this.request("POST", "/v1/contracts", def);
    },
    get: (id: string, version: number): Promise<ContractDefinition & { hash: string }> =>
      this.request("GET", `/v1/contracts/${encodeURIComponent(id)}/${version}`),
    list: (): Promise<{ contracts: { id: string; version: number; hash: string }[] }> =>
      this.request("GET", "/v1/contracts"),
  };

  // ---- human-readable explanation of a run

  /**
   * One sentence explaining what happened, suitable for logs or a UI.
   * e.g. "blocked: the refund is larger than the remaining refundable balance (no retry)."
   */
  explain(run: Run<unknown>): string {
    if (run.status === "verified") {
      return run.attempt_count > 1
        ? `verified after ${run.attempt_count} attempts (the earlier answer was rejected and corrected)`
        : "verified on the first attempt";
    }
    const f = run.failure;
    if (!f) return run.status;
    const rules = (f.failed_rule_ids ?? []).join(", ");
    const base = `${run.status}: ${f.message}${rules ? ` [${rules}]` : ""}`;
    const why = EXPLAIN[f.code];
    return why ? `${base} — ${why}` : base;
  }
}

const EXPLAIN: Record<string, string> = {
  authorization_denied: "a permission rule failed; retrying cannot grant permission",
  budget_exceeded: "the next attempt would have exceeded the budget, so it was never dispatched",
  budget_policy_unknown: "the model's price is not known before dispatch, so a hard budget cannot be guaranteed",
  source_inconsistent: "the extraction matches the source, but the document contradicts itself",
  rule_failed: "the answer never satisfied the contract within the attempt limit",
  schema_invalid: "the answer was not valid JSON in the expected shape",
  provider_transient: "the provider failed transiently and the retries were exhausted",
  deadline_exceeded: "the run ran out of its time budget",
  cancelled: "the run was cancelled by request",
};

function toTarget(t: RunTarget | RunRequest): { contract_id: string; contract_version: number } {
  if ("definition" in t) return { contract_id: t.id, contract_version: t.version };
  return { contract_id: t.contract_id, contract_version: t.contract_version ?? 1 };
}

function splitArgs(
  params: RunParams | RunOptions | undefined,
  opts: RunOptions,
): { runParams: RunParams | undefined; options: RunOptions } {
  if (params !== undefined && isRunOptions(params)) {
    return { runParams: undefined, options: params as RunOptions };
  }
  return { runParams: params as RunParams | undefined, options: opts };
}

function isRunOptions(v: unknown): boolean {
  if (v === null || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return !("input" in o);
}

function buildRunBody(target: RunTarget | RunRequest, params?: RunParams): Record<string, unknown> {
  const base = toTarget(target);
  if (params) {
    return {
      ...base,
      input: params.input,
      ...(params.trusted !== undefined ? { trusted: params.trusted } : {}),
      ...(params.model ? { model: params.model } : {}),
      ...(params.mode ? { mode: params.mode } : {}),
    };
  }
  const req = target as RunRequest;
  return {
    ...base,
    input: req.input,
    ...(req.trusted !== undefined ? { trusted: req.trusted } : {}),
    ...(req.model ? { model: req.model } : {}),
    ...(req.mode ? { mode: req.mode } : {}),
  };
}

/** Factory, for symmetry with other SDKs. */
export function createRavaka(opts: RavakaOptions): Ravaka {
  return new Ravaka(opts);
}

export default Ravaka;

// ===========================================================================
// Composable primitives.
//
// Each one does a single job and can be used on its own, or composed into a
// runner. This is the surface we want a developer (or an agent) to reach for
// first; the class above is the transport underneath.
// ===========================================================================

/** $0.05 → 50000 micro-USD. Throws on nonsense so mistakes fail at definition time. */
export function toMicrousd(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) throw new Error(`budget must be a non-negative number of USD, got ${usd}`);
  return Math.round(usd * 1_000_000);
}

export function formatUsd(microusd: number | null | undefined): string {
  if (microusd === null || microusd === undefined) return "—";
  return `$${(microusd / 1_000_000).toFixed(6)}`;
}

// ---- rules ---------------------------------------------------------------

export const createRule = {
  /** A deterministic expression over output / input / trusted. */
  cel(id: string, expr: string, message?: string): ContractRule {
    return { id, kind: "cel", class: "source", expr, message };
  },
  /** A document invariant: failing it means the document is inconsistent, not the model. */
  consistency(id: string, expr: string, message?: string): ContractRule {
    return { id, kind: "cel", class: "consistency", expr, message };
  },
  /** A permission rule. Failure blocks the run and is never retried. */
  authorization(id: string, expr: string, message?: string): ContractRule {
    return { id, kind: "authorization", expr, message };
  },
  /** Named values that must survive a rewrite. */
  protectedFacts(
    id: string,
    params: { field: string; tokens: string; forbidExtra?: ("percent" | "money")[] },
    message?: string,
  ): ContractRule {
    return {
      id,
      kind: "protected_facts",
      message,
      params: {
        field: params.field,
        tokens: params.tokens,
        ...(params.forbidExtra ? { forbid_extra: params.forbidExtra } : {}),
      },
    };
  },
};

// ---- policy --------------------------------------------------------------

export type PolicyOptions = {
  /** Maximum model attempts for the run (1–5). */
  attempts?: number;
  /** Wall-clock limit for the run, in milliseconds. */
  timeoutMs?: number;
  /** Hard budget in USD. Converted to micro-USD for the wire. */
  budgetUsd?: number;
  maxOutputTokens?: number;
  /** "strict" needs a pinned model; "bounded_auto" reserves at the max candidate rate. */
  mode?: "strict" | "bounded_auto" | "best_effort";
  fallbackModel?: string | null;
  retryOn?: string[];
};

/** Build a contract policy with human units. */
export function createPolicy(opts: PolicyOptions = {}): ContractPolicy {
  const p: ContractPolicy = {};
  if (opts.attempts !== undefined) p.maxAttempts = opts.attempts;
  if (opts.timeoutMs !== undefined) p.maxDurationMs = opts.timeoutMs;
  if (opts.budgetUsd !== undefined) p.maxCostMicrousd = toMicrousd(opts.budgetUsd);
  if (opts.maxOutputTokens !== undefined) p.maxOutputTokens = opts.maxOutputTokens;
  if (opts.mode !== undefined) p.budgetPolicy = opts.mode;
  if (opts.fallbackModel !== undefined) p.fallbackModel = opts.fallbackModel;
  if (opts.retryOn !== undefined) p.retryOn = opts.retryOn;
  return p;
}

// ---- contract ------------------------------------------------------------

export type ContractOptions = Omit<ContractDefinition, "policy"> & {
  policy?: ContractPolicy | PolicyOptions;
};

/** Validate a contract locally so mistakes fail before they reach the server. */
export function createContract<T = unknown>(opts: ContractOptions): Contract<T> {
  const problems: string[] = [];
  if (!opts.id) problems.push("id is required");
  if (!opts.version || opts.version < 1) problems.push("version must be >= 1");
  if (!opts.task) problems.push("task is required (tell the model what to do)");
  if (!opts.outputSchema) problems.push("outputSchema is required");

  const rules = opts.rules ?? [];
  const seen = new Set<string>();
  for (const r of rules) {
    if (!r.id) problems.push("every rule needs an id");
    if (seen.has(r.id)) problems.push(`duplicate rule id "${r.id}"`);
    seen.add(r.id);
    const kind = r.kind ?? "cel";
    if (kind === "cel" || kind === "authorization") {
      if (!r.expr) problems.push(`rule "${r.id}" (${kind}) needs an expr`);
    }
    if (kind === "protected_facts" && !(r.params && typeof r.params.field === "string")) {
      problems.push(`rule "${r.id}" (protected_facts) needs params.field`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`createContract(${opts.id ?? "?"}): ${problems.join("; ")}`);
  }

  // A PolicyOptions object uses human units; a ContractPolicy is already wire-shaped.
  const raw = opts.policy ?? {};
  const looksLikeOptions = ["attempts", "timeoutMs", "budgetUsd", "mode"].some((k) => k in raw);
  const policy: ContractPolicy = looksLikeOptions ? createPolicy(raw as PolicyOptions) : (raw as ContractPolicy);

  return defineContract<T>({
    id: opts.id,
    version: opts.version,
    task: opts.task,
    outputSchema: opts.outputSchema,
    rules,
    policy,
    ...(opts.mockAction ? { mockAction: opts.mockAction } : {}),
  });
}

// ---- runner --------------------------------------------------------------

export type RunnerOptions = {
  mode?: "fixture" | "live";
  model?: string;
  /** Default trusted facts for every run of this runner. */
  trusted?: unknown;
  idempotencyKey?: (input: unknown) => string;
  onAttempt?: RunOptions["onAttempt"];
};

export type Runner<T> = {
  readonly contract: Contract<T>;
  run(input: unknown, overrides?: { trusted?: unknown; idempotencyKey?: string; mode?: "fixture" | "live"; model?: string }): Promise<Run<T>>;
  create(input: unknown, overrides?: { trusted?: unknown; idempotencyKey?: string }): Promise<Run<T>>;
};

/**
 * Bind a client + contract + defaults once, then call run(input).
 *
 *   const refunds = createRunner(ai, RefundContract, { mode: "live" });
 *   const run = await refunds.run({ text: "..." }, { trusted: orderRecord });
 */
export function createRunner<T>(client: Ravaka, contract: Contract<T>, defaults: RunnerOptions = {}): Runner<T> {
  const params = (input: unknown, overrides: { trusted?: unknown; mode?: "fixture" | "live"; model?: string } = {}) => ({
    input,
    trusted: overrides.trusted ?? defaults.trusted,
    mode: overrides.mode ?? defaults.mode,
    model: overrides.model ?? defaults.model,
  });
  return {
    contract,
    run: (input, overrides = {}) =>
      client.run<T>(contract, params(input, overrides), {
        idempotencyKey: overrides.idempotencyKey ?? defaults.idempotencyKey?.(input),
        onAttempt: defaults.onAttempt,
      }),
    create: (input, overrides = {}) =>
      client.createRun<T>(contract, params(input, overrides), {
        idempotencyKey: overrides.idempotencyKey ?? defaults.idempotencyKey?.(input),
      }),
  };
}

// ---- receipt -------------------------------------------------------------

export type Receipt = {
  runId: string;
  status: RunStatus;
  attempts: number;
  servedModels: string[];
  reservedUsd: string;
  costUsd: string;
  costStatus: string;
  durationMs: number | null;
  failedRules: string[];
};

/** One object a developer can log or show: what happened, which model served it, what it cost. */
export function createReceipt(run: Run<unknown>, trace?: AttemptsResponse): Receipt {
  const attempts = trace?.attempts ?? [];
  const reserved = attempts.reduce((n, a) => n + a.reservation_microusd, 0);
  return {
    runId: run.id,
    status: run.status,
    attempts: run.attempt_count,
    servedModels: attempts.map((a) => a.served_model ?? "—"),
    reservedUsd: formatUsd(reserved),
    costUsd: formatUsd(run.usage?.cost_microusd),
    costStatus: run.usage?.cost_status ?? "unknown",
    durationMs: run.duration_ms,
    failedRules: run.failure?.failed_rule_ids ?? [],
  };
}

/** Alias kept for symmetry with the other factories. */
export const createClient = createRavaka;
