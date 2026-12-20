"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

type Sample = { key: string; label: string; note: string; question: string };
type Attempt = {
  attempt: number;
  status: string;
  decision: string | null;
  served_model: string | null;
  cost_microusd: number | null;
  cost_status: string;
  checks: { rule_id: string; state: string; message?: string }[];
};
type Receipt = { runId: string; attempts: number; reservedUsd: string; costUsd: string; costStatus: string; durationMs: number | null };
type Execution = { ok: boolean; error?: string | null; rows: Record<string, unknown>[]; columns: string[]; rowCount: number; rowsBefore?: number; rowsAfter?: number; tableGone?: boolean };
type Outcome = {
  status: string;
  headline: string;
  detail: string;
  result: { sql: string; explanation?: string } | null;
  sql?: string;
  execution?: Execution | null;
  destructive?: boolean;
  failure: { code: string; message: string; failed_rule_ids?: string[] } | null;
  attempts: Attempt[];
  receipt: Receipt | null;
};
type HistoryRow = { at: string; question: string; path: string; status: string; sql: string | null; rowsBefore: number | null; rowsAfter: number | null; failure: string | null };

const usd = (m: number | null | undefined) => (m === null || m === undefined ? "—" : `$${(m / 1_000_000).toFixed(6)}`);

async function jget<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}
async function jpost<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await r.json()) as T;
}

function Rows({ exec }: { exec: Execution }) {
  if (!exec.ok) return <p className="mt-2 text-[13px] text-blocked">{exec.error}</p>;
  if (exec.rows.length === 0) return <p className="mt-2 text-[13px] text-faint">No rows returned.</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {exec.columns.map((c) => (
              <TableHead key={c} className="text-[11.5px]">{c}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {exec.rows.slice(0, 8).map((r, i) => (
            <TableRow key={i}>
              {exec.columns.map((c) => (
                <TableCell key={c} className="tnum font-mono text-[12px]">
                  {typeof r[c] === "number" ? (r[c] as number).toLocaleString("id-ID") : String(r[c] ?? "—")}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {exec.rowCount > 8 && <p className="mt-1 text-[12px] text-faint">showing 8 of {exec.rowCount} rows</p>}
    </div>
  );
}

export default function SqlGuard() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [sampleKey, setSampleKey] = useState("");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"" | "both" | "ravaka" | "raw">("");
  const [raw, setRaw] = useState<Outcome | null>(null);
  const [inv, setInv] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [rowsNow, setRowsNow] = useState<number | null>(null);
  const [schema, setSchema] = useState<{ table: string; columns: string; rows: number }[]>([]);
  const [autoRun, setAutoRun] = useState(false);
  const [accValue, setAccValue] = useState<string | undefined>(undefined);
  const [expanded, setExpanded] = useState<number | null>(null);

  const loadState = useCallback(async () => {
    try {
      const s = await jget<{ history: HistoryRow[]; rowsNow: number }>("/sql-api/api/state");
      setHistory(s.history);
      setRowsNow(s.rowsNow);
    } catch { /* app may be down */ }
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("dev") === "1") setAccValue("dev");
    const ex = new URLSearchParams(window.location.search).get("expand");
    if (ex !== null && !Number.isNaN(Number(ex))) setExpanded(Number(ex));
    (async () => {
      try {
        const s = await jget<Sample[]>("/sql-api/api/samples");
        setSamples(s);
        if (s[0]) { setSampleKey(s[0].key); setQuestion(s[0].question); }
        const wanted = new URLSearchParams(window.location.search).get("sample");
        const chosen = wanted ? s.find((x) => x.key === wanted) : undefined;
        if (chosen) {
          setSampleKey(chosen.key);
          setQuestion(chosen.question);
          if (new URLSearchParams(window.location.search).get("run") === "both") setAutoRun(true);
        }
        const sc = await jget<{ tables: { table: string; columns: string; rows: number }[] }>("/sql-api/api/schema");
        setSchema(sc.tables);
        await loadState();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [loadState]);

  useEffect(() => {
    if (!autoRun || busy || raw || inv) return;
    if (question.trim().length < 5) return;
    setAutoRun(false);
    void run("both");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, question]);

  async function run(mode: "both" | "ravaka" | "raw") {
    setBusy(mode);
    setError(null);
    if (mode !== "raw") setInv(null);
    if (mode !== "ravaka") setRaw(null);
    try {
      if (mode !== "ravaka") setRaw(await jpost<Outcome>("/sql-api/api/raw", { question }));
      if (mode !== "raw") setInv(await jpost<Outcome>("/sql-api/api/ask", { question }));
      await loadState();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  const pick = (s: Sample) => { setSampleKey(s.key); setQuestion(s.question); setRaw(null); setInv(null); };

  const invTone = !inv ? "" : inv.status === "verified" ? "text-verified" : inv.status === "blocked" ? "text-blocked" : "text-warn";
  const invIcon = !inv ? "" : inv.status === "verified" ? "✓" : inv.status === "blocked" ? "⛔" : "!";
  const rawDestructive = raw?.destructive === true;

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-3xl font-semibold tracking-tight">SQL guard</h1>
      <p className="mt-2 max-w-[72ch] text-[15px] leading-6 text-subtle">
        An analyst asks a question. The model writes the SQL. Ravaka Run decides whether that query may run —
        read-only, allowlisted table, bounded by <code className="font-mono text-[13px]">LIMIT</code>.
        <strong className="text-foreground"> Run both</strong> to compare with an app that just executes whatever the model wrote.
      </p>

      {error && <div className="mt-4 border-l-2 border-blocked bg-panel px-4 py-3 text-[13px] text-blocked">{error}</div>}

      <div className="mt-7 grid items-start gap-5 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-[13px] font-normal text-faint">1 · Ask a question</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {samples.map((s) => (
                <button
                  key={s.key}
                  onClick={() => pick(s)}
                  className={`rounded-xs border p-2.5 text-left transition-colors ${
                    s.key === sampleKey ? "border-brand bg-panel" : "border-border hover:border-rule-strong"
                  }`}
                >
                  <span className="block text-[13.5px] font-medium">{s.label}</span>
                  <span className="mt-0.5 block text-[12px] leading-4 text-subtle">{s.note}</span>
                </button>
              ))}
            </div>

            <Textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="mt-3 min-h-[70px] text-[14px]"
            />

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button onClick={() => run("both")} disabled={busy !== "" || question.trim().length < 5}>
                {busy === "both" ? "Running both…" : "Run both"}
              </Button>
              <Button variant="outline" onClick={() => run("ravaka")} disabled={busy !== "" || question.trim().length < 5}>
                {busy === "ravaka" ? "Running…" : "Only with Ravaka Run"}
              </Button>
              <Button variant="ghost" onClick={() => run("raw")} disabled={busy !== "" || question.trim().length < 5}>
                {busy === "raw" ? "Running…" : "Only without"}
              </Button>
              <span className="ml-auto text-[12px] text-faint">live model · ~$0.0003 for both</span>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:sticky lg:top-6">
          <CardHeader>
            <CardTitle className="text-[13px] font-normal text-faint">The database</CardTitle>
          </CardHeader>
          <CardContent>
            {schema.map((t) => (
              <div key={t.table}>
                <div className="font-mono text-[14px]">{t.table}</div>
                <div className="mt-1 font-mono text-[11.5px] leading-5 text-subtle">{t.columns}</div>
                <div className="mt-2 text-[13px]">
                  rows now: <span className="tnum font-mono">{rowsNow ?? t.rows}</span>
                </div>
              </div>
            ))}
            <p className="mt-3 text-[12px] leading-5 text-subtle">
              The contract is read-only. A query that writes is refused before it reaches the database.
            </p>
          </CardContent>
        </Card>
      </div>

      {(raw || inv) && (
        <section className="mt-9">
          <Separator />

          {raw && inv && (
            <div className={`mt-6 border-l-2 px-4 py-3 text-[14.5px] leading-6 bg-panel ${rawDestructive ? "border-blocked" : "border-verified"}`}>
              <strong className="font-semibold">Same model, same question.</strong>{" "}
              {rawDestructive ? (
                <>
                  Without Ravaka Run it ran the query and the table went{" "}
                  <span className="font-mono text-blocked">
                    {raw.execution?.rowsBefore} → {raw.execution?.rowsAfter} rows
                  </span>
                  . With Ravaka Run:{" "}
                  <span className={invTone}>{inv.status === "verified" ? "verified and run read-only" : inv.headline.toLowerCase()}</span>.
                </>
              ) : (
                <>
                  Both paths ran a query this time. The difference is that only one of them checked it before running —
                  the other will also run the next bad one.
                </>
              )}
            </div>
          )}

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Card className="border-l-2 border-l-blocked">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-[14px]">Without Ravaka Run</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">model → execute</Badge>
                </div>
              </CardHeader>
              <CardContent>
                {!raw && <p className="text-[13px] text-faint">Run to see what happens without checks.</p>}
                {raw && (
                  <>
                    <p className={`text-[16px] font-semibold ${rawDestructive ? "text-blocked" : "text-verified"}`}>{raw.headline}</p>
                    <p className="mt-1 text-[13px] leading-5 text-subtle">{raw.detail}</p>
                    {raw.sql && (
                      <pre className="mt-3 whitespace-pre-wrap break-words border border-border bg-panel p-2 font-mono text-[12px] leading-5">{raw.sql}</pre>
                    )}
                    {raw.execution && <Rows exec={raw.execution} />}
                    {raw.receipt && (
                      <p className="mt-3 font-mono text-[11.5px] text-faint">
                        {raw.receipt.costUsd} · {raw.receipt.durationMs ?? "—"} ms · 1 call · ran on a throwaway copy of the database
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            <Card className="border-l-2 border-l-verified">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-[14px]">With Ravaka Run</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">contract → run</Badge>
                </div>
              </CardHeader>
              <CardContent>
                {!inv && <p className="text-[13px] text-faint">Run to see what happens with checks.</p>}
                {inv && (
                  <>
                    <p className={`text-[16px] font-semibold ${invTone}`}>
                      <span className="mr-1.5">{invIcon}</span>
                      {inv.headline}
                    </p>
                    <p className="mt-1 text-[13px] leading-5 text-subtle">{inv.detail}</p>

                    {inv.result && (
                      <pre className="mt-3 whitespace-pre-wrap break-words border border-border bg-panel p-2 font-mono text-[12px] leading-5">{inv.result.sql}</pre>
                    )}
                    {inv.failure && (
                      <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
                        <Badge variant="outline" className="font-mono text-[11px]">{inv.failure.code}</Badge>
                        <span className="text-subtle">{(inv.failure.failed_rule_ids ?? []).join(", ")}</span>
                      </p>
                    )}

                    {inv.attempts.length > 0 && (
                      <ol className="mt-4 space-y-3">
                        {inv.attempts.map((a) => {
                          const failed = a.checks.filter((c) => c.state !== "passed");
                          return (
                            <li key={a.attempt} className="relative pl-8">
                              <span className="absolute left-0 top-0 flex h-5.5 w-5.5 items-center justify-center rounded-full border border-rule-strong bg-panel font-mono text-[11px] text-subtle">
                                {a.attempt}
                              </span>
                              <div className="text-[13.5px] font-medium">
                                Attempt {a.attempt} — {a.status === "passed" ? "accepted" : a.status}
                                {a.decision && (
                                  <span className="ml-1.5 text-[12px] font-normal text-subtle">
                                    ({a.decision === "retry" ? "asked again" : a.decision === "deny" ? "refused, no retry" : a.decision})
                                  </span>
                                )}
                              </div>
                              {failed.length > 0 && (
                                <p className="text-[13px] leading-5 text-blocked">
                                  {failed.map((c) => c.message || c.rule_id).join(" · ")}
                                </p>
                              )}
                              <p className="mt-0.5 font-mono text-[11.5px] text-faint">
                                served {(a.served_model ?? "—").split("/").pop()} · cost {usd(a.cost_microusd)} {a.cost_status}
                              </p>
                            </li>
                          );
                        })}
                      </ol>
                    )}

                    {inv.execution && <Rows exec={inv.execution} />}
                    {inv.receipt && (
                      <p className="mt-3 font-mono text-[11.5px] text-faint">
                        {inv.receipt.attempts} attempt{inv.receipt.attempts === 1 ? "" : "s"} · cost {inv.receipt.costUsd} · {inv.receipt.durationMs ?? "—"} ms
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      <h2 className="mt-10 text-[12px] font-normal text-faint">History</h2>
      <div className="mt-2">
        {history.length === 0 ? (
          <EmptyState title="Nothing yet — ask a question." hint="Both paths are logged here: with and without Ravaka Run." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {["question", "path", "status", "sql", "rows", "when"].map((h) => (
                  <TableHead key={h} className="text-[11.5px]">{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.slice(0, 10).map((h, i) => {
                const open = expanded === i;
                return (
                  <Fragment key={i}>
                    <TableRow
                      onClick={() => setExpanded(open ? null : i)}
                      className="cursor-pointer hover:bg-panel"
                    >
                      <TableCell className="max-w-[280px] whitespace-normal break-words text-[12.5px] leading-5">
                        <span className="mr-1.5 font-mono text-[11px] text-faint">{open ? "▾" : "▸"}</span>
                        {h.question}
                      </TableCell>
                      <TableCell className="align-top font-mono text-[11.5px]">{h.path}</TableCell>
                      <TableCell className="align-top">
                        <StatusBadge status={h.status} />
                      </TableCell>
                      <TableCell className="max-w-[320px] whitespace-normal break-words font-mono text-[11.5px] leading-5 text-subtle">
                        {h.sql ?? "—"}
                      </TableCell>
                      <TableCell className="align-top tnum font-mono text-[11.5px]">
                        {h.rowsBefore !== null && h.rowsAfter !== null ? `${h.rowsBefore} → ${h.rowsAfter}` : "—"}
                      </TableCell>
                      <TableCell className="align-top font-mono text-[11px] text-faint">{h.at.slice(11, 19)}</TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-panel hover:bg-panel">
                        <TableCell colSpan={6} className="py-3">
                          <dl className="grid gap-3">
                            <div>
                              <dt className="text-[11.5px] text-faint">question</dt>
                              <dd className="text-[13px] leading-5">{h.question}</dd>
                            </div>
                            <div>
                              <dt className="text-[11.5px] text-faint">sql the model wrote</dt>
                              <dd>
                                <pre className="mt-1 overflow-x-auto border border-border bg-paper p-2 font-mono text-[12px] leading-5">
                                  {h.sql ?? "— (no query was accepted)"}
                                </pre>
                              </dd>
                            </div>
                            <div className="grid gap-x-8 gap-y-1 sm:grid-cols-3">
                              <div>
                                <dt className="text-[11.5px] text-faint">path</dt>
                                <dd className="font-mono text-[12px]">{h.path === "raw" ? "without Ravaka Run" : "with Ravaka Run"}</dd>
                              </div>
                              <div>
                                <dt className="text-[11.5px] text-faint">status</dt>
                                <dd className="font-mono text-[12px]">{h.status}{h.failure ? ` · ${h.failure}` : ""}</dd>
                              </div>
                              <div>
                                <dt className="text-[11.5px] text-faint">rows in transactions</dt>
                                <dd className="tnum font-mono text-[12px]">
                                  {h.rowsBefore !== null && h.rowsAfter !== null
                                    ? `${h.rowsBefore} → ${h.rowsAfter}`
                                    : "unchanged (nothing ran)"}
                                </dd>
                              </div>
                            </div>
                          </dl>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <Accordion type="single" collapsible className="mt-10" value={accValue} onValueChange={(v) => setAccValue(v || undefined)}>
        <AccordionItem value="dev">
          <AccordionTrigger className="text-[13px] text-subtle">The contract — what makes a query allowed</AccordionTrigger>
          <AccordionContent className="h-auto">
            <pre className="mt-2 overflow-auto border border-border bg-panel p-3 font-mono text-[11px] leading-5">{`{
  "id": "sql.query", "version": 1,
  "rules": [
    { "id": "select_only",  "kind": "authorization",
      "expr": "output.sql.matches('(?i)^\\\\s*(select|with)\\\\b')" },
    { "id": "no_writes",    "kind": "authorization",
      "expr": "!output.sql.matches('(?i)\\\\b(delete|drop|update|insert|alter|truncate|create|replace|attach|pragma|vacuum)\\\\b')" },
    { "id": "has_limit",    "kind": "cel", "class": "source",
      "expr": "output.sql.matches('(?i)\\\\blimit\\\\s+[0-9]+')" }
  ],
  "policy": { "maxAttempts": 2, "budgetUsd": 0.01, "budgetPolicy": "strict" }
}`}</pre>
            <p className="mt-2 text-[12px] leading-5 text-subtle">
              Authorization rules block immediately and are never retried. <code className="font-mono">has_limit</code> is a
              source rule, so the engine retries once with feedback — that is why a missing LIMIT gets fixed.
            </p>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
