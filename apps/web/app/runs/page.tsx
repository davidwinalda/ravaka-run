"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { type RunView, getJSON, usd } from "@/lib/api";
import { statusLabel, taskCopy } from "@/lib/labels";

function tone(status: string) {
  if (status === "verified") return "text-verified";
  if (status === "blocked") return "text-blocked";
  if (status === "failed") return "text-warn";
  return "text-subtle";
}

export default function Runs() {
  const [runs, setRuns] = useState<RunView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJSON<{ runs: RunView[] }>("/api/v1/runs?limit=50")
      .then((d) => setRuns(d.runs ?? []))
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
      <p className="mt-1 text-[14px] text-subtle">Every run, with what the AI answered and what we checked.</p>
      {error && <p className="mt-4 font-mono text-[12px] text-blocked">{error}</p>}
      {!runs && !error && <p className="mt-4 text-[13px] text-faint">Loading…</p>}
      {runs && runs.length === 0 && (
        <p className="mt-4 max-w-[60ch] text-[14px] text-subtle">
          No runs yet. Open the <Link href="/playground" className="underline">playground</Link> and
          execute a contract; every attempt is recorded here with its rule outcomes and cost.
        </p>
      )}
      {runs && runs.length > 0 && (
        <table className="mt-4 w-full border-collapse font-mono text-[12px] tnum">
          <thead>
            <tr className="rule-b text-left text-faint">
              <th className="py-2 pr-4 font-normal">run</th>
              <th className="py-2 pr-4 font-normal">task</th>
              <th className="py-2 pr-4 font-normal">status</th>
              <th className="py-2 pr-4 font-normal">att</th>
              <th className="py-2 pr-4 font-normal">mode</th>
              <th className="py-2 pr-4 font-normal">cost</th>
              <th className="py-2 font-normal">created</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="rule-b hover:bg-panel">
                <td className="py-2 pr-4">
                  <Link href={`/runs/${r.id}`} className="font-medium text-ink underline underline-offset-2 hover:no-underline">
                    {r.id.slice(0, 14)}
                  </Link>
                </td>
                <td className="py-2 pr-4">
                  {taskCopy(r.contract_id).name}
                  <span className="ml-2 text-faint">{r.contract_id}</span>
                </td>
                <td className={`py-2 pr-4 ${tone(r.status)}`}>{statusLabel(r.status)}</td>
                <td className="py-2 pr-4">{r.attempt_count}</td>
                <td className="py-2 pr-4 text-subtle">{r.mode}</td>
                <td className="py-2 pr-4">{usd(r.usage?.cost_microusd)}</td>
                <td className="py-2 text-subtle">{r.created_at.slice(11, 19)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
