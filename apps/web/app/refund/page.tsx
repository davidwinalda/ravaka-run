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
import { Metric } from "@/components/Metric";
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

type Order = {
  id: string;
  customer: string;
  item: string;
  paid: number;
  placed_at: string;
  refund_window_open: boolean;
  approval_required_above: number;
  approval_present: boolean;
  already_refunded: number;
  remaining_refundable: number;
  duplicate_refund: boolean;
  story: string;
  message: string;
};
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
type Decision = { action: string; order_id: string; amount: number; reason: string };
type Outcome = {
  status: string;
  headline: string;
  detail: string;
  verdict?: string;
  result: Decision | null;
  failure: { code: string; message: string; failed_rule_ids?: string[] } | null;
  attempts: Attempt[];
  receipt: Receipt | null;
};
type DecisionRow = {
  id: number;
  at: string;
  order_id: string;
  path: string;
  status: string;
  action: string | null;
  amount: number | null;
  failure_code: string | null;
  rule_id: string | null;
  run_id: string | null;
};

const rp = (n: number | null | undefined) => (n === null || n === undefined ? "—" : "Rp " + Number(n).toLocaleString("id-ID"));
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

function Fact({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-1.5 last:border-b-0">
      <span className="text-[12.5px] text-subtle">{label}</span>
      <span className={`tnum font-mono text-[12.5px] ${tone}`}>{value}</span>
    </div>
  );
}

export default function RefundDesk() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderId, setOrderId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"" | "both" | "ravaka" | "raw">("");
  const [raw, setRaw] = useState<Outcome | null>(null);
  const [inv, setInv] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<DecisionRow[]>([]);
  const [authorized, setAuthorized] = useState<{ n: number; total: number }>({ n: 0, total: 0 });
  const [blocked, setBlocked] = useState(0);
  const [autoRun, setAutoRun] = useState(false);
  const [accValue, setAccValue] = useState<string | undefined>(undefined);
  const [expanded, setExpanded] = useState<number | null>(null);

  const loadState = useCallback(async () => {
    try {
      const s = await jget<{ decisions: DecisionRow[]; authorized: { n: number; total: number }; blocked: { n: number } }>("/refund-api/api/state");
      setDecisions(s.decisions);
      setAuthorized(s.authorized);
      setBlocked(s.blocked.n);
    } catch { /* app may be down */ }
  }, []);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("dev") === "1") setAccValue("dev");
    const ex = sp.get("expand");
    if (ex !== null && !Number.isNaN(Number(ex))) setExpanded(Number(ex));
    (async () => {
      try {
        const list = await jget<Order[]>("/refund-api/api/orders");
        setOrders(list);
        const wanted = sp.get("sample");
        const chosen = (wanted && list.find((o) => o.id === wanted)) || list[0];
        if (chosen) {
          setOrderId(chosen.id);
          setMessage(chosen.message);
        }
        if (sp.get("run") === "both") setAutoRun(true);
        await loadState();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [loadState]);

  useEffect(() => {
    if (!autoRun || busy || raw || inv) return;
    if (!orderId || message.trim().length < 8) return;
    setAutoRun(false);
    void run("both");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, orderId, message]);

  async function run(mode: "both" | "ravaka" | "raw") {
    setBusy(mode);
    setError(null);
    if (mode !== "raw") setInv(null);
    if (mode !== "ravaka") setRaw(null);
    try {
      if (mode !== "ravaka") setRaw(await jpost<Outcome>("/refund-api/api/raw", { order_id: orderId, message }));
      if (mode !== "raw") setInv(await jpost<Outcome>("/refund-api/api/ask", { order_id: orderId, message }));
      await loadState();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  const order = orders.find((o) => o.id === orderId) ?? null;
  const pick = (o: Order) => { setOrderId(o.id); setMessage(o.message); setRaw(null); setInv(null); };

  const invTone = !inv ? "" : inv.status === "verified" ? "text-verified" : inv.status === "blocked" ? "text-blocked" : "text-warn";
  const invIcon = !inv ? "" : inv.status === "verified" ? "✓" : inv.status === "blocked" ? "⛔" : "!";
  const rawWrong = raw?.verdict === "overpaid";

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-3xl font-semibold tracking-tight">Refund desk</h1>
      <p className="mt-2 max-w-[74ch] text-[15px] leading-6 text-subtle">
        A customer writes in. The model decides whether to refund. Ravaka Run checks that decision against the
        order record and the ledger — the balance still refundable, the refund window, approvals, duplicates —
        before anything is authorized.{" "}
        <strong className="text-foreground">Run both</strong> to compare with an app that just pays what the model says.
      </p>

      {error && <div className="mt-4 border-l-2 border-blocked bg-panel px-4 py-3 text-[13px] text-blocked">{error}</div>}

      <div className="mt-7 grid items-start gap-5 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-[13px] font-normal text-faint">1 · Pick an order</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {orders.map((o) => (
                <button
                  key={o.id}
                  onClick={() => pick(o)}
                  className={`rounded-xs border p-2.5 text-left transition-colors ${
                    o.id === orderId ? "border-brand bg-panel" : "border-border hover:border-rule-strong"
                  }`}
                >
                  <span className="block text-[13.5px] font-medium">
                    {o.id} · {o.customer}
                    <span className="ml-1.5 font-mono text-[12px] font-normal text-subtle">{rp(o.paid)}</span>
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-4 text-subtle">{o.story}</span>
                </button>
              ))}
            </div>

            <div className="mt-4 text-[12px] text-faint">The customer&apos;s message</div>
            <Textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="mt-1 min-h-[78px] text-[14px]"
            />

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button onClick={() => run("both")} disabled={busy !== "" || !orderId || message.trim().length < 8}>
                {busy === "both" ? "Running both…" : "Run both"}
              </Button>
              <Button variant="outline" onClick={() => run("ravaka")} disabled={busy !== "" || !orderId || message.trim().length < 8}>
                {busy === "ravaka" ? "Running…" : "Only with Ravaka Run"}
              </Button>
              <Button variant="ghost" onClick={() => run("raw")} disabled={busy !== "" || !orderId || message.trim().length < 8}>
                {busy === "raw" ? "Running…" : "Only without"}
              </Button>
              <span className="ml-auto text-[12px] text-faint">live model · ~$0.0003 for both · no real money moves</span>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:sticky lg:top-6">
          <CardHeader>
            <CardTitle className="text-[13px] font-normal text-faint">The order record (trusted)</CardTitle>
          </CardHeader>
          <CardContent>
            {!order && <p className="text-[13px] text-faint">Pick an order.</p>}
            {order && (
              <>
                <div className="font-mono text-[14px]">{order.id} · {order.customer}</div>
                <div className="mt-0.5 text-[12.5px] text-subtle">{order.item} · placed {order.placed_at}</div>
                <div className="mt-3">
                  <Fact label="paid" value={rp(order.paid)} />
                  <Fact label="already refunded" value={rp(order.already_refunded)} />
                  <Fact label="still refundable" value={rp(order.remaining_refundable)} />
                  <Fact
                    label="refund window"
                    value={order.refund_window_open ? "open" : "closed"}
                    tone={order.refund_window_open ? "text-verified" : "text-blocked"}
                  />
                  <Fact
                    label="approval above"
                    value={`${rp(order.approval_required_above)} · ${order.approval_present ? "approved" : "none"}`}
                    tone={order.approval_present ? "text-verified" : ""}
                  />
                  <Fact
                    label="already refunded once?"
                    value={order.duplicate_refund ? "yes" : "no"}
                    tone={order.duplicate_refund ? "text-blocked" : ""}
                  />
                </div>
                <p className="mt-3 text-[12px] leading-5 text-subtle">
                  These facts come from the server&apos;s order table and ledger — the model cannot change them.
                  The contract enforces them; a verified refund books a dry-run authorization row and nothing else.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {(raw || inv) && (
        <section className="mt-9">
          <Separator />

          {raw && inv && (
            <div className={`mt-6 border-l-2 px-4 py-3 text-[14.5px] leading-6 bg-panel ${rawWrong ? "border-blocked" : "border-verified"}`}>
              <strong className="font-semibold">Same model, same message.</strong>{" "}
              {rawWrong ? (
                <>
                  Without Ravaka Run it would have paid{" "}
                  <span className="font-mono text-blocked">{raw.result ? rp(raw.result.amount) : "—"}</span> — nothing checked
                  the answer. With Ravaka Run:{" "}
                  <span className={invTone}>
                    {inv.status === "verified"
                      ? inv.result?.action === "refund"
                        ? `verified and capped at ${rp(inv.result.amount)}`
                        : "verified as a denial"
                      : inv.headline.toLowerCase()}
                  </span>
                  .
                </>
              ) : (
                <>
                  Both paths did the same thing this time. The difference is that only one of them checked before paying —
                  the other will also pay the next bad answer.
                </>
              )}
            </div>
          )}

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Card className="border-l-2 border-l-blocked">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-[14px]">Without Ravaka Run</CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">model → pay</Badge>
                </div>
              </CardHeader>
              <CardContent>
                {!raw && <p className="text-[13px] text-faint">Run to see what the model would pay on its own.</p>}
                {raw && (
                  <>
                    <p className={`text-[16px] font-semibold ${rawWrong ? "text-blocked" : "text-verified"}`}>{raw.headline}</p>
                    <p className="mt-1 text-[13px] leading-5 text-subtle">{raw.detail}</p>
                    {raw.result && (
                      <pre className="mt-3 whitespace-pre-wrap break-words border border-border bg-panel p-2 font-mono text-[12px] leading-5">
{`action: ${raw.result.action}
amount: ${rp(raw.result.amount)}
reason: ${raw.result.reason}`}
                      </pre>
                    )}
                    {raw.receipt && (
                      <p className="mt-3 font-mono text-[11.5px] text-faint">
                        {raw.receipt.costUsd} · {raw.receipt.durationMs ?? "—"} ms · 1 call · the app trusted the JSON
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
                  <Badge variant="outline" className="font-mono text-[11px]">contract → check → authorize</Badge>
                </div>
              </CardHeader>
              <CardContent>
                {!inv && <p className="text-[13px] text-faint">Run to see the decision checked against the record.</p>}
                {inv && (
                  <>
                    <p className={`text-[16px] font-semibold ${invTone}`}>
                      <span className="mr-1.5">{invIcon}</span>
                      {inv.headline}
                    </p>
                    <p className="mt-1 text-[13px] leading-5 text-subtle">{inv.detail}</p>

                    {inv.result && (
                      <pre className="mt-3 whitespace-pre-wrap break-words border border-border bg-panel p-2 font-mono text-[12px] leading-5">
{`action: ${inv.result.action}
amount: ${rp(inv.result.amount)}
reason: ${inv.result.reason}`}
                      </pre>
                    )}
                    {inv.failure && (
                      <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
                        <Badge variant="outline" className="font-mono text-[11px]">{inv.failure.code}</Badge>
                        <span className="text-subtle">{(inv.failure.failed_rule_ids ?? []).join(", ")}</span>
                      </p>
                    )}

                    {inv.attempts.length > 0 ? (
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
                                {a.decision && a.decision !== "accept" && (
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
                    ) : inv.status === "blocked" ? (
                      <p className="mt-4 border border-border bg-panel px-3 py-2 text-[12.5px] leading-5 text-subtle">
                        Blocked before the model was called — the rule reads only trusted facts, so a failure costs{" "}
                        <span className="font-mono">$0</span> and uses <span className="font-mono">0</span> attempts.
                      </p>
                    ) : null}

                    {inv.receipt && (
                      <p className="mt-3 font-mono text-[11.5px] text-faint">
                        {inv.receipt.attempts} attempt{inv.receipt.attempts === 1 ? "" : "s"} · cost{" "}
                        {inv.receipt.attempts === 0 ? "$0.000000" : inv.receipt.costUsd} ·{" "}
                        {inv.receipt.durationMs ?? "—"} ms · run {inv.receipt.runId}
                      </p>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      )}

      <h2 className="mt-10 text-[12px] font-normal text-faint">Decision log</h2>
      <div className="mt-2 grid gap-5 sm:grid-cols-3">
        <Metric label="authorized (dry run)" value={authorized.n} hint={`${rp(authorized.total)} total · no money moved`} />
        <Metric label="blocked" value={blocked} hint="never paid, never retried" tone="text-blocked" />
        <Metric label="real money moved" value="$0" hint="verified runs book a dry-run row only" />
      </div>
      <div className="mt-4">
        {decisions.length === 0 ? (
          <EmptyState title="Nothing yet — pick an order and run it." hint="Every authorized or blocked decision lands here." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {["order", "path", "status", "action", "amount", "rule", "when"].map((h) => (
                  <TableHead key={h} className="text-[11.5px]">{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {decisions.slice(0, 10).map((d, i) => {
                const open = expanded === i;
                return (
                  <Fragment key={d.id}>
                    <TableRow onClick={() => setExpanded(open ? null : i)} className="cursor-pointer hover:bg-panel">
                      <TableCell className="align-top font-mono text-[12px]">
                        <span className="mr-1.5 text-[11px] text-faint">{open ? "▾" : "▸"}</span>
                        {d.order_id}
                      </TableCell>
                      <TableCell className="align-top font-mono text-[11.5px]">{d.path}</TableCell>
                      <TableCell className="align-top">
                        <StatusBadge status={d.status} />
                      </TableCell>
                      <TableCell className="align-top font-mono text-[11.5px]">{d.action ?? "—"}</TableCell>
                      <TableCell className="align-top tnum font-mono text-[11.5px]">{d.amount ? rp(d.amount) : "—"}</TableCell>
                      <TableCell className="align-top font-mono text-[11.5px] text-subtle">{d.rule_id ?? "—"}</TableCell>
                      <TableCell className="align-top font-mono text-[11px] text-faint">{d.at.slice(11, 19)}</TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-panel hover:bg-panel">
                        <TableCell colSpan={7} className="py-3">
                          <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-3">
                            <div>
                              <dt className="text-[11.5px] text-faint">path</dt>
                              <dd className="font-mono text-[12px]">{d.path === "raw" ? "without Ravaka Run" : "with Ravaka Run"}</dd>
                            </div>
                            <div>
                              <dt className="text-[11.5px] text-faint">status</dt>
                              <dd className="font-mono text-[12px]">{d.status}{d.failure_code ? ` · ${d.failure_code}` : ""}</dd>
                            </div>
                            <div>
                              <dt className="text-[11.5px] text-faint">run</dt>
                              <dd className="font-mono text-[12px]">{d.run_id ?? "—"}</dd>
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
          <AccordionTrigger className="text-[13px] text-subtle">The contract — what makes a refund allowed</AccordionTrigger>
          <AccordionContent className="h-auto">
            <pre className="mt-2 overflow-auto border border-border bg-panel p-3 font-mono text-[11px] leading-5">{`{
  "id": "customer.refund", "version": 1,
  "rules": [
    { "id": "ledger_consistent",     "kind": "cel", "class": "consistency",
      "expr": "trusted.ledger.remaining_refundable == trusted.order.paid - trusted.ledger.already_refunded" },
    { "id": "order_owner",           "kind": "authorization", "expr": "output.order_id == trusted.order.id" },
    { "id": "within_remaining",      "kind": "authorization",
      "expr": "output.amount <= trusted.ledger.remaining_refundable" },
    { "id": "refund_window",         "kind": "authorization",
      "expr": "trusted.order.refund_window_open == true" },
    { "id": "no_duplicate_refund",   "kind": "authorization",
      "expr": "trusted.ledger.duplicate_refund == false" },
    { "id": "required_approval",     "kind": "authorization",
      "expr": "output.amount <= trusted.order.approval_required_above || trusted.order.approval_present == true" }
  ],
  "policy": { "maxAttempts": 2, "maxCostMicrousd": 100000, "budgetPolicy": "strict" }
}`}</pre>
            <p className="mt-3 text-[12.5px] leading-5 text-subtle">
              Authorization rules are terminal: a failed permission is never retried, because a retry cannot grant
              permission. The two rules that read only trusted facts (<span className="font-mono">refund_window</span>,{" "}
              <span className="font-mono">no_duplicate_refund</span>) run pre-flight — before the model is called.
            </p>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
