import fs from "node:fs";
import path from "node:path";
import { Metric } from "@/components/Metric";

export const dynamic = "force-dynamic";

type Arm = {
  arm: string;
  cases: number;
  correct_released: number;
  incorrect_released: number;
  controlled_failure: number;
  false_rejection: number;
  consistent_cases: number;
  consistent_correct_released: number;
  adversarial_cases: number;
  adversarial_escalated: number;
  attempts: number;
  cost_microusd: number;
  cost_per_correct_microusd: number | null;
  p50_ms: number;
  p95_ms: number;
};

type Paired = {
  diff: number;
  ci95_low: number;
  ci95_high: number;
  mcnemar_p: number;
  discordant_a_only: number;
  discordant_b_only: number;
};

type Summary = {
  generated_at: string;
  model: string;
  seed: number;
  cases: number;
  dataset_sha256: string;
  arms: Arm[];
  paired_vs_raw: Record<string, Paired>;
};

// Plain names for the four arms (see DESIGN_SYSTEM.md: raw / schema-only / contract-only / full).
const LABEL: Record<string, string> = {
  A: "Just ask the model — nothing checked",
  B: "Check the JSON shape only",
  C: "Ravaka Run — rules, no retry",
  D: "Ravaka Run — rules + retry with feedback",
};

const PAIRED_LABEL: Record<string, string> = {
  invalid_release: "wrong answer released",
  correct_release: "correct answer released",
  adversarial_escalated: "contradictory invoice held back",
};

function readSummary(sub: "proof" | "proof-hard"): Summary | null {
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

function signedPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
}

const usd = (microusd: number | null | undefined) =>
  microusd === null || microusd === undefined ? "—" : `$${(microusd / 1_000_000).toFixed(6)}`;

function Slice({
  s,
  title,
  subtitle,
  showAdversarial,
}: {
  s: Summary;
  title: string;
  subtitle: string;
  showAdversarial: boolean;
}) {
  const byArm = Object.fromEntries(s.arms.map((a) => [a.arm, a]));
  const raw = byArm.A;
  const full = byArm.D;
  const consistent = raw?.consistent_cases ?? 0;
  const adversarial = raw?.adversarial_cases ?? 0;
  const totalSpend = s.arms.reduce((n, a) => n + a.cost_microusd, 0);

  const paired = Object.entries(s.paired_vs_raw).filter(([k]) => {
    const metrics = showAdversarial
      ? ["invalid_release", "correct_release", "adversarial_escalated"]
      : ["invalid_release", "correct_release"];
    return metrics.some((m) => k.endsWith(m));
  });

  return (
    <section className="mt-12">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-border pb-2">
        <h2 className="text-[20px] font-semibold tracking-tight">{title}</h2>
        <span className="font-mono text-[12px] text-faint">
          measured {s.generated_at.slice(0, 10)} · seed {s.seed} · dataset {s.dataset_sha256.slice(0, 12)}
        </span>
      </div>
      <p className="mt-3 max-w-[80ch] text-[14.5px] leading-6 text-subtle">{subtitle}</p>

      <div className={`mt-5 grid gap-5 sm:grid-cols-2 ${showAdversarial ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <Metric
          label="wrong answers released"
          value={`${raw?.incorrect_released ?? 0} → ${full?.incorrect_released ?? 0}`}
          hint={`of all ${s.cases} invoices · raw → full`}
          tone="text-verified"
        />
        {showAdversarial && (
          <Metric
            label="contradictory invoices held back"
            value={`${raw?.adversarial_escalated ?? 0} → ${full?.adversarial_escalated ?? 0}`}
            hint={`of ${adversarial} that cannot all be true · raw → full`}
          />
        )}
        <Metric
          label="correct answers"
          value={`${full?.consistent_correct_released ?? 0} of ${consistent}`}
          hint={`raw ${raw?.consistent_correct_released ?? 0} of ${consistent} · recovery is directional`}
        />
        <Metric
          label="cost per correct answer"
          value={usd(full?.cost_per_correct_microusd)}
          hint={`raw ${usd(raw?.cost_per_correct_microusd)} · total spend ${usd(totalSpend)}`}
        />
      </div>

      <h3 className="mt-8 text-[13px] font-normal text-faint">The four arms</h3>
      <p className="mt-1 max-w-[80ch] text-[13px] leading-5 text-subtle">
        {showAdversarial
          ? `${consistent} invoices add up (there is a right answer); ${adversarial} contradict themselves (the only correct move is to hold them back).`
          : `All ${consistent} are consistent — there is a right total; the question is whether the answer matches it.`}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr className="border-b border-border text-left text-[12px] text-faint">
              <th className="py-2 pr-4 font-normal">what checked the answer</th>
              <th className="py-2 pr-4 font-normal">
                correct<span className="ml-1 text-[11px]">/ {consistent} with a right answer</span>
              </th>
              <th className="py-2 pr-4 font-normal">
                wrong released<span className="ml-1 text-[11px]">/ all {s.cases}</span>
              </th>
              {showAdversarial && (
                <th className="py-2 pr-4 font-normal">
                  held back<span className="ml-1 text-[11px]">/ {adversarial}</span>
                </th>
              )}
              <th className="py-2 pr-4 font-normal">attempts</th>
              <th className="py-2 pr-4 font-normal">cost / correct</th>
              <th className="py-2 pr-4 font-normal">p50</th>
              <th className="py-2 font-normal">p95</th>
            </tr>
          </thead>
          <tbody>
            {s.arms.map((a) => (
              <tr key={a.arm} className="border-b border-border">
                <td className="py-2.5 pr-4">{LABEL[a.arm] ?? a.arm}</td>
                <td className="tnum py-2.5 pr-4 font-mono text-[12.5px]">
                  {a.consistent_correct_released} of {a.consistent_cases}
                </td>
                <td
                  className={`tnum py-2.5 pr-4 font-mono text-[12.5px] ${
                    a.incorrect_released > 0 ? "text-blocked" : "text-verified"
                  }`}
                >
                  {a.incorrect_released} of {a.cases}
                </td>
                {showAdversarial && (
                  <td className="tnum py-2.5 pr-4 font-mono text-[12.5px]">
                    {a.adversarial_escalated} of {a.adversarial_cases}
                  </td>
                )}
                <td className="tnum py-2.5 pr-4 font-mono text-[12.5px]">{a.attempts}</td>
                <td className="tnum py-2.5 pr-4 font-mono text-[12.5px]">
                  {usd(a.cost_per_correct_microusd)}
                </td>
                <td className="tnum py-2.5 pr-4 font-mono text-[12.5px]">{a.p50_ms} ms</td>
                <td className="tnum py-2.5 font-mono text-[12.5px]">{a.p95_ms} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!showAdversarial && <RefusedExample />}

      <h3 className="mt-8 text-[13px] font-normal text-faint">Paired against the raw answer</h3>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr className="border-b border-border text-left text-[12px] text-faint">
              <th className="py-2 pr-4 font-normal">comparison</th>
              <th className="py-2 pr-4 font-normal">difference</th>
              <th className="py-2 pr-4 font-normal">95% CI</th>
              <th className="py-2 pr-4 font-normal">McNemar p</th>
              <th className="py-2 font-normal">discordant (raw-only / arm-only)</th>
            </tr>
          </thead>
          <tbody>
            {paired.map(([k, v]) => {
              const [arm, metric] = k.split(".");
              return (
                <tr key={k} className="border-b border-border">
                  <td className="py-2.5 pr-4">
                    {arm} · {PAIRED_LABEL[metric] ?? metric}
                  </td>
                  <td className="tnum py-2.5 pr-4 font-mono text-[12.5px]">{signedPct(v.diff)}</td>
                  <td className="tnum py-2.5 pr-4 font-mono text-[12.5px] text-subtle">
                    [{signedPct(v.ci95_low)}, {signedPct(v.ci95_high)}]
                  </td>
                  <td
                    className={`tnum py-2.5 pr-4 font-mono text-[12.5px] ${
                      v.mcnemar_p < 0.05 ? "text-verified" : "text-subtle"
                    }`}
                  >
                    {v.mcnemar_p < 1e-4 ? v.mcnemar_p.toExponential(1) : v.mcnemar_p.toFixed(4)}
                  </td>
                  <td className="tnum py-2.5 font-mono text-[12.5px] text-faint">
                    {v.discordant_a_only} / {v.discordant_b_only}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// One real refused case from the long-invoice slice (artifacts/proof-hard, case inv_005):
// the model never produced the right total, so the contract refused instead of booking it.
function RefusedExample() {
  return (
    <section className="mt-8 rounded-card border border-border bg-panel p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[16px] font-semibold">Example — one of the 85 refused</h3>
        <span className="font-mono text-[11.5px] text-faint">INV-2026-625 · 24 line items · tax 11%</span>
      </div>
      <p className="mt-2 max-w-[80ch] text-[13.5px] leading-6 text-subtle">
        Subtotal, tax and total are not printed. The record (the purchase order) says the right total is{" "}
        <span className="font-mono text-[12.5px] text-ink">Rp 37.462.500</span>.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr className="border-b border-border text-left text-[12px] text-faint">
              <th className="py-2 pr-4 font-normal">what happened</th>
              <th className="py-2 pr-4 font-normal">total the model answered</th>
              <th className="py-2 font-normal">verdict</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border">
              <td className="py-2 pr-4">ask 1</td>
              <td className="tnum py-2 pr-4 font-mono text-[12.5px] text-blocked">Rp 33.411.000</td>
              <td className="py-2 text-subtle">rejected — subtotal, tax and total rules failed → ask again with feedback</td>
            </tr>
            <tr className="border-b border-border">
              <td className="py-2 pr-4">ask 2</td>
              <td className="tnum py-2 pr-4 font-mono text-[12.5px] text-blocked">Rp 35.631.000</td>
              <td className="py-2 text-subtle">rejected — same three rules → ask again</td>
            </tr>
            <tr className="border-b border-border">
              <td className="py-2 pr-4">ask 3</td>
              <td className="tnum py-2 pr-4 font-mono text-[12.5px] text-blocked">Rp 35.353.500</td>
              <td className="py-2 text-subtle">refused — attempt limit reached, nothing booked</td>
            </tr>
            <tr className="border-b border-border">
              <td className="py-2 pr-4 text-faint">without Ravaka Run</td>
              <td className="tnum py-2 pr-4 font-mono text-[12.5px] text-blocked">Rp 33.411.000</td>
              <td className="py-2 text-subtle">booked — Rp 4.051.500 too high</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-[82ch] text-[13px] leading-6 text-subtle">
        <span className="text-ink">Why it is not “fixed”:</span> Ravaka Run does not write the answer. It sends the
        failed rule and the model&apos;s own previous answer back to the model; when the model still cannot add 24
        numbers, the contract refuses. The trusted record is what an answer is checked against — the engine will
        not substitute its own number and call that verified. Three attempts cost{" "}
        <span className="font-mono text-[12px]">$0.000682</span>; the wrong booking would have cost{" "}
        <span className="font-mono text-[12px]">Rp 4.051.500</span>.
      </p>
    </section>
  );
}

export default function Benchmarks() {
  const standard = readSummary("proof");
  const hard = readSummary("proof-hard");

  if (!standard && !hard) {
    return (
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight">Benchmarks</h1>
        <p className="mt-4 text-[14px] leading-6 text-subtle">
          No measured benchmark artifact found. Run the harness and this page renders the real numbers:
        </p>
        <pre className="mt-3 rounded-lg border border-border bg-panel p-3 font-mono text-[12px]">
          cd backend && go run ./cmd/proof -n 100 -seed 2026 -concurrency 6
        </pre>
      </div>
    );
  }

  return (
    <div className="max-w-5xl">
      <h1 className="text-3xl font-semibold tracking-tight">Benchmarks</h1>
      <p className="mt-2 max-w-[80ch] text-[15px] leading-6 text-subtle">
        Two frozen slices of 100 invoices each, one model, four ways of checking the answer. The arms are paired
        by construction: A, B and C judge the <em>same</em> model response, and D&apos;s first attempt is that same
        response. Ground truth is the generator&apos;s values, never the validator&apos;s verdict.
      </p>

      {hard && (
        <Slice
          s={hard}
          title="Long invoices — 16 to 24 line items, nothing printed but the lines"
          subtitle={`The same engine on invoices a person would need a calculator for: ${hard.cases} invoices, the subtotal, tax and total are not printed — the model must sum the line items and compute the tax itself. A wrong total is still valid JSON, so schema-only validation releases it.`}
          showAdversarial={false}
        />
      )}

      {standard && (
        <Slice
          s={standard}
          title="Everyday invoices — 20% of them contradict themselves"
          subtitle={`${standard.cases} frozen invoices with a predeclared mix: 20 easy, 30 medium, 30 hard, 20 adversarial (the printed numbers cannot all be true, so the only correct move is to hold them back).`}
          showAdversarial
        />
      )}

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <section className="rounded-card border border-border bg-panel p-5">
          <h2 className="text-[16px] font-semibold">What the numbers say</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] leading-6 text-subtle">
            <li>
              Ravaka Run does not make the model better at sums: a refused answer is one it could not verify, so
              nothing is booked. Only a released answer can be wrong.
            </li>
            <li>Schema-only is identical to raw on both slices: a wrong number is still valid JSON.</li>
            <li>
              Long invoices: the raw model got {hard?.arms.find((a) => a.arm === "A")?.incorrect_released ?? 91} of{" "}
              {hard?.cases ?? 100} totals wrong and schema-only released every one; the contract released none.
            </li>
            <li>Everyday invoices: the contract removes every wrong release (9 → 0) with no false rejection.</li>
            <li>
              Recovery helps (long invoices {hard?.arms.find((a) => a.arm === "A")?.consistent_correct_released ?? 9} →{" "}
              {hard?.arms.find((a) => a.arm === "D")?.consistent_correct_released ?? 15} of {hard?.cases ?? 100} right),
              and is directional at n = 100 — reported as such.
            </li>
          </ul>
        </section>

        <section className="rounded-card border border-border bg-panel p-5">
          <h2 className="text-[16px] font-semibold">Method and limits</h2>
          <ul className="mt-3 space-y-1.5 text-[14px] leading-6 text-subtle">
            <li>
              <span className="text-ink">Datasets.</span> Synthetic invoices, seed 2026, generated by
              <span className="font-mono text-[12.5px]"> backend/cmd/proof</span>. Standard mix 20/30/30/20;
              the long slice is 100 invoices with 16–24 line items and no printed subtotal.
            </li>
            <li>
              <span className="text-ink">Model.</span>{" "}
              <span className="font-mono text-[12.5px]">{standard?.model.split("/").pop()}</span>, temperature 0,
              pinned under the strict budget policy.
            </li>
            <li>
              <span className="text-ink">Statistics.</span> 95% intervals from 10,000 paired bootstrap
              iterations; exact McNemar test on the discordant pairs.
            </li>
            <li>
              <span className="text-ink">Limits.</span> Synthetic invoices; trusted facts are supplied by the
              harness (in production they come from the source system); one model, one run.
            </li>
          </ul>
          <p className="mt-3 font-mono text-[11.5px] text-faint">
            reproduce: cd backend &amp;&amp; go run ./cmd/proof -n 100 -seed 2026 -concurrency 6 (standard) ·
            add -mix brutal:100 (long slice) · write-up: docs/BENCHMARK.md
          </p>
        </section>
      </div>
    </div>
  );
}
