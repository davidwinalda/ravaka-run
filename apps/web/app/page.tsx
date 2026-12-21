import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { Copy } from "@/components/Copy";
import { AskAgent } from "@/components/AskAgent";
import { HeroReceipt, type HeroScenario } from "@/components/HeroReceipt";
import heroRuns from "@/lib/hero-runs.json";
import { AGENT_PROMPT, PRIMITIVES } from "@/lib/docs";

export const dynamic = "force-dynamic";

type Arm = {
  arm: string;
  cases: number;
  attempts?: number;
  incorrect_released: number;
  consistent_cases: number;
  consistent_correct_released: number;
  adversarial_cases: number;
  adversarial_escalated: number;
};
type Summary = { generated_at: string; cases: number; arms: Arm[] };

function readSummary(sub: "proof" | "proof-hard" = "proof"): Summary | null {
  // 1) explicit env override, 2) bundled copy (Vercel / standalone), 3) repo artifacts (local dev)
  const candidates = [
    sub === "proof" ? process.env.BENCHMARK_SUMMARY_PATH : undefined,
    path.join(process.cwd(), "data", "bench", `${sub}.json`),
    path.join(process.cwd(), "..", "..", "artifacts", sub, "summary.json"),
  ].filter((x): x is string => Boolean(x));
  for (const p of candidates) {
    try {
      return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ p, "utf8")) as Summary;
    } catch {
      /* try the next location */
    }
  }
  return null;
}

const OUTCOMES = [
  {
    stamp: "VERIFIED",
    tone: "border-verified text-verified",
    line: "Every check passed. This is the only outcome your app may act on.",
    detail: "result is present · failure is null",
  },
  {
    stamp: "BLOCKED",
    tone: "border-blocked text-blocked",
    line: "A permission or a budget said no. Never retried — a retry cannot grant permission.",
    detail: "authorization_denied · budget_exceeded · 1 attempt",
  },
  {
    stamp: "ESCALATED",
    tone: "border-warn text-warn",
    line: "The facts contradict each other. A human has to look; asking again cannot fix arithmetic.",
    detail: "source_inconsistent · no retry",
  },
];

// Real, small apps built on Ravaka Run — each one owns a database and calls the
// API in live mode. (Playground, Build, Contracts, Runs and Benchmarks live in the
// navigation; they are tools around the engine, not apps.)
const APPS = [
  {
    href: "/intake",
    name: "Invoice intake",
    note: "Paste an invoice. The AI extracts it; only invoices that add up and match the purchase order get booked.",
    tags: ["invoice.extract", "consistency + source rules", "SQLite ledger"],
  },
  {
    href: "/sql",
    name: "SQL guard",
    note: "Ask a question. The AI writes the query; read-only, allowlisted and LIMIT are enforced before it runs.",
    tags: ["sql.query", "authorization rules", "read-only connection"],
  },
  {
    href: "/refund",
    name: "Refund desk",
    note: "A customer writes in. The AI decides the refund; the balance, the window and approvals are enforced before anything is paid.",
    tags: ["customer.refund", "authorization rules", "order + ledger"],
  },
];

const PLAIN_ARM: Record<string, string> = {
  A: "Just ask the model — nothing checked",
  B: "Check the JSON shape only",
  C: "Ravaka Run — rules, no retry",
  D: "Ravaka Run — rules + retry with feedback",
};

export default function Home() {
  const summary = readSummary("proof");
  const hard = readSummary("proof-hard");
  const arms = summary?.arms ?? [];
  const hardArms = hard?.arms ?? [];
  const hardRaw = hardArms.find((a) => a.arm === "A");
  const hardFull = hardArms.find((a) => a.arm === "D");

  return (
    <div>
      {/* ---------------------------------------------------------------- hero */}
      <section className="grid items-start gap-10 lg:grid-cols-[1.05fr_1fr]">
        <div className="pt-2">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-faint">
            run intelligence · verify outcomes
          </div>
          <h1 className="mt-5 text-[54px] font-semibold leading-[0.95] tracking-[-0.035em] md:text-[70px]">
            The model
            <br />
            writes.
            <br />
            The contract
            <br />
            checks.
          </h1>
          <p className="mt-6 max-w-[46ch] text-[17px] leading-8 text-subtle">
            You write down what a good answer must satisfy. Ravaka Run checks the model&apos;s answer
            against it, retries with feedback when that can help, and refuses when it cannot. Only a
            verified result reaches your app.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href="/docs"
              className="rounded-lg border border-brand bg-brand px-5 py-2.5 text-[15px] font-medium text-ink hover:border-brand-strong hover:bg-brand-strong"
            >
              Read the docs
            </Link>
            <div className="border border-rule-strong px-5 py-2.5 text-[15px] hover:border-ink">
              <Copy text={AGENT_PROMPT} label="Copy agent prompt" className="border-0 px-0 py-0 text-[15px] text-ink" />
            </div>
          </div>

          <p className="mt-5 font-mono text-[11.5px] text-faint">
            TypeScript · Python · Go · MCP · Next.js · Express · FastAPI · Flask · LangChain
          </p>
        </div>

        <div>
          <HeroReceipt
            scenarios={(heroRuns as { scenarios: HeroScenario[] }).scenarios}
            recordedAt={(heroRuns as { recorded_at: string }).recorded_at}
          />
          <p className="mt-12 text-right font-mono text-[11px] text-faint">
            ↑ a real run, recorded live on {(heroRuns as { recorded_at: string }).recorded_at.slice(0, 10)} — press run
            another for the next
          </p>
        </div>
      </section>

      {/* ------------------------------------------- 1 ask · 2 it builds (in place) */}
      <section className="mt-20">
        <AskAgent />
      </section>

      {/* ---------------------------------------------------------- three outcomes */}
      <section className="mt-20">
        <div className="flex items-baseline justify-between border-b border-border pb-2">
          <h2 className="text-[22px] font-semibold tracking-tight">Three things can happen. All three are typed.</h2>
          <Link href="/docs/api" className="font-mono text-[12px] text-subtle hover:text-ink">the API →</Link>
        </div>
        <div className="mt-6 grid gap-5 md:grid-cols-3">
          {OUTCOMES.map((o) => (
            <div key={o.stamp} className="relative rounded-card border border-border bg-panel p-5 pt-8">
              <div
                className={`absolute -top-3 left-4 -rotate-[4deg] border-[2.5px] bg-panel px-2 py-0.5 font-mono text-[11.5px] font-semibold uppercase tracking-[0.18em] ${o.tone}`}
              >
                {o.stamp}
              </div>
              <p className="text-[15px] leading-7">{o.line}</p>
              <p className="mt-3 font-mono text-[11.5px] text-faint">{o.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ---------------------------------------------------------- retry strip */}
      <section className="mt-16 grid gap-8 lg:grid-cols-[1fr_1fr]">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight">A retry is not &ldquo;try again&rdquo;.</h2>
          <p className="mt-4 max-w-[52ch] text-[15px] leading-7 text-subtle">
            When a check fails, the engine sends the model the failed rule, its message, and the model&apos;s own
            previous answer — never the expected answer. That is why the second attempt is different.
          </p>
          <Link href="/docs/guides/retry-feedback" className="mt-4 inline-block font-mono text-[12px] underline underline-offset-2">
            what the model sees on a retry →
          </Link>
        </div>
        <div className="border border-border bg-panel p-5 font-mono text-[12px] leading-6">
          <div className="text-faint">attempt 1 → rejected</div>
          <div className="mt-1 text-blocked">has_limit: Every query must end with a LIMIT</div>
          <div className="text-subtle">you returned: SELECT id, customer, amount FROM transactions;</div>
          <div className="mt-4 border-t border-dashed border-rule-strong pt-4 text-faint">attempt 2 → accepted</div>
          <div className="mt-1 text-verified">SELECT id, customer, amount FROM transactions LIMIT 100;</div>
        </div>
      </section>

      {/* ------------------------------------------------------------ primitives */}
      <section className="mt-16">
        <div className="flex items-baseline justify-between border-b border-border pb-2">
          <h2 className="text-[22px] font-semibold tracking-tight">Built from small primitives</h2>
          <Link href="/docs/primitives" className="font-mono text-[12px] text-subtle hover:text-ink">all primitives →</Link>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PRIMITIVES.filter((p) =>
            ["create-contract", "create-rule-authorization", "create-rule-consistency", "create-policy", "run", "create-receipt"].includes(p.slug),
          ).map((p) => (
            <Link key={p.slug} href={`/docs/primitives/${p.slug}`} className="rounded-card border border-border bg-panel p-4 hover:border-rule-strong">
              <div className="font-mono text-[13.5px]">{p.name}</div>
              <div className="mt-1.5 text-[13px] leading-5 text-subtle">{p.oneLiner}</div>
            </Link>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------------ real apps */}
      <section className="mt-16">
        <div className="flex items-baseline justify-between border-b border-border pb-2">
          <h2 className="text-[22px] font-semibold tracking-tight">Try a real app</h2>
          <span className="font-mono text-[12px] text-faint">three apps · real databases · live model</span>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {APPS.map((a) => (
            <Link key={a.href} href={a.href} className="group rounded-card border border-border bg-panel p-6 hover:border-ink">
              <div className="flex items-baseline justify-between">
                <div className="text-[19px] font-semibold tracking-tight">{a.name}</div>
                <span className="font-mono text-[12px] text-faint group-hover:text-ink">open →</span>
              </div>
              <p className="mt-3 max-w-[46ch] text-[14.5px] leading-7 text-subtle">{a.note}</p>
              <div className="mt-4 flex flex-wrap gap-2 font-mono text-[11px] text-faint">
                {a.tags.map((t) => (
                  <span key={t} className="border border-border px-1.5 py-0.5">{t}</span>
                ))}
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* -------------------------------------------------------------- measured */}
      {summary && (
        <section className="mt-16">
          <div className="flex items-baseline justify-between border-b border-border pb-2">
            <h2 className="text-[22px] font-semibold tracking-tight">Measured, not asserted</h2>
            <span className="font-mono text-[12px] text-faint">
              one model · measured {[summary.generated_at, hard?.generated_at ?? ""].sort().at(-1)?.slice(0, 10)}
            </span>
          </div>

          {hard && hardRaw && hardFull && (
            <div className="mt-5 rounded-card border border-border bg-panel p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
                  long invoices · {hard.cases} invoices · 16–24 line items · subtotal, tax and total not printed
                </span>
                <Link href="/benchmarks" className="font-mono text-[11.5px] text-subtle hover:text-ink">
                  full method →
                </Link>
              </div>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-2">
                <span className="text-[48px] font-semibold leading-none tracking-tight text-blocked">
                  {hardRaw.incorrect_released}
                </span>
                <span className="max-w-[24ch] text-[14px] leading-5 text-subtle">
                  wrong totals released when you just ask the model
                </span>
                <span className="px-1 text-[30px] leading-none text-faint">→</span>
                <span className="text-[48px] font-semibold leading-none tracking-tight text-verified">
                  {hardFull.incorrect_released}
                </span>
                <span className="max-w-[26ch] text-[14px] leading-5 text-subtle">
                  with Ravaka Run — every total it released was right
                </span>
              </div>
              <p className="mt-3 max-w-[80ch] text-[13.5px] leading-6 text-subtle">
                Ravaka Run does not make the model better at sums. It checks the answer before anything is
                booked: {hardFull.cases - hardFull.consistent_correct_released - hardFull.incorrect_released}{" "}
                totals it could not verify were <strong className="font-medium text-foreground">refused</strong> (not
                paid, not booked) and the {hardFull.consistent_correct_released} it released were all right. Asking
                again with feedback turned {hardRaw.consistent_correct_released} right totals into{" "}
                {hardFull.consistent_correct_released}.
              </p>
              <table className="mt-4 w-full border-collapse text-[13.5px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-faint">
                    <th className="py-2 pr-4 font-normal">What checked the answer</th>
                    <th className="py-2 pr-4 font-normal">Right total released</th>
                    <th className="py-2 pr-4 font-normal">Wrong total released</th>
                    <th className="py-2 font-normal">Refused — nothing booked</th>
                  </tr>
                </thead>
                <tbody>
                  {hardArms.map((a) => {
                    const refused = a.cases - a.consistent_correct_released - a.incorrect_released;
                    const isOurs = a.arm === "C" || a.arm === "D";
                    return (
                      <tr key={a.arm} className={`border-b border-border ${isOurs ? "bg-brand/10" : ""}`}>
                        <td className={`py-2 pr-4 ${isOurs ? "font-medium" : ""}`}>
                          {isOurs && (
                            <span className="mr-1.5 rounded-full bg-brand px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-ink">
                              ravaka run
                            </span>
                          )}
                          {(PLAIN_ARM[a.arm] ?? a.arm).replace("Ravaka Run — ", "")}
                        </td>
                        <td className="tnum py-2 pr-4">{a.consistent_correct_released} of {a.consistent_cases}</td>
                        <td className={`tnum py-2 pr-4 ${a.incorrect_released > 0 ? "text-blocked" : "text-verified"}`}>
                          {a.incorrect_released} of {a.cases}
                        </td>
                        <td className="tnum py-2">{refused} of {a.cases}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-3 max-w-[80ch] text-[12.5px] leading-5 text-faint">
                {hardFull.cases - hardFull.consistent_correct_released - hardFull.incorrect_released} refused is not a
                failure — a refused total is one the model could not get right, so nothing is paid. A wrong total
                that gets through is the expensive one.
              </p>
              <div className="mt-3 rounded-lg border border-border bg-paper px-3 py-2 text-[12px] leading-5">
                <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-faint">
                  one of the 85 refused · INV-2026-625 · 24 lines · right total Rp 37.462.500
                </span>
                <div className="mt-1 font-mono text-[11.5px] text-subtle">
                  ask 1 <span className="text-blocked">Rp 33.411.000</span> ✗ → ask 2{" "}
                  <span className="text-blocked">Rp 35.631.000</span> ✗ → ask 3{" "}
                  <span className="text-blocked">Rp 35.353.500</span> ✗ → refused, nothing booked
                </div>
                <div className="mt-1 text-[12px] leading-5 text-subtle">
                  Ravaka Run never writes the number itself — it tells the model which rule failed and what it
                  answered. The model still could not add 24 lines, so the invoice is refused instead of booked
                  wrong. <Link href="/benchmarks" className="underline underline-offset-2 hover:no-underline">the full example →</Link>
                </div>
              </div>
            </div>
          )}

          {hard ? (
            <p className="mt-4 max-w-[80ch] text-[13.5px] leading-6 text-subtle">
              Everyday invoices — {summary.cases} more, {arms[0]?.adversarial_cases ?? 20} of them contradictory: the
              model released {arms[0]?.incorrect_released ?? 9} wrong answers on its own,{" "}
              {arms[3]?.incorrect_released ?? 0} with Ravaka Run, and all {arms[0]?.adversarial_cases ?? 20} contradictions
              were held back.{" "}
              <Link href="/benchmarks" className="underline underline-offset-2 hover:no-underline">
                both slices on the benchmarks page →
              </Link>
            </p>
          ) : (
            <>
              <p className="mt-6 max-w-[78ch] text-[14px] leading-7 text-subtle">
                Everyday invoices — {summary.cases} invoices, one model, the same answers checked four ways.{" "}
                <strong className="font-medium text-foreground">{arms[0]?.consistent_cases ?? 80} add up</strong> — there
                is a right answer.{" "}
                <strong className="font-medium text-foreground">{arms[0]?.adversarial_cases ?? 20} contradict themselves</strong>{" "}
                — the printed numbers cannot all be true, so the only correct move is to hold them back.
              </p>
              <table className="mt-4 w-full border-collapse text-[14px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-faint">
                    <th className="py-2 pr-4 font-normal">What checked the answer</th>
                    <th className="py-2 pr-4 font-normal">
                      Correct answer
                      <span className="ml-1 text-[11px]">/ {arms[0]?.consistent_cases ?? 80} that add up</span>
                    </th>
                    <th className="py-2 pr-4 font-normal">
                      Wrong answer released
                      <span className="ml-1 text-[11px]">/ all {summary.cases}</span>
                    </th>
                    <th className="py-2 font-normal">
                      Contradictory invoice held back
                      <span className="ml-1 text-[11px]">/ {arms[0]?.adversarial_cases ?? 20}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {arms.map((a) => (
                    <tr key={a.arm} className="border-b border-border">
                      <td className="py-2.5 pr-4">{PLAIN_ARM[a.arm] ?? a.arm}</td>
                      <td className="tnum py-2.5 pr-4">{a.consistent_correct_released} of {a.consistent_cases}</td>
                      <td className={`tnum py-2.5 pr-4 ${a.incorrect_released > 0 ? "text-blocked" : "text-verified"}`}>
                        {a.incorrect_released} of {a.cases}
                      </td>
                      <td className="tnum py-2.5">{a.adversarial_escalated} of {a.adversarial_cases}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      )}
    </div>
  );
}
