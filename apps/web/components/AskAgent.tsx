"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Rule = { id: string; kind?: string; class?: string; expr?: string; message?: string; params?: Record<string, unknown> };
type Definition = {
  id: string;
  version: number;
  task: string;
  outputSchema: unknown;
  rules?: Rule[];
  policy?: Record<string, unknown>;
};
type Draft = { valid: boolean; attempts: number; hash: string; contract: Definition };

const EXAMPLES = [
  "Build me a contract so a refund can never exceed what the customer can still get back.",
  "The invoice total must add up and match our invoice record.",
  "A rewritten ad must keep the price, the discount, the date and the link.",
  "Only deploy to staging — production needs a human approval.",
];

const PRIMITIVES = [
  { n: "createContract", g: "▣", d: "Defines the operation: id, version, task, output shape." },
  { n: "createRule.authorization", g: "⛔", d: "Permissions. A failure blocks the run and is never retried." },
  { n: "createRule.consistency", g: "✓", d: "The numbers must agree with each other." },
  { n: "createPolicy", g: "◷", d: "Attempts, timeout, budget — in USD and milliseconds." },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Render the drafted contract as the code an agent would have written. */
function contractToCode(c: Definition): string {
  const varName = c.id.replace(/[^a-zA-Z0-9]/g, "_");
  const rules = (c.rules ?? []).map((r) => {
    const kind = r.kind ?? "cel";
    if (kind === "protected_facts") {
      const p = r.params ?? {};
      return `    createRule.protectedFacts(${JSON.stringify(r.id)}, { field: ${JSON.stringify(p.field)}, tokens: ${JSON.stringify(p.tokens)}${p.forbid_extra ? `, forbidExtra: ${JSON.stringify(p.forbid_extra)}` : ""} })`;
    }
    const helper = kind === "authorization" ? "authorization" : r.class === "consistency" ? "consistency" : "cel";
    return `    createRule.${helper}(${JSON.stringify(r.id)}, ${JSON.stringify(r.expr ?? "")}, ${JSON.stringify(r.message ?? "")})`;
  });
  const p = c.policy ?? {};
  const policyBits: string[] = [];
  if (p.maxAttempts) policyBits.push(`attempts: ${p.maxAttempts}`);
  if (p.maxDurationMs) policyBits.push(`timeoutMs: ${p.maxDurationMs}`);
  if (typeof p.maxCostMicrousd === "number") policyBits.push(`budgetUsd: ${(p.maxCostMicrousd / 1_000_000).toFixed(2)}`);
  if (p.maxOutputTokens) policyBits.push(`maxOutputTokens: ${p.maxOutputTokens}`);
  if (p.budgetPolicy) policyBits.push(`mode: ${JSON.stringify(p.budgetPolicy)}`);

  const schema = JSON.stringify(c.outputSchema, null, 2)
    .split("\n")
    .map((l, i) => (i === 0 ? l : "  " + l))
    .join("\n");

  return `const ${varName} = createContract({
  id: ${JSON.stringify(c.id)}, version: ${c.version},
  task: ${JSON.stringify(c.task)},
  outputSchema: ${schema},
  rules: [
${rules.join(",\n")}
  ],
  policy: createPolicy({ ${policyBits.join(", ")} }),
});`;
}

export function AskAgent() {
  const [text, setText] = useState(EXAMPLES[0]);
  const [phase, setPhase] = useState<"idle" | "drafting" | "building" | "done" | "error">("idle");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stage, setStage] = useState(-1);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [registered, setRegistered] = useState<{ id: string; version: number; created: boolean } | null>(null);
  const [liveEnabled, setLiveEnabled] = useState(false);
  const running = useRef(false);
  const liveRef = useRef<boolean | null>(null);

  // resolve the live flag before drafting (the auto-run fires before the fetch lands)
  async function isLive(): Promise<boolean> {
    if (liveRef.current !== null) return liveRef.current;
    try {
      const m = (await (await fetch("/api/v1/models")).json()) as { live_enabled?: boolean };
      liveRef.current = Boolean(m.live_enabled);
    } catch {
      liveRef.current = false;
    }
    setLiveEnabled(liveRef.current);
    return liveRef.current;
  }

  useEffect(() => {
    void isLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("ask") === "1") void send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send() {
    const q = text.trim();
    if (q.length < 8 || running.current) return;
    running.current = true;
    const live = await isLive();
    setPhase("drafting");
    setDraft(null);
    setStage(-1);
    setLines([]);
    setError(null);
    setRegistered(null);
    try {
      const res = await fetch("/api/v1/contracts/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: q, mode: live ? "live" : "fixture" }),
      });
      if (!res.ok) {
        const body = await res.text();
        let detail = body.slice(0, 160);
        try {
          const parsed = JSON.parse(body) as { problems?: string[]; error?: { message?: string } };
          if (parsed.problems?.length) detail = parsed.problems[0].slice(0, 220);
          else if (parsed.error?.message) detail = parsed.error.message;
        } catch { /* keep raw text */ }
        throw new Error(`${res.status} ${detail}`);
      }
      const d = (await res.json()) as Draft;
      setDraft(d);
      setPhase("building");

      // 1 — the primitive cards light up one by one
      for (let i = 0; i < PRIMITIVES.length; i++) {
        await sleep(260);
        setStage(i);
      }
      // 2 — the file is written, line by line
      const all = contractToCode(d.contract).split("\n");
      for (let i = 0; i < all.length; i++) {
        await sleep(22);
        setLines(all.slice(0, i + 1));
      }
      await sleep(120);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    } finally {
      running.current = false;
    }
  }

  async function register() {
    if (!draft) return;
    // A live draft can reuse an id the repo already ships (e.g. customer.refund@1 with a
    // different shape). Contracts are immutable per id@version, so bump the version.
    let version = draft.contract.version;
    for (let i = 0; i < 6; i++) {
      try {
        const res = await fetch("/api/v1/contracts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...draft.contract, version }),
        });
        if (res.ok) {
          setRegistered((await res.json()) as { id: string; version: number; created: boolean });
          return;
        }
        const text = await res.text();
        if (res.status === 409 && text.includes("CONTRACT_CONFLICT")) {
          version += 1;
          continue;
        }
        setError(`${res.status} ${text.slice(0, 140)}`);
        return;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    setError("could not find a free version for this contract id");
  }

  const building = phase === "building" || phase === "done";
  const codeText = lines.join("\n");

  return (
    <div>
      {/* ------------------------------------------------------------ 1 · ask */}
      <div className="flex gap-5">
        <div className="flex flex-col items-center">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-charcoal font-mono text-[12px] text-cream">1</span>
          <span className="w-px flex-1 bg-charcoal/60" />
        </div>
        <div className="min-w-0 flex-1 pb-12">
          <h2 className="text-[26px] font-semibold tracking-tight md:text-[32px]">You ask your agent for a check.</h2>

          <div className="mt-5 rounded-2xl border border-charcoal bg-charcoal text-cream">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void send();
              }}
              aria-label="Ask for a contract"
              className="w-full rounded-t-2xl bg-transparent px-6 py-6 text-[19px] leading-8 text-cream outline-none placeholder:text-cream/40 md:text-[22px]"
              placeholder="Ask for a check in one sentence…"
            />
            <div className="flex items-center gap-3 border-t border-cream/15 px-6 py-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-cream/50">
                {phase === "idle"
                  ? liveEnabled
                    ? "press send to try it · drafted by a real model"
                    : "press send to try it · demo script (fixture)"
                  : phase === "drafting"
                    ? "drafting…"
                    : phase === "error"
                      ? "failed"
                      : phase === "building"
                        ? "building…"
                        : "done — send again to draft another"}
              </span>
              <button
                onClick={() => void send()}
                disabled={phase === "drafting" || phase === "building"}
                className="ml-auto rounded-lg border border-brand bg-brand px-5 py-2 font-mono text-[12px] uppercase tracking-[0.14em] text-ink hover:border-brand-strong hover:bg-brand-strong disabled:opacity-60"
              >
                {phase === "drafting" || phase === "building" ? "working…" : "Send"}
              </button>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-cream/10 px-6 py-3">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  onClick={() => setText(e)}
                  className="rounded-md border border-cream/20 px-2 py-1 text-left text-[11.5px] leading-4 text-cream/65 hover:border-cream/50 hover:text-cream"
                >
                  {e.length > 52 ? e.slice(0, 52) + "…" : e}
                </button>
              ))}
            </div>
          </div>
          {error && <p className="mt-3 font-mono text-[12px] text-blocked">{error}</p>}
        </div>
      </div>

      {/* --------------------------------------------------------- 2 · builds */}
      <div className="flex gap-5">
        <div className="flex flex-col items-center">
          <span className={`flex h-8 w-8 items-center justify-center font-mono text-[12px] ${building ? "rounded-lg bg-charcoal text-cream" : "rounded-lg border border-border bg-panel text-faint"}`}>
            2
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className={`text-[26px] font-semibold tracking-tight transition-opacity md:text-[32px] ${building ? "opacity-100" : "opacity-40"}`}>
            It builds one from primitives.
          </h2>

          <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_1fr]">
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              {PRIMITIVES.map((p, i) => {
                const lit = building && stage >= i;
                return (
                  <div
                    key={p.n}
                    className={`border p-4 transition-all duration-300 ${
                      lit ? "border-brand bg-panel shadow-[0_0_0_1px_var(--color-brand)]" : "border-border bg-panel opacity-60"
                    }`}
                  >
                    <div
                      className={`flex h-16 items-center justify-center border border-dashed text-[22px] transition-colors duration-300 ${
                        lit ? "border-brand bg-brand/25 text-ink" : "border-rule-strong text-subtle"
                      }`}
                    >
                      {p.g}
                    </div>
                    <div className="mt-3 font-mono text-[13px]">{p.n}</div>
                    <div className="mt-1 text-[12.5px] leading-5 text-subtle">{p.d}</div>
                  </div>
                );
              })}
            </div>

            <div className="min-w-0 overflow-hidden border border-border bg-panel">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <span className="font-mono text-[12px] text-subtle">
                  {draft ? `${draft.contract.id.replace(/[^a-zA-Z0-9]/g, "_")}.contract.ts` : "contract.ts"}
                </span>
                {phase === "drafting" && <span className="font-mono text-[11px] text-faint">drafting…</span>}
                {phase === "building" && <span className="font-mono text-[11px] text-warn">building…</span>}
                {phase === "done" && <span className="font-mono text-[11px] text-verified">written</span>}
              </div>
              <pre className="min-h-[280px] max-h-[430px] overflow-auto p-3 font-mono text-[11.5px] leading-5">
                {codeText || (phase === "drafting" ? "// asking the model for a contract…" : "// press send — the contract is written here")}
                {building && phase !== "done" && <span className="animate-pulse">▍</span>}
              </pre>
              <div className="border-t border-border px-3 py-2 font-mono text-[11.5px] text-faint">
                {phase === "done" && draft ? (
                  <span className="text-verified">
                    valid contract · {draft.contract.id}@{draft.contract.version} · hash {draft.hash.slice(0, 12)} · drafted in {draft.attempts} attempt{draft.attempts === 1 ? "" : "s"}
                  </span>
                ) : (
                  <>registered with <span className="text-ink">POST /v1/contracts</span> · hashed · immutable</>
                )}
              </div>
            </div>
          </div>

          {phase === "done" && draft && (
            <p className="mt-4 max-w-[70ch] text-[12.5px] leading-5 text-subtle">
              Drafted live from your sentence — this is a <strong className="text-foreground">new</strong> contract
              with its own fields. The docs&apos; <code className="font-mono text-[12px]">customer.refund</code> is the
              hand-written reference in{" "}
              <code className="font-mono text-[12px]">fixtures/contracts/customer.refund.v1.json</code>.
            </p>
          )}

          {phase === "done" && draft && (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                onClick={() => void register()}
                className="rounded-lg border border-brand bg-brand px-4 py-2 text-[14px] font-medium text-ink hover:border-brand-strong hover:bg-brand-strong"
              >
                Register this contract
              </button>
              <Link href="/build" className="border border-rule-strong px-4 py-2 text-[14px] hover:border-ink">
                Open in Build →
              </Link>
              {registered && (
                <span className="font-mono text-[12px] text-verified">
                  {registered.created ? "created" : "already exists"} — {registered.id}@{registered.version}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
