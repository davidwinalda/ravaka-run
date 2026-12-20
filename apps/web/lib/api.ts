export type Preset = {
  id: string;
  contract_id: string;
  contract_version: number;
  input: Record<string, unknown>;
  trusted?: Record<string, unknown>;
  expected?: Record<string, unknown>;
};

export type ContractMeta = {
  id: string;
  version: number;
  hash: string;
  task: string;
  outputSchema: unknown;
  rules: { id: string; kind?: string; class?: string; expr?: string; message?: string; params?: Record<string, unknown> }[];
  policy: Record<string, unknown>;
  mockAction?: string;
  context?: string[];
};

export type Check = {
  rule_id: string;
  kind: string;
  state: "passed" | "failed" | "not_evaluated";
  message?: string;
};

export type AttemptView = {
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

export type RunView = {
  id: string;
  status: "queued" | "running" | "verified" | "failed" | "blocked" | "cancelled";
  contract_id: string;
  contract_version: number;
  contract_hash: string;
  mode: "fixture" | "live";
  model: string;
  attempt_count: number;
  result: unknown;
  failure: { code: string; message: string; failed_rule_ids?: string[] } | null;
  usage: {
    input_tokens: number | null;
    output_tokens: number | null;
    cost_microusd: number | null;
    cost_status: string;
    attempts: number;
  } | null;
  duration_ms: number | null;
  created_at: string;
  started_at?: string;
  finished_at?: string;
};

export type AttemptsResponse = { attempts: AttemptView[]; events: RunEvent[] };

export type ModelInfo = {
  id: string;
  provider: string;
  label: string;
  pricing_status: string;
};

export async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status} ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export async function postJSON<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${res.status} ${text.slice(0, 300)}`);
  }
  return JSON.parse(text) as T;
}

export function usd(microusd: number | null | undefined): string {
  if (microusd === null || microusd === undefined) return "—";
  return `$${(microusd / 1_000_000).toFixed(6)}`;
}

export function shortModel(id: string | null | undefined): string {
  if (!id) return "—";
  const parts = id.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? id;
}
