"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  type AttemptsResponse,
  type RunView,
  getJSON,
  shortModel,
  usd,
} from "@/lib/api";
import { statusLabel, taskCopy } from "@/lib/labels";

function tone(s: string) {
  if (s === "verified" || s === "passed") return "text-verified";
  if (s === "blocked" || s === "rejected") return "text-blocked";
  if (s === "failed" || s === "provider_error") return "text-warn";
  return "text-subtle";
}

export default function RunDetail() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [run, setRun] = useState<RunView | null>(null);
  const [trace, setTrace] = useState<AttemptsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const r = await getJSON<RunView>(`/api/v1/runs/${id}`);
        setRun(r);
        const t = await getJSON<AttemptsResponse>(`/api/v1/runs/${id}/attempts`);
        setTrace(t);
      } catch (e) {
        setError(String(e));
      }
    })();
  }, [id]);

  if (error) return <p className="font-mono text-[12px] text-blocked">{error}</p>;
  if (!run) return <p className="font-mono text-[12px] text-faint">loading…</p>;

  return (
    <div className="max-w-4xl">
      <Link href="/runs" className="font-mono text-[12px] text-faint hover:text-ink">
        ← runs
      </Link>
      <div className="mt-3 flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{taskCopy(run.contract_id).name}</h1>
        <span className={`text-[14px] ${tone(run.status)}`}>{statusLabel(run.status)}</span>
        <span className="font-mono text-[12px] text-faint">
          {run.mode === "fixture" ? "demo script" : "real model"}
        </span>
      </div>
      <p className="mt-1 max-w-[70ch] text-[14px] text-subtle">{taskCopy(run.contract_id).blurb}</p>
      <p className="mt-1 font-mono text-[12px] text-faint">{run.id}</p>

      <dl className="mt-4 grid grid-cols-2 gap-x-8 gap-y-1 font-mono text-[12px] md:grid-cols-3">
        <div><dt className="text-faint">contract</dt><dd>{run.contract_id}@{run.contract_version}</dd></div>
        <div><dt className="text-faint">contract hash</dt><dd>{run.contract_hash.slice(0, 16)}</dd></div>
        <div><dt className="text-faint">requested model</dt><dd>{shortModel(run.model)}</dd></div>
        <div><dt className="text-faint">attempts</dt><dd>{run.attempt_count}</dd></div>
        <div><dt className="text-faint">duration</dt><dd>{run.duration_ms ?? "—"} ms</dd></div>
        <div>
          <dt className="text-faint">cost</dt>
          <dd>{usd(run.usage?.cost_microusd)} {run.usage?.cost_status ?? ""}</dd>
        </div>
      </dl>

      {run.failure && (
        <div className="mt-6 border-l-2 border-blocked bg-panel p-3">
          <div className="font-mono text-[13px] text-blocked">{run.failure.code}</div>
          <div className="mt-1 text-[13px] text-subtle">{run.failure.message}</div>
          {run.failure.failed_rule_ids && (
            <div className="mt-1 font-mono text-[12px] text-faint">
              {run.failure.failed_rule_ids.join(", ")}
            </div>
          )}
        </div>
      )}

      {run.result !== null && run.result !== undefined && (
        <div className="mt-6">
          <div className="font-mono text-[12px] text-faint">verified result</div>
          <pre className="mt-2 overflow-x-auto border border-rule bg-panel p-2 font-mono text-[12px] leading-5">
            {JSON.stringify(run.result, null, 2)}
          </pre>
        </div>
      )}

      {trace && (
        <div className="mt-8 space-y-6">
          {trace.attempts.map((a) => (
            <div key={a.attempt}>
              <div className="flex flex-wrap items-baseline gap-3 font-mono text-[12px]">
                <span>att_{a.attempt}</span>
                <span className={tone(a.status)}>{a.status}</span>
                <span className="text-faint">requested {shortModel(a.requested_model)}</span>
                <span className="text-faint">served {shortModel(a.served_model)}</span>
                <span className="text-faint">reserved {usd(a.reservation_microusd)}</span>
                <span className="text-faint">cost {usd(a.cost_microusd)} {a.cost_status}</span>
                {a.decision && <span className="text-subtle">decision {a.decision}</span>}
              </div>
              <table className="mt-2 w-full border-collapse font-mono text-[12px]">
                <tbody>
                  {a.checks.map((c) => (
                    <tr key={c.rule_id + c.kind} className="rule-b">
                      <td className="w-24 py-1 pr-3 text-faint">{c.kind}</td>
                      <td className="py-1 pr-3">{c.rule_id}</td>
                      <td className={`w-28 py-1 pr-3 ${tone(c.state)}`}>
                        {c.state === "not_evaluated" ? "—" : c.state}
                      </td>
                      <td className="py-1 text-subtle">{c.message ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <div>
            <div className="font-mono text-[12px] text-faint">events</div>
            <ul className="mt-2 space-y-1 font-mono text-[11px] text-subtle">
              {trace.events.map((e) => (
                <li key={e.seq}>
                  <span className="text-faint">{e.seq}</span> {e.type}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
