"use client";

import { useCallback, useEffect, useState } from "react";

export type HeroAttempt = {
  attempt: number;
  status: string;
  decision: string | null;
  served_model: string | null;
  cost_microusd: number | null;
  cost_status: string;
  checks: { rule_id: string; state: string; message?: string }[];
};

export type HeroScenario = {
  preset_id: string;
  label: string;
  contract_id: string;
  contract_version: number;
  run_id: string;
  status: string;
  mode: string;
  attempt_count: number;
  result: Record<string, unknown> | null;
  failure: { code: string; failed_rule_ids?: string[]; message?: string } | null;
  usage: { cost_microusd: number | null; cost_status: string } | null;
  duration_ms: number | null;
  recorded_at: string | null;
  attempts: HeroAttempt[];
};

const rp = (n?: number) => (typeof n === "number" ? "Rp" + n.toLocaleString("id-ID") : "—");
const usd = (m: number | null | undefined) => (m === null || m === undefined ? "—" : `$${(m / 1_000_000).toFixed(6)}`);

/** One short line for whatever the contract returned. */
function summarize(contractId: string, result: Record<string, unknown> | null): string {
  if (!result) return "—";
  if (contractId === "invoice.extract" && typeof result.total === "number") return rp(result.total);
  if (typeof result.action === "string") {
    const amount = typeof result.amount === "number" && result.amount > 0 ? ` ${rp(result.amount)}` : "";
    return `${result.action}${amount}`;
  }
  if (typeof result.tool === "string") return `${result.tool} → ${String(result.environment ?? "?")}`;
  if (typeof result.rewrite === "string") return "rewrite accepted";
  if (typeof result.reply === "string") return "reply accepted";
  if (typeof result.team === "string") return `${String(result.team)} · ${String(result.priority ?? "")}`.trim();
  if (typeof result.total === "number") return rp(result.total);
  if (typeof result.result === "string") return result.result.slice(0, 28);
  return Object.keys(result).slice(0, 3).join(", ") || "—";
}

/**
 * The landing receipt. It replays one of the recorded live runs in `lib/hero-runs.json`
 * — real runs, recorded once against the server, so "run another" costs nothing.
 * Live inference still happens in /playground and in the three apps.
 */
export function HeroReceipt({
  scenarios,
  recordedAt,
}: {
  scenarios: HeroScenario[];
  recordedAt: string;
}) {
  const [current, setCurrent] = useState<HeroScenario | null>(null);

  const pick = useCallback(
    (notId?: string) => {
      if (scenarios.length === 0) return;
      const pool = scenarios.length > 1 ? scenarios.filter((s) => s.preset_id !== notId) : scenarios;
      setCurrent(pool[Math.floor(Math.random() * pool.length)]);
    },
    [scenarios],
  );

  useEffect(() => {
    // ?scenario=<preset id> pins one (demos, screenshots); otherwise random on every load.
    const wanted = new URLSearchParams(window.location.search).get("scenario");
    const pinned = wanted ? scenarios.find((s) => s.preset_id === wanted) : undefined;
    setCurrent(pinned ?? scenarios[Math.floor(Math.random() * scenarios.length)] ?? null);
  }, [scenarios]);

  if (!current) {
    return (
      <div data-testid="hero-receipt" className="rounded-card border border-rule-strong bg-panel px-5 py-6 font-mono text-[12px] text-faint">
        loading a recorded run…
      </div>
    );
  }

  const verified = current.status === "verified";
  const escalated = current.failure?.code === "source_inconsistent";
  const stamp = verified ? "VERIFIED" : escalated ? "ESCALATED" : current.status.toUpperCase();
  const stampTone = verified
    ? "border-verified text-verified"
    : escalated
      ? "border-warn text-warn"
      : "border-blocked text-blocked";
  const index = scenarios.findIndex((s) => s.preset_id === current.preset_id);
  const recordedDay = (recordedAt ?? "").slice(0, 10);

  return (
    <div data-testid="hero-receipt" className="relative rounded-card border border-rule-strong bg-panel">
      {/* receipt header */}
      <div className="flex items-baseline rounded-t-card border-b border-dashed border-rule-strong px-5 py-3 font-mono text-[11px] uppercase tracking-[0.14em] text-subtle">
        <span>ravaka run · receipt</span>
        <span className="ml-auto normal-case tracking-normal text-faint">{current.run_id}</span>
      </div>

      <div className="px-5 py-4 font-mono text-[12px] leading-5">
        <div className="flex justify-between gap-4 text-subtle">
          <span>task</span>
          <span className="text-ink">{current.label}</span>
        </div>
        <div className="flex justify-between gap-4 text-subtle">
          <span>contract</span>
          <span>
            {current.contract_id}@{current.contract_version}
          </span>
        </div>
        <div className="flex justify-between gap-4 text-subtle">
          <span>mode</span>
          <span>live · recorded {recordedDay}</span>
        </div>

        <div className="mt-4 space-y-3 border-t border-dashed border-rule-strong pt-4">
          {current.attempts.length === 0 && (
            <div className="text-blocked">
              {current.failure?.code ?? current.status}
              {current.failure?.failed_rule_ids?.length ? ` · ${current.failure.failed_rule_ids.join(", ")}` : ""}
              <div className="text-faint">blocked before the model was called · 0 attempts</div>
            </div>
          )}

          {current.attempts.map((a) => (
            <div key={a.attempt} className="flex gap-3">
              <span className="w-5 text-faint">{a.attempt}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className={a.status === "passed" ? "text-verified" : "text-blocked"}>
                    {a.status === "passed" ? "✓ accepted" : "✗ rejected"}
                  </span>
                  {a.decision && <span className="text-faint">→ {a.decision}</span>}
                </div>
                {a.checks
                  .filter((c) => c.state !== "passed")
                  .map((c) => (
                    <div key={c.rule_id} className="text-blocked">
                      {c.rule_id}: {c.message ?? "failed"}
                    </div>
                  ))}
                <div className="text-faint">
                  {(a.served_model ?? "—").split("/").pop()} · {usd(a.cost_microusd)} {a.cost_status}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-1 border-t border-dashed border-rule-strong pt-4">
          <div className="flex justify-between gap-4">
            <span className="text-subtle">result</span>
            <span className={`tnum truncate text-[13px] ${verified ? "" : "text-faint"}`}>
              {verified ? summarize(current.contract_id, current.result) : "—"}
            </span>
          </div>
          {!verified && current.failure && (
            <div className="flex justify-between gap-4">
              <span className="text-subtle">failure</span>
              <span className={`truncate ${escalated ? "text-warn" : "text-blocked"}`}>
                {current.failure.code}
                {current.failure.failed_rule_ids?.length ? ` · ${current.failure.failed_rule_ids[0]}` : ""}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-subtle">attempts</span>
            <span className="tnum">{current.attempt_count}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-subtle">cost</span>
            <span className="tnum">
              {usd(current.usage?.cost_microusd)} {current.usage?.cost_status ?? ""}
            </span>
          </div>
          {escalated && (
            <div className="pt-1 text-[11px] leading-4 text-warn">
              sent to a human — a retry cannot fix a document whose numbers contradict each other
            </div>
          )}
        </div>
      </div>

      {/* the stamp */}
      <div
        className={`pointer-events-none absolute -bottom-4 right-6 -rotate-[6deg] border-[3px] px-3 py-1 font-mono text-[13px] font-semibold uppercase tracking-[0.18em] ${stampTone}`}
        style={{ background: "var(--color-paper)" }}
      >
        {stamp}
      </div>

      <div className="flex items-center gap-3 rounded-b-card border-t border-rule bg-paper px-5 py-2.5 font-mono text-[11.5px]">
        <button
          onClick={() => pick(current.preset_id)}
          disabled={scenarios.length < 2}
          className="rounded-lg border border-rule-strong px-2.5 py-1 text-ink hover:border-ink hover:bg-panel disabled:opacity-40"
        >
          run another
        </button>
        <span className="text-faint">
          scenario {index + 1} of {scenarios.length} · recorded live · replay is $0
        </span>
      </div>
    </div>
  );
}
