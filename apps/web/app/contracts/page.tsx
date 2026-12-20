"use client";

import { useEffect, useState } from "react";
import { CodeBlock } from "@/components/Copy";
import { type ContractMeta, getJSON } from "@/lib/api";
import { ruleCopy, taskCopy } from "@/lib/labels";

// The ten tasks live in fixtures/contracts/. The other contracts on this server are
// registered by the apps themselves — there is no fixture file for them.
const PRESET_ORDER = [
  "invoice.extract", "invoice.audit", "content.rewrite", "customer.refund", "agent.deploy", "budget.execute",
  "ticket.triage", "expense.approve", "access.grant", "quote.check", "email.reply",
];
const DEFINED_IN: Record<string, string> = {
  "invoice.intake": "examples/invoice-intake/server.mjs",
  "sql.query": "examples/sql-guard/server.mjs",
};

function fileLabel(c: ContractMeta): string {
  if (PRESET_ORDER.includes(c.id)) return `fixtures/contracts/${c.id}.v${c.version}.json`;
  return DEFINED_IN[c.id] ?? "POST /v1/contracts";
}

function ContractCard({ c }: { c: ContractMeta }) {
  const t = taskCopy(c.id);
  const isPreset = PRESET_ORDER.includes(c.id);
  const definition = {
    id: c.id,
    version: c.version,
    task: c.task,
    outputSchema: c.outputSchema,
    rules: c.rules,
    policy: c.policy,
    ...(c.mockAction ? { mockAction: c.mockAction } : {}),
    ...(c.context && c.context.length > 0 ? { context: c.context } : {}),
  };
  const json = (
    <CodeBlock
      code={JSON.stringify(definition, null, 2)}
      label={`GET /v1/contracts/${c.id}/${c.version}`}
      maxHeight={isPreset ? 360 : 300}
    />
  );

  return (
    <article id={`${c.id}@${c.version}`} className="scroll-mt-6 border-t border-rule pt-8">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-[20px] font-medium">
          <span className="mr-1.5 text-subtle">{t.icon}</span>
          {t.name}
        </h2>
        <span className="font-mono text-[12px] text-faint">
          {c.id}@{c.version}
        </span>
      </div>
      {t.blurb && <p className="mt-2 max-w-[70ch] text-[14px] leading-6 text-subtle">{t.blurb}</p>}

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div>
          <div className="text-[12px] text-faint">What it checks</div>
          <ul className="mt-2 space-y-1.5">
            {c.rules.map((r) => (
              <li key={r.id} className="text-[14px] leading-5">
                <span className="mr-1.5 text-verified">✓</span>
                {ruleCopy(r.id).title}
                <span className="ml-2 font-mono text-[11px] text-faint">{r.id}</span>
              </li>
            ))}
          </ul>

          <div className="mt-5 text-[12px] text-faint">The limits it sets</div>
          <ul className="mt-2 space-y-1 text-[13px] text-subtle">
            <li>at most {String(c.policy.maxAttempts)} attempts</li>
            <li>at most {String(c.policy.maxDurationMs)} ms per run</li>
            <li>at most ${(Number(c.policy.maxCostMicrousd) / 1_000_000).toFixed(2)} per run</li>
            <li>budget mode: {String(c.policy.budgetPolicy)}</li>
          </ul>
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[12px] text-faint">
              {isPreset ? "The contract file a developer writes" : "Registered by the app"}
            </div>
            <code className="font-mono text-[11px] text-faint">{fileLabel(c)}</code>
          </div>
          {isPreset ? (
            json
          ) : (
            <details className="mt-2 border border-border bg-panel">
              <summary className="cursor-pointer px-3 py-2 font-mono text-[12px] text-subtle hover:text-ink">
                show the full contract JSON
              </summary>
              <div className="border-t border-border p-2">{json}</div>
            </details>
          )}
          <details className="mt-3">
            <summary className="cursor-pointer font-mono text-[11px] text-faint hover:text-ink">
              create this version over HTTP
            </summary>
            <CodeBlock
              code={`curl -s -X POST http://localhost:8080/v1/contracts \\
  -H 'Content-Type: application/json' \\
  -d '${JSON.stringify(definition)}'`}
              label="POST /v1/contracts (immutable per id+version)"
              maxHeight={160}
            />
          </details>
        </div>
      </div>
    </article>
  );
}

export default function Contracts() {
  const [list, setList] = useState<ContractMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const meta = await getJSON<{ contracts: { id: string; version: number }[] }>("/api/v1/contracts");
        const detail = await Promise.all(
          meta.contracts.map((x) => getJSON<ContractMeta>(`/api/v1/contracts/${x.id}/${x.version}`)),
        );
        const rank = (id: string) => {
          const i = PRESET_ORDER.indexOf(id);
          return i === -1 ? PRESET_ORDER.length + (id < "sql.query" ? 0 : 1) : i;
        };
        detail.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id) || a.version - b.version);
        setList(detail);
      } catch (e) {
        setError(String(e));
      }
    })();
  }, []);

  const presets = list?.filter((c) => PRESET_ORDER.includes(c.id)) ?? [];
  const appContracts = list?.filter((c) => !PRESET_ORDER.includes(c.id)) ?? [];

  return (
    <div className="max-w-5xl">
      <h1 className="text-3xl font-semibold tracking-tight">Contracts</h1>
      <p className="mt-2 max-w-[74ch] text-[15px] leading-6 text-subtle">
        A contract is what a developer writes once and the engine enforces on every run: the shape of the
        answer, the rules it must satisfy, and the limits it runs under. Every contract on this server,
        read from{" "}
        <code className="font-mono text-[13px]">GET /v1/contracts</code> — immutable per{" "}
        <code className="font-mono text-[13px]">id@version</code>, hashed on arrival.
      </p>

      <div className="mt-8">
        {error && <p className="text-[13px] text-blocked">{error}</p>}
        {!list && !error && <p className="text-[13px] text-faint">Loading…</p>}
        {list && (
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-faint">
                <th className="py-2 pr-4 font-normal">contract</th>
                <th className="py-2 pr-4 font-normal">what it is</th>
                <th className="py-2 pr-4 font-normal">rules</th>
                <th className="py-2 pr-4 font-normal">attempts</th>
                <th className="py-2 pr-4 font-normal">max cost</th>
                <th className="py-2 font-normal">budget</th>
              </tr>
            </thead>
            <tbody>
              {[...presets, ...appContracts].map((c) => (
                <tr key={`${c.id}@${c.version}`} className="border-b border-border">
                  <td className="py-2 pr-4 font-mono text-[12px]">
                    <a href={`#${c.id}@${c.version}`} className="underline underline-offset-2 hover:no-underline">
                      {c.id}@{c.version}
                    </a>
                  </td>
                  <td className="py-2 pr-4 text-subtle">{taskCopy(c.id).name}</td>
                  <td className="tnum py-2 pr-4 font-mono text-[12px]">{c.rules.length}</td>
                  <td className="tnum py-2 pr-4 font-mono text-[12px]">{String(c.policy.maxAttempts)}</td>
                  <td className="tnum py-2 pr-4 font-mono text-[12px]">
                    ${(Number(c.policy.maxCostMicrousd) / 1_000_000).toFixed(2)}
                  </td>
                  <td className="py-2 font-mono text-[12px] text-subtle">{String(c.policy.budgetPolicy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {presets.length > 0 && (
        <h2 className="mt-12 text-[12px] font-normal text-faint">
          The fixture contracts — <code className="font-mono">fixtures/contracts/</code>
        </h2>
      )}
      <div className="mt-4 space-y-10">
        {presets.map((c) => (
          <ContractCard key={`${c.id}@${c.version}`} c={c} />
        ))}
      </div>

      {appContracts.length > 0 && (
        <>
          <h2 className="mt-12 text-[12px] font-normal text-faint">
            Used by the apps — registered by the app server on boot
          </h2>
          <div className="mt-4 space-y-10">
            {appContracts.map((c) => (
              <ContractCard key={`${c.id}@${c.version}`} c={c} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
