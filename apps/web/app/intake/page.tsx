"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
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

type Po = { po: string; invoice_id: string; subtotal: number; tax: number; total: number; currency: string };
type Check = { rule_id: string; state: string; message?: string };
type Attempt = {
  attempt: number;
  status: string;
  decision: string | null;
  served_model: string | null;
  reservation_microusd: number;
  cost_microusd: number | null;
  cost_status: string;
  output_preview: string | null;
  checks: Check[];
};
type Receipt = { runId: string; attempts: number; reservedUsd: string; costUsd: string; costStatus: string; durationMs: number | null };
type Outcome = {
  status: string;
  headline: string;
  detail: string;
  result: Record<string, unknown> | null;
  failure: { code: string; message: string; failed_rule_ids?: string[] } | null;
  attempts: Attempt[];
  receipt: Receipt | null;
  raw?: unknown;
  mismatches?: { field: string; model: unknown; po: unknown }[];
};
type Sample = { key: string; label: string; note: string; text: string };
type LedgerRow = { invoice_id: string; po: string; subtotal: number; tax: number; total: number; served_model: string | null; cost_microusd: number | null };
type ReviewRow = { invoice_id: string | null; po: string | null; code: string; reason: string; attempts: number };
type RawRow = { invoice_id: string | null; po: string | null; total: number | null; matches_po: number; model: string | null; cost_microusd: number | null };

const rp = (n: unknown) => (typeof n === "number" ? "Rp" + n.toLocaleString("id-ID") : String(n ?? "—"));
const usd = (m: number | null | undefined) => (m === null || m === undefined ? "—" : `$${(m / 1_000_000).toFixed(6)}`);

async function jget<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}
async function jpost<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await r.json()) as T;
}

const SHORT_REASON: Record<string, string> = {
  document_mismatch: "The invoice prints different numbers than the purchase order — a human decides.",
  source_inconsistent: "The purchase order contradicts itself — the facts cannot all be true.",
  no_purchase_order: "No purchase order in our database to check against.",
  authorization_denied: "A permission rule failed — never retried.",
  rule_failed: "The answer never satisfied the contract within the attempt limit.",
};

const DECISION: Record<string, string> = {
  retry: "asked again",
  accept: "accepted",
  deny: "refused, no retry",
  escalate: "sent to a human, no retry",
};

export default function Intake() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [sampleKey, setSampleKey] = useState("");
  const [text, setText] = useState("");
  const [po, setPo] = useState<Po | null | undefined>(undefined);
  const [busy, setBusy] = useState<"" | "both" | "ravaka" | "raw">("");
  const [raw, setRaw] = useState<Outcome | null>(null);
  const [inv, setInv] = useState<Outcome | null>(null);
  const [state, setState] = useState<{ ledger: LedgerRow[]; review: ReviewRow[]; raw: RawRow[] }>({
    ledger: [],
    review: [],
    raw: [],
  });
  const [contract, setContract] = useState<{ id: string; version: number; hash: string; definition: unknown } | null>(null);
  const [autoRun, setAutoRun] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    try {
      setState(await jget("/intake-api/api/state"));
    } catch {
      /* intake server may be down */
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const s = await jget<Sample[]>("/intake-api/api/samples");
        setSamples(s);
        if (s[0]) {
          setSampleKey(s[0].key);
          setText(s[0].text);
        }
        setContract(await jget("/intake-api/api/contract"));
        await loadState();

        const params = new URLSearchParams(window.location.search);
        const wanted = params.get("sample");
        const chosen = wanted ? s.find((x) => x.key === wanted) : undefined;
        if (chosen) {
          setSampleKey(chosen.key);
          setText(chosen.text);
          if (params.get("run") === "both") setAutoRun(true);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [loadState]);

  useEffect(() => {
    const m = text.match(/PO-\d{4}/);
    if (!m) {
      setPo(null);
      return;
    }
    const t = setTimeout(() => {
      jget<Po | null>(`/intake-api/api/po?po=${encodeURIComponent(m[0])}`)
        .then(setPo)
        .catch(() => setPo(null));
    }, 150);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    if (!autoRun || busy || raw || inv) return;
    if (text.trim().length < 20) return;
    setAutoRun(false);
    void run("both");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, text]);

  async function run(mode: "both" | "ravaka" | "raw") {
    setBusy(mode);
    setError(null);
    if (mode !== "raw") setInv(null);
    if (mode !== "ravaka") setRaw(null);
    try {
      if (mode !== "ravaka") setRaw(await jpost<Outcome>("/intake-api/api/raw", { text }));
      if (mode !== "raw") setInv(await jpost<Outcome>("/intake-api/api/intake", { text }));
      await loadState();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  const pick = (s: Sample) => {
    setSampleKey(s.key);
    setText(s.text);
    setRaw(null);
    setInv(null);
  };

  const invTone = !inv
    ? ""
    : inv.status === "verified"
      ? "text-verified"
      : inv.status === "review" || inv.status === "failed"
        ? "text-warn"
        : "text-blocked";
  const invIcon = !inv ? "" : inv.status === "verified" ? "✓" : inv.status === "review" || inv.status === "failed" ? "!" : "⛔";

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-3xl font-semibold tracking-tight">Invoice intake</h1>
      <p className="mt-2 max-w-[70ch] text-[15px] leading-6 text-subtle">
        Paste a supplier invoice. An AI extracts the fields. <strong className="text-foreground">Run both</strong> and
        compare: what an app does today (trust the JSON) versus the same call checked against the purchase order.
      </p>

      {error && (
        <div className="mt-4 border-l-2 border-blocked bg-panel px-4 py-3 text-[13px] text-blocked">{error}</div>
      )}

      <div className="mt-7 grid items-start gap-5 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-[13px] font-normal text-faint">1 · Pick an invoice</CardTitle>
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
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              className="mt-3 min-h-[130px] font-mono text-[12px] leading-5"
            />

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button onClick={() => run("both")} disabled={busy !== "" || text.trim().length < 20}>
                {busy === "both" ? "Running both…" : "Run both"}
              </Button>
              <Button variant="outline" onClick={() => run("ravaka")} disabled={busy !== "" || text.trim().length < 20}>
                {busy === "ravaka" ? "Running…" : "Only with Ravaka Run"}
              </Button>
              <Button variant="ghost" onClick={() => run("raw")} disabled={busy !== "" || text.trim().length < 20}>
                {busy === "raw" ? "Running…" : "Only without"}
              </Button>
              <span className="ml-auto text-[12px] text-faint">live model · ~$0.0003 for both</span>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:sticky lg:top-6">
          <CardHeader>
            <CardTitle className="text-[13px] font-normal text-faint">The record we compare against</CardTitle>
          </CardHeader>
          <CardContent>
            {po === undefined && <p className="text-[13px] text-faint">Looking up…</p>}
            {po === null && (
              <p className="text-[13px] text-warn">No purchase order in the invoice text, or not in our database.</p>
            )}
            {po && (
              <dl className="grid grid-cols-2 gap-x-5 gap-y-2">
                {(
                  [
                    ["purchase order", po.po],
                    ["expected invoice", po.invoice_id],
                    ["subtotal", rp(po.subtotal)],
                    ["tax", rp(po.tax)],
                    ["total", rp(po.total)],
                    ["currency", po.currency],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[11.5px] text-faint">{k}</dt>
                    <dd className="tnum text-[14.5px]">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="mt-3 text-[12px] leading-5 text-subtle">
              From our <strong className="text-foreground">purchase_orders</strong> table. The model never sees these
              facts — it only sees the invoice text.
            </p>
          </CardContent>
        </Card>
      </div>

      {(raw || inv) && (
        <section className="mt-9">
          <Separator />

          {raw && inv && (
            <div
              className={`mt-6 border-l-2 px-4 py-3 text-[14.5px] leading-6 ${
                raw.mismatches && raw.mismatches.length > 0 ? "border-blocked bg-panel" : "border-verified bg-panel"
              }`}
            >
              <strong className="font-semibold">Same model, same invoice.</strong>{" "}
              {raw.mismatches && raw.mismatches.length > 0 ? (
                <>
                  Without Ravaka Run it booked{" "}
                  <span className="font-mono text-blocked">{rp((raw.raw as Record<string, unknown>)?.total)}</span>{" "}
                  — wrong. With Ravaka Run:{" "}
                  <span className={invTone}>
                    {inv.status === "verified" ? `verified ${rp(inv.result?.total)}` : inv.headline.toLowerCase()}
                  </span>
                  .
                </>
              ) : (
                <>
                  Both paths agreed this time. The difference is that only one of them checked — and the other would
                  also book the next wrong answer.
                </>
              )}
            </div>
          )}

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            {/* without */}
            <Card className="border-l-2 border-l-blocked">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-[14px]">Without Ravaka Run</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    call model → book JSON
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                {!raw && <p className="text-[13px] text-faint">Run to see what happens without checks.</p>}
                {raw && (
                  <>
                    <p
                      className={`text-[16px] font-semibold ${
                        raw.mismatches && raw.mismatches.length > 0 ? "text-blocked" : "text-verified"
                      }`}
                    >
                      {raw.headline}
                    </p>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5">
                      {Object.entries((raw.raw ?? {}) as Record<string, unknown>).map(([k, v]) => {
                        const bad = (raw.mismatches ?? []).some((m) => m.field === k);
                        return (
                          <div key={k}>
                            <dt className="text-[11.5px] text-faint">{k.replace(/_/g, " ")}</dt>
                            <dd className={`tnum text-[14px] ${bad ? "text-blocked" : ""}`}>
                              {k === "total" || k === "subtotal" || k === "tax" ? rp(v) : String(v)}
                              {bad && <span className="ml-1 text-[11px]">✗</span>}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                    {raw.mismatches && raw.mismatches.length > 0 && (
                      <p className="mt-3 border-l-2 border-blocked pl-3 text-[13px] text-blocked">
                        {raw.mismatches.map((m) => `${m.field}: ${String(m.model)} ≠ ${String(m.po)}`).join(" · ")}
                      </p>
                    )}
                    {raw.receipt && (
                      <p className="mt-3 font-mono text-[11.5px] text-faint">
                        {raw.receipt.costUsd} · {raw.receipt.durationMs ?? "—"} ms · 1 call
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            {/* with */}
            <Card className="border-l-2 border-l-verified">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-[14px]">With Ravaka Run</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    contract → checks → ledger
                  </Badge>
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
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5">
                        {Object.entries(inv.result).map(([k, v]) => (
                          <div key={k}>
                            <dt className="text-[11.5px] text-faint">{k.replace(/_/g, " ")}</dt>
                            <dd className="tnum text-[14px]">
                              {k === "total" || k === "subtotal" || k === "tax" ? rp(v) : String(v)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {inv.failure && (
                      <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {inv.failure.code}
                        </Badge>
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
                                    ({DECISION[a.decision] ?? a.decision})
                                  </span>
                                )}
                              </div>
                              {failed.length > 0 && (
                                <p className="text-[13px] leading-5 text-blocked">
                                  {failed.map((c) => c.message || c.rule_id).join(" · ")}
                                </p>
                              )}
                              <p className="mt-0.5 font-mono text-[11.5px] text-faint">
                                served {(a.served_model ?? "—").split("/").pop()} · cost {usd(a.cost_microusd)}{" "}
                                {a.cost_status}
                              </p>
                            </li>
                          );
                        })}
                      </ol>
                    )}

                    {inv.receipt && (
                      <p className="mt-3 font-mono text-[11.5px] text-faint">
                        {inv.receipt.attempts} attempt{inv.receipt.attempts === 1 ? "" : "s"} · reserved{" "}
                        {inv.receipt.reservedUsd} · cost {inv.receipt.costUsd} · {inv.receipt.durationMs ?? "—"} ms
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      <h2 className="mt-10 text-[12px] font-normal text-faint">Ledger — booked with Ravaka Run</h2>
      <div className="mt-2">
        {state.ledger.length === 0 ? (
          <p className="text-[13px] text-faint">Nothing booked yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {["invoice", "po", "subtotal", "tax", "total", "served model", "cost"].map((h) => (
                  <TableHead key={h} className="text-[11.5px]">
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.ledger.map((r) => (
                <TableRow key={r.invoice_id}>
                  <TableCell className="font-mono text-[12px]">{r.invoice_id}</TableCell>
                  <TableCell className="font-mono text-[12px]">{r.po}</TableCell>
                  <TableCell className="tnum">{rp(r.subtotal)}</TableCell>
                  <TableCell className="tnum">{rp(r.tax)}</TableCell>
                  <TableCell className="tnum">{rp(r.total)}</TableCell>
                  <TableCell className="font-mono text-[11.5px]">{(r.served_model ?? "—").split("/").pop()}</TableCell>
                  <TableCell className="tnum">{usd(r.cost_microusd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <h2 className="mt-8 text-[12px] font-normal text-faint">Review queue — not booked</h2>
      <div className="mt-2">
        {state.review.length === 0 ? (
          <p className="text-[13px] text-faint">Nothing in review.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {["invoice", "po", "code", "why", "att"].map((h) => (
                  <TableHead key={h} className="text-[11.5px]">
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.review.map((r, i) => (
                <TableRow key={i}>
                  <TableCell className="font-mono text-[12px]">{r.invoice_id ?? "—"}</TableCell>
                  <TableCell className="font-mono text-[12px]">{r.po ?? "—"}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="font-mono text-[10.5px]">
                      {r.code}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[460px] text-[12.5px] leading-5 text-subtle">
                    <span title={r.reason}>{SHORT_REASON[r.code] ?? r.reason}</span>
                  </TableCell>
                  <TableCell className="tnum">{r.attempts}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <h2 className="mt-8 text-[12px] font-normal text-faint">Raw ledger — booked without Ravaka Run</h2>
      <div className="mt-2">
        {state.raw.length === 0 ? (
          <p className="text-[13px] text-faint">Nothing yet — press “Run both”.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {["invoice", "po", "total", "matches PO?", "model", "cost"].map((h) => (
                  <TableHead key={h} className="text-[11.5px]">
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.raw.map((r, i) => (
                <TableRow key={i}>
                  <TableCell className="font-mono text-[12px]">{r.invoice_id ?? "—"}</TableCell>
                  <TableCell className="font-mono text-[12px]">{r.po ?? "—"}</TableCell>
                  <TableCell className="tnum">{rp(r.total)}</TableCell>
                  <TableCell>
                    <Badge variant={r.matches_po ? "default" : "destructive"} className="font-mono text-[10.5px]">
                      {r.matches_po ? "yes" : "no"}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-[11.5px]">{(r.model ?? "—").split("/").pop()}</TableCell>
                  <TableCell className="tnum">{usd(r.cost_microusd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <Accordion type="single" collapsible className="mt-10">
        <AccordionItem value="dev">
          <AccordionTrigger className="text-[13px] text-subtle">
            Developer details — the contract and the request
          </AccordionTrigger>
          <AccordionContent className="h-auto">
            {contract ? (
              <>
                <p className="text-[13px] text-subtle">
                  Immutable, registered once:{" "}
                  <strong className="text-foreground">
                    {contract.id}@{contract.version}
                  </strong>{" "}
                  · hash {contract.hash.slice(0, 16)}…
                </p>
                <pre className="mt-2 max-h-[340px] overflow-auto border border-border bg-panel p-3 font-mono text-[11px] leading-5">
                  {JSON.stringify(contract.definition, null, 2)}
                </pre>
              </>
            ) : (
              <p className="text-[13px] text-faint">Contract not loaded.</p>
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
