import { CodeBlock } from "@/components/Copy";

export const metadata = { title: "HTTP API — Ravaka Run docs" };

const ENDPOINTS: [string, string, string][] = [
  ["GET", "/healthz", "Readiness and database check"],
  ["GET", "/v1/models", "Allowlisted models, pricing status, live flag"],
  ["GET", "/v1/contracts", "Contract metadata"],
  ["POST", "/v1/contracts", "Create an immutable contract version (validated, hashed)"],
  ["POST", "/v1/contracts/draft", "{ description } → a validated contract drafted by the model"],
  ["GET", "/v1/contracts/{id}/{version}", "Full contract: schema, rules, policy, hash"],
  ["GET", "/v1/presets", "Curated cases with inputs and trusted facts"],
  ["POST", "/v1/runs", "Create a run (202). Honours Idempotency-Key"],
  ["GET", "/v1/runs/{id}", "State, result, failure, usage"],
  ["GET", "/v1/runs/{id}/attempts", "Ordered attempts with checks and events"],
  ["POST", "/v1/runs/{id}/cancel", "Request cancellation"],
  ["GET", "/v1/runs?limit=&cursor=", "Run history, newest first"],
  ["GET", "/v1/metrics", "Counts, recovered, known cost"],
  ["GET", "/v1/insights/routing", "Per (contract, model): pass@1, cost per success → cascade"],
  ["GET", "/v1/insights/rules", "Per rule: checks, passed, failed, never-failed / never-passed"],
  ["GET", "/v1/benchmarks[/{id}]", "Saved benchmark summaries / per-case rows"],
];

const ERRORS: [string, string, string][] = [
  ["409", "IDEMPOTENCY_CONFLICT", "same key, different request body"],
  ["402", "budget_exceeded (run)", "per-run or global cap hit"],
  ["400", "INVALID_CONTRACT", "the contract did not parse or compile"],
  ["409", "CONTRACT_CONFLICT", "id@version exists with a different definition"],
  ["503", "LIVE_DISABLED", "live inference is off on this server"],
  ["404", "NOT_FOUND", "run or contract does not exist"],
];

export default function Api() {
  return (
    <div className="max-w-[760px]">
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight">HTTP API</h1>
      <p className="mt-3 text-[16px] leading-7 text-subtle">
        Everything the SDKs do, as requests. Any language can call it.
      </p>

      <h2 id="a-run-in-three-steps" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        A run in three steps
      </h2>
      <CodeBlock
        label="curl"
        code={`# 1. create a run (202, queued)
curl -s -X POST localhost:8080/v1/runs \\
  -H 'Content-Type: application/json' \\
  -H 'Idempotency-Key: ticket-4412' \\
  -d '{
    "contract_id": "invoice.extract", "contract_version": 1, "mode": "fixture",
    "input":   { "text": "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
    "trusted": { "source": { "invoice_id": "INV-2026-001", "subtotal": 10000000,
                             "tax": 1100000, "total": 11100000, "currency": "IDR" } }
  }'

# 2. read the result
curl -s localhost:8080/v1/runs/$RUN_ID

# 3. read the evidence
curl -s localhost:8080/v1/runs/$RUN_ID/attempts`}
      />

      <h2 id="endpoints" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Endpoints</h2>
      <table className="mt-3 w-full border-collapse text-[13.5px]">
        <thead>
          <tr className="border-b border-border text-left text-[12px] text-faint">
            <th className="py-2 pr-4 font-normal">Method</th>
            <th className="py-2 pr-4 font-normal">Path</th>
            <th className="py-2 font-normal">Purpose</th>
          </tr>
        </thead>
        <tbody>
          {ENDPOINTS.map(([m, p, d]) => (
            <tr key={m + p} className="border-b border-border">
              <td className="py-2 pr-4 font-mono text-[12px] text-subtle">{m}</td>
              <td className="py-2 pr-4 font-mono text-[12px]">{p}</td>
              <td className="py-2 text-subtle">{d}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="error-codes" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Error codes</h2>
      <table className="mt-3 w-full border-collapse text-[13.5px]">
        <tbody>
          {ERRORS.map(([s, c, n]) => (
            <tr key={c} className="border-b border-border">
              <td className="w-[60px] py-2 pr-4 font-mono text-[12px]">{s}</td>
              <td className="w-[220px] py-2 pr-4 font-mono text-[12px]">{c}</td>
              <td className="py-2 text-subtle">{n}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="semantics" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Semantics</h2>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7 text-subtle">
        <li><span className="text-foreground">Run states</span>: queued → running → verified | failed | blocked | cancelled. Terminal runs never change.</li>
        <li><span className="text-foreground">Only a verified run carries a result.</span> A rejected candidate is visible only in the attempt trace.</li>
        <li><span className="text-foreground">Recoverable</span> failures (schema, source rule, provider transient) retry with feedback up to <code className="font-mono text-[13px]">maxAttempts</code>.</li>
        <li><span className="text-foreground">Terminal</span> failures never retry: authorization denied, budget exceeded, unknown price, inconsistent facts, no progress.</li>
        <li><span className="text-foreground">Budget</span> is reserved before dispatch; a finished attempt releases the difference between reservation and reconciled cost.</li>
      </ul>
    </div>
  );
}
