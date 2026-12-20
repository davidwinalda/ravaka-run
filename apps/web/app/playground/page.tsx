"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AttemptsResponse,
  type AttemptView,
  type Check,
  type ContractMeta,
  type Preset,
  type RunView,
  getJSON,
  postJSON,
  shortModel,
  usd,
} from "@/lib/api";
import { CodeBlock, Copy } from "@/components/Copy";
import {
  DECISIONS,
  failureCopy,
  fieldLabel,
  formatAmount,
  ruleCopy,
  taskCopy,
} from "@/lib/labels";

const TERMINAL = new Set(["verified", "failed", "blocked", "cancelled"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function safeParse(text: string, fallback: unknown = {}): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function failedChecks(checks: Check[]): Check[] {
  return checks.filter((c) => c.state === "failed");
}

function plainReason(checks: Check[]): string {
  const failed = failedChecks(checks);
  if (failed.length === 0) return "";
  return failed.map((c) => ruleCopy(c.rule_id).failed).join(" ");
}

function AttemptRow({ a, index }: { a: AttemptView; index: number }) {
  const rejected = a.status === "rejected" || a.status === "provider_error";
  const reason = plainReason(a.checks);
  const decision = a.decision ? DECISIONS[a.decision] ?? a.decision : "";

  return (
    <li className="relative pb-7 pl-11 last:pb-0">
      <span className="absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full border border-rule-strong bg-panel font-mono text-[12px] text-subtle">
        {index + 1}
      </span>
      {index >= 0 && (
        <span className="absolute left-[13px] top-7 h-[calc(100%-1rem)] w-px bg-rule last:hidden" aria-hidden />
      )}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-[15px] font-medium">
          Attempt {index + 1} — {rejected ? "rejected" : a.status === "passed" ? "accepted" : a.status}
        </span>
        {decision && <span className="text-[13px] text-subtle">({decision})</span>}
      </div>

      {reason && <p className="mt-1 max-w-[70ch] text-[14px] leading-6 text-blocked">{reason}</p>}
      {a.status === "provider_error" && (
        <p className="mt-1 text-[14px] text-warn">The model provider failed to answer this time.</p>
      )}

      {a.output_preview && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[13px] text-subtle hover:text-ink">
            What the AI actually said
          </summary>
          <pre className="mt-2 overflow-x-auto border-l-2 border-rule bg-panel px-3 py-2 font-mono text-[12px] leading-5 text-subtle">
            {a.output_preview}
          </pre>
        </details>
      )}

      {failedChecks(a.checks).length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[13px] text-subtle hover:text-ink">
            Which checks failed ({failedChecks(a.checks).length})
          </summary>
          <ul className="mt-2 space-y-1">
            {failedChecks(a.checks).map((c) => (
              <li key={c.rule_id} className="text-[13px] leading-5 text-subtle">
                <span className="text-blocked">✗</span> {ruleCopy(c.rule_id).title}
                <span className="text-faint"> · {c.rule_id}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function ResultCard({ result }: { result: unknown }) {
  if (result === null || typeof result !== "object") {
    return <p className="text-[14px]">{String(result)}</p>;
  }
  const entries = Object.entries(result as Record<string, unknown>);
  const currency = (result as Record<string, unknown>).currency;
  return (
    <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[12px] text-faint">{fieldLabel(k)}</dt>
          <dd className="text-[15px]">
            {typeof v === "number" ? formatAmount(v, currency) : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function Playground() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [contracts, setContracts] = useState<Record<string, ContractMeta>>({});
  const [contractKeys, setContractKeys] = useState<{ id: string; version: number }[]>([]);
  const [customKey, setCustomKey] = useState<string | null>(null);
  const [trustedText, setTrustedText] = useState<string>("{}");
  const [defaultModel, setDefaultModel] = useState("");
  const [liveEnabled, setLiveEnabled] = useState(false);

  const [presetId, setPresetId] = useState("");
  const [inputText, setInputText] = useState("{}");
  const [mode, setMode] = useState<"fixture" | "live">("fixture");

  const [devMode, setDevMode] = useState(false);
  const [snippetTab, setSnippetTab] = useState<"curl" | "sdk" | "contract">("curl");
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<RunView | null>(null);
  const [trace, setTrace] = useState<AttemptsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDevMode(window.localStorage.getItem("ravaka.dev") === "1");
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [p, c, m] = await Promise.all([
          getJSON<{ presets: Preset[] }>("/api/v1/presets"),
          getJSON<{ contracts: { id: string; version: number }[] }>("/api/v1/contracts"),
          getJSON<{ models: { id: string }[]; live_enabled: boolean; default_live_model: string }>("/api/v1/models"),
        ]);
        setLiveEnabled(m.live_enabled);
        setDefaultModel(m.default_live_model);
        const detail = await Promise.all(
          c.contracts.map((x) => getJSON<ContractMeta>(`/api/v1/contracts/${x.id}/${x.version}`)),
        );
        const map: Record<string, ContractMeta> = {};
        for (const d of detail) map[`${d.id}@${d.version}`] = d;
        setContracts(map);
        const seen = new Set<string>();
        const firstPerContract = p.presets.filter((x) => {
          if (seen.has(x.contract_id)) return false;
          seen.add(x.contract_id);
          return true;
        });
        setPresets(firstPerContract);
        setContractKeys(c.contracts);

        // deep link: /playground?contract=id@version (from /build → Open in playground)
        const wanted = new URLSearchParams(window.location.search).get("contract");
        if (wanted) {
          const [wid, wver] = wanted.split("@");
          const match = firstPerContract.find((p) => p.contract_id === wid && String(p.contract_version) === (wver ?? "1"));
          if (match) {
            choose(match);
            return;
          }
          const key = `${wid}@${wver ?? "1"}`;
          if (map[key]) {
            chooseCustom(key);
            return;
          }
        }
        if (firstPerContract[0]) choose(firstPerContract[0]);
      } catch (e) {
        setError(String(e));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function choose(p: Preset) {
    setCustomKey(null);
    setPresetId(p.id);
    setInputText(JSON.stringify(p.input, null, 2));
    setTrustedText(JSON.stringify(p.trusted ?? {}, null, 2));
    setRun(null);
    setTrace(null);
    setError(null);
  }

  function chooseCustom(key: string) {
    setCustomKey(key);
    setPresetId("");
    setInputText(JSON.stringify({ text: "" }, null, 2));
    setTrustedText("{}");
    setRun(null);
    setTrace(null);
    setError(null);
  }

  const preset = useMemo(() => presets.find((p) => p.id === presetId) ?? null, [presets, presetId]);
  const contract = useMemo(() => {
    if (customKey) return contracts[customKey];
    return preset ? contracts[`${preset.contract_id}@${preset.contract_version}`] : undefined;
  }, [contracts, customKey, preset]);
  const ORDER = [
    "invoice.extract", "invoice.audit", "content.rewrite", "customer.refund", "agent.deploy", "budget.execute",
    "ticket.triage", "expense.approve", "access.grant", "quote.check", "email.reply",
  ];
  const orderedPresets = useMemo(
    () =>
      [...presets].sort(
        (a, b) => ORDER.indexOf(a.contract_id) - ORDER.indexOf(b.contract_id),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presets],
  );
  const presetContracts = useMemo(() => new Set(presets.map((p) => `${p.contract_id}@${p.contract_version}`)), [presets]);
  const customContracts = useMemo(() => {
    // one card per contract id — the newest version — so the rail stays short
    const latest = new Map<string, { id: string; version: number }>();
    for (const c of contractKeys) {
      if (presetContracts.has(`${c.id}@${c.version}`)) continue;
      const cur = latest.get(c.id);
      if (!cur || c.version > cur.version) latest.set(c.id, c);
    }
    return [...latest.values()].sort((a, b) => a.id.localeCompare(b.id));
  }, [contractKeys, presetContracts]);
  const copy = contract ? taskCopy(contract.id) : null;

  const submit = useCallback(async () => {
    if (!contract) return;
    setRunning(true);
    setError(null);
    setRun(null);
    setTrace(null);
    try {
      let input: unknown;
      try {
        input = JSON.parse(inputText);
      } catch {
        throw new Error("The input is not valid JSON.");
      }
      let trusted: unknown;
      try {
        trusted = JSON.parse(trustedText || "{}");
      } catch {
        throw new Error("The trusted facts are not valid JSON.");
      }
      const created = await postJSON<RunView>(
        "/api/v1/runs",
        {
          contract_id: contract.id,
          contract_version: contract.version,
          input,
          trusted,
          model: defaultModel,
          mode,
        },
        { "Idempotency-Key": crypto.randomUUID() },
      );
      let current = created;
      for (let i = 0; i < 150 && !TERMINAL.has(current.status); i++) {
        await sleep(400);
        current = await getJSON<RunView>(`/api/v1/runs/${current.id}`);
        setRun(current);
      }
      setRun(current);
      setTrace(await getJSON<AttemptsResponse>(`/api/v1/runs/${current.id}/attempts`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }, [contract, inputText, trustedText, mode, defaultModel]);

  function toggleDev() {
    setDevMode((v) => {
      const next = !v;
      window.localStorage.setItem("ravaka.dev", next ? "1" : "0");
      return next;
    });
  }

  const curlSnippet = contract
    ? `curl -s -X POST http://localhost:8080/v1/runs \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: '$(uuidgen) \
  -d '${JSON.stringify(
    {
      contract_id: contract.id,
      contract_version: contract.version,
      mode,
      model: defaultModel,
      input: safeParse(inputText, { text: "" }),
      trusted: safeParse(trustedText, {}),
    },
    null,
    2,
  )}'`
    : "";

  const sdkSnippet = contract
    ? `import { createClient } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const run = await ai.run({
  contract_id: "${contract.id}",
  contract_version: ${contract.version},
  input: ${JSON.stringify(safeParse(inputText, { text: "" }))},
  trusted: ${JSON.stringify(safeParse(trustedText, {}))},
  mode: "${mode}",
});

if (run.status === "verified") console.log(run.result);
else console.error(run.status, run.failure);`
    : "";

  const contractSnippet = contract
    ? JSON.stringify(
        {
          id: contract.id,
          version: contract.version,
          task: contract.task,
          outputSchema: contract.outputSchema,
          rules: contract.rules,
          policy: contract.policy,
        },
        null,
        2,
      )
    : "";

  const outcome = run
    ? run.status === "verified"
      ? {
          headline: "Verified — the answer passed every check",
          detail: "This is the only kind of result the application is allowed to see.",
          tone: "good" as const,
        }
      : run.failure
        ? failureCopy(run.failure.code, run.failure.failed_rule_ids)
        : { headline: "Working…", detail: "", tone: "warn" as const }
    : null;

  const firstRejected = trace?.attempts.find((a) => a.status === "rejected");

  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void submitRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Try a contract</h1>
          <p className="mt-2 max-w-[70ch] text-[15px] leading-6 text-subtle">
            Pick a task, press run, and see what the AI answered and what we checked before letting
            it through. Nothing here touches real money or real deployments.
          </p>
          <p className="mt-2 max-w-[70ch] text-[13px] leading-5 text-faint">
            Three of these run as real apps with their own database:{" "}
            <Link href="/intake" className="underline hover:text-ink">Invoice intake</Link> ·{" "}
            <Link href="/sql" className="underline hover:text-ink">SQL guard</Link> ·{" "}
            <Link href="/refund" className="underline hover:text-ink">Refund desk</Link>. This page runs
            the same contracts on canned input, so you can see the trace.
          </p>
        </div>
        <button
          onClick={toggleDev}
          aria-pressed={devMode}
          className={`shrink-0 border px-3 py-1.5 font-mono text-[12px] ${
            devMode ? "border-brand bg-brand text-ink" : "border-rule text-subtle hover:border-rule-strong hover:text-ink"
          }`}
        >
          developer view {devMode ? "on" : "off"}
        </button>
      </div>

      {/* Step 1 — pick a task */}
      <section className="mt-9">
        <h2 className="text-[13px] text-faint">1 · Pick a task</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {orderedPresets.map((p) => {
            const t = taskCopy(p.contract_id);
            const selected = p.id === presetId;
            return (
              <button
                key={p.id}
                onClick={() => choose(p)}
                className={`rounded-card border p-4 text-left transition-colors ${
                  selected ? "border-brand bg-panel" : "border-rule hover:border-rule-strong hover:bg-panel"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-[15px]">{t.icon}</span>
                  <span className="text-[15px] font-medium">{t.name}</span>
                </div>
                <p className="mt-2 text-[13px] leading-5 text-subtle">{t.blurb}</p>
              </button>
            );
          })}
        </div>

        {customContracts.length > 0 && (
          <>
            <h2 className="mt-8 text-[13px] text-faint">
              other contracts on this server — the apps and demos use these
            </h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {customContracts.map((c) => {
                const key = `${c.id}@${c.version}`;
                const selected = key === customKey;
                const meta = contracts[key];
                return (
                  <button
                    key={key}
                    onClick={() => chooseCustom(key)}
                    className={`rounded-card border p-4 text-left transition-colors ${
                      selected ? "border-brand bg-panel" : "border-rule hover:border-rule-strong hover:bg-panel"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[15px]">✦</span>
                      <span className="font-mono text-[14px] font-medium">{c.id}</span>
                      <span className="font-mono text-[12px] text-faint">@{c.version}</span>
                    </div>
                    <p className="mt-2 line-clamp-3 text-[13px] leading-5 text-subtle">
                      {meta?.task ?? "your own contract"}
                    </p>
                    <p className="mt-2 font-mono text-[11px] text-faint">
                      {(meta?.rules ?? []).length} rule{(meta?.rules ?? []).length === 1 ? "" : "s"}
                    </p>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Step 2 + 3 */}
      {contract && copy && (
        <section className="mt-9 grid gap-8 lg:grid-cols-2">
          <div>
            <h2 className="text-[13px] text-faint">2 · What must be true</h2>
            <p className="mt-3 text-[14px] leading-6">{copy.whatWeCheck}</p>
            <ul className="mt-3 space-y-2">
              {contract.rules.map((r) => (
                <li key={r.id} className="flex flex-wrap gap-x-2 text-[14px] leading-5">
                  <span className="text-verified">✓</span>
                  <span>{ruleCopy(r.id).title}</span>
                  {devMode && (
                    <code className="font-mono text-[11px] text-faint">
                      {ruleCopy(r.id).title !== r.id ? `${r.id} · ` : ""}
                      {r.expr ?? ""}
                    </code>
                  )}
                </li>
              ))}
            </ul>
            <details className="mt-4">
              <summary className="cursor-pointer text-[13px] text-subtle hover:text-ink">
                The contract file a developer writes
              </summary>
              <p className="mt-2 text-[12px] text-faint">
                fixtures/contracts/{contract.id}.v{contract.version}.json — this is the whole setup.
                The engine enforces it on every run and stores its hash with the result.
              </p>
              <pre className="mt-2 max-h-[380px] overflow-auto border border-rule bg-panel p-3 font-mono text-[11px] leading-5">
                {JSON.stringify(
                  {
                    id: contract.id,
                    version: contract.version,
                    task: contract.task,
                    outputSchema: contract.outputSchema,
                    rules: contract.rules,
                    policy: contract.policy,
                  },
                  null,
                  2,
                )}
              </pre>
            </details>

            {customKey ? (
              <div className="mt-4">
                <label className="text-[13px] text-subtle" htmlFor="trusted">
                  The record we compare against (trusted facts — editable for your own contract)
                </label>
                <textarea
                  id="trusted"
                  value={trustedText}
                  onChange={(e) => setTrustedText(e.target.value)}
                  rows={5}
                  spellCheck={false}
                  className="mt-2 w-full border border-rule bg-panel p-2 font-mono text-[12px] leading-5"
                />
                <p className="mt-1 text-[12px] text-faint">
                  Rules that reference <code className="font-mono">trusted.*</code> fail closed when this is empty.
                </p>
              </div>
            ) : preset?.trusted ? (
              <details className="mt-4">
                <summary className="cursor-pointer text-[13px] text-subtle hover:text-ink">
                  The record we compare against (from our own system, not the AI)
                </summary>
                <pre className="mt-2 overflow-x-auto border-l-2 border-rule bg-panel px-3 py-2 font-mono text-[12px] leading-5 text-subtle">
                  {JSON.stringify(preset.trusted, null, 2)}
                </pre>
              </details>
            ) : null}
          </div>

          <div>
            <h2 className="text-[13px] text-faint">3 · Give it something to work on</h2>
            <textarea
              aria-label="Input"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              rows={7}
              spellCheck={false}
              className="mt-3 w-full border border-rule bg-panel p-3 font-mono text-[12px] leading-5"
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                onClick={submit}
                disabled={running}
                className="rounded-lg border border-brand bg-brand px-5 py-2 text-[14px] font-medium text-ink hover:border-brand-strong hover:bg-brand-strong disabled:opacity-50"
              >
                {running ? "Running…" : "Run it"}
              </button>
              <kbd className="font-mono text-[11px] text-faint">⌘/Ctrl + Enter</kbd>
              <div className="flex items-center gap-2 text-[12px] text-subtle">
                <span className="text-faint">answers come from</span>
                <button
                  onClick={() => setMode("fixture")}
                  className={`border px-2 py-1 ${mode === "fixture" ? "border-ink text-ink" : "border-rule"}`}
                >
                  a demo script
                </button>
                <button
                  onClick={() => setMode("live")}
                  disabled={!liveEnabled}
                  title={liveEnabled ? "" : "Live mode is off on this server"}
                  className={`border px-2 py-1 ${mode === "live" ? "border-ink text-ink" : "border-rule"} ${
                    !liveEnabled ? "cursor-not-allowed opacity-40" : ""
                  }`}
                >
                  a real model
                </button>
              </div>
            </div>
            {error && <p className="mt-3 text-[13px] text-blocked">{error}</p>}
            {mode === "fixture" && !customKey && (
              <p className="mt-2 text-[12px] leading-5 text-faint">
                A demo script replays fixed answers (that is how we show a wrong answer on
                purpose). Nothing is spent.
              </p>
            )}
            {customKey && mode === "fixture" && (
              <p className="mt-2 max-w-[60ch] text-[12px] leading-5 text-warn">
                Your own contract has no demo script yet, so a fixture run will fail at the
                provider. Switch to “a real model” (needs live mode on the server), or add a
                scripted case in <code className="font-mono">fixtures/cases/</code>.
              </p>
            )}
          </div>
        </section>
      )}

      {/* Developer snippets */}
      {devMode && contract && (
        <section className="mt-9 border-t border-rule pt-6">
          <div className="flex flex-wrap items-center gap-2">
            {(["curl", "sdk", "contract"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setSnippetTab(t)}
                className={`border px-2 py-1 font-mono text-[12px] ${
                  snippetTab === t ? "border-ink text-ink" : "border-rule text-subtle hover:text-ink"
                }`}
              >
                {t === "curl" ? "cURL" : t === "sdk" ? "TypeScript SDK" : "contract JSON"}
              </button>
            ))}
            <span className="ml-auto font-mono text-[11px] text-faint">
              run id · <Copy text={run?.id ?? "run not started"} label={run ? run.id.slice(0, 16) : "run id"} />
            </span>
          </div>
          <CodeBlock
            code={snippetTab === "curl" ? curlSnippet : snippetTab === "sdk" ? sdkSnippet : contractSnippet}
            label={snippetTab === "curl" ? "POST /v1/runs" : snippetTab === "sdk" ? "@ravakalabs/run" : `${contract.id}@${contract.version}`}
            maxHeight={340}
          />
        </section>
      )}

      {/* Outcome */}
      {run && outcome && (
        <section className="mt-10 border-t border-rule pt-8">
          <h2 className="text-[13px] text-faint">What happened</h2>

          <div className="mt-3 flex items-start gap-3">
            <span
              className={`mt-0.5 text-[18px] ${
                outcome.tone === "good" ? "text-verified" : outcome.tone === "bad" ? "text-blocked" : "text-warn"
              }`}
            >
              {outcome.tone === "good" ? "✓" : outcome.tone === "bad" ? "⛔" : "!"}
            </span>
            <div>
              <h3 className="text-[19px] font-medium">{outcome.headline}</h3>
              <p className="mt-1 max-w-[70ch] text-[14px] leading-6 text-subtle">{outcome.detail}</p>
            </div>
          </div>

          {trace && trace.attempts.length > 0 && (
            <ol className="mt-7">
              {trace.attempts.map((a, i) => (
                <AttemptRow key={a.attempt} a={a} index={i} />
              ))}
            </ol>
          )}

          {run.status === "verified" && run.result !== null && (
            <div className="mt-7 border border-rule bg-panel p-5">
              <div className="text-[12px] text-faint">The answer we released</div>
              <div className="mt-3">
                <ResultCard result={run.result} />
              </div>
            </div>
          )}

          {run.status === "verified" && firstRejected && (
            <p className="mt-4 max-w-[70ch] text-[14px] leading-6 text-subtle">
              Without the checks, the first answer would have been used — it was wrong.
            </p>
          )}

          <p className="mt-5 text-[13px] text-faint">
            {run.attempt_count} attempt{run.attempt_count === 1 ? "" : "s"}
            {run.duration_ms !== null ? ` · ${run.duration_ms} ms` : ""}
            {run.usage ? ` · cost ${usd(run.usage.cost_microusd)}` : ""}
          </p>

          {/* developer details */}
          <details className="mt-8" key={devMode ? "dev-open" : "dev-closed"} open={devMode}>
            <summary className="cursor-pointer text-[13px] text-subtle hover:text-ink">
              Developer details
            </summary>
            <div className="mt-4 space-y-5 text-[13px]">
              <dl className="grid gap-x-8 gap-y-1 font-mono text-[12px] sm:grid-cols-2">
                <div>
                  <dt className="text-faint">run</dt>
                  <dd>{run.id}</dd>
                </div>
                <div>
                  <dt className="text-faint">contract</dt>
                  <dd>
                    {run.contract_id}@{run.contract_version}
                  </dd>
                </div>
                <div>
                  <dt className="text-faint">contract hash</dt>
                  <dd>{run.contract_hash.slice(0, 16)}</dd>
                </div>
                <div>
                  <dt className="text-faint">mode</dt>
                  <dd>{run.mode}</dd>
                </div>
                <div>
                  <dt className="text-faint">requested model</dt>
                  <dd>{shortModel(run.model)}</dd>
                </div>
                <div>
                  <dt className="text-faint">served model</dt>
                  <dd>
                    {trace?.attempts.map((a) => (a.served_model ? shortModel(a.served_model) : "—")).join(" → ")}
                  </dd>
                </div>
              </dl>

              {trace?.attempts.map((a) => (
                <div key={a.attempt}>
                  <div className="font-mono text-[12px] text-faint">
                    attempt {a.attempt} · reserved {usd(a.reservation_microusd)} · cost {usd(a.cost_microusd)}{" "}
                    {a.cost_status} · decision {a.decision ?? "—"}
                  </div>
                  <table className="mt-2 w-full border-collapse font-mono text-[12px]">
                    <tbody>
                      {a.checks.map((c) => (
                        <tr key={c.rule_id + c.kind} className="border-b border-rule">
                          <td className="w-20 py-1 pr-3 text-faint">{c.kind}</td>
                          <td className="py-1 pr-3">{c.rule_id}</td>
                          <td
                            className={`w-28 py-1 pr-3 ${
                              c.state === "passed"
                                ? "text-verified"
                                : c.state === "failed"
                                  ? "text-blocked"
                                  : "text-faint"
                            }`}
                          >
                            {c.state === "not_evaluated" ? "—" : c.state}
                          </td>
                          <td className="py-1 text-subtle">{c.message ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

              {run.failure && (
                <pre className="overflow-x-auto border-l-2 border-rule bg-panel px-3 py-2 font-mono text-[12px] leading-5 text-subtle">
                  {JSON.stringify(run.failure, null, 2)}
                </pre>
              )}
            </div>
          </details>
        </section>
      )}
    </div>
  );
}
