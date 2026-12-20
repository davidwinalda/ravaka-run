import Link from "next/link";
import { GROUPS, PRIMITIVES } from "@/lib/docs";

export const metadata = { title: "All primitives — Ravaka Run docs" };

export default function AllPrimitives() {
  return (
    <div className="max-w-[720px]">
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight">All primitives</h1>
      <p className="mt-3 text-[16px] leading-7 text-subtle">
        Contracts, rules, limits and receipts your operations are made of.
      </p>
      <p className="mt-6 text-[15px] leading-7">
        Browse by topic. Each name links to its page and examples.
      </p>
      <p className="mt-3 text-[15px] leading-7">
        Import from <code className="font-mono text-[13px]">@ravakalabs/run</code> (TypeScript),{" "}
        <code className="font-mono text-[13px]">ravaka_run</code> (Python) or{" "}
        <code className="font-mono text-[13px]">packages/sdk-go</code> (Go) unless another entry
        point is shown. Install from npm or PyPI:
        <code className="font-mono text-[13px]">npm install @ravakalabs/run</code> ·{" "}
        <code className="font-mono text-[13px]">pip install ravaka-run</code>.
      </p>

      {GROUPS.map((g) => {
        const list = PRIMITIVES.filter((p) => p.group === g);
        if (list.length === 0) return null;
        return (
          <section key={g} className="mt-9">
            <h2 id={g.toLowerCase()} className="border-b border-border pb-2 text-[19px] font-semibold">
              {g}
            </h2>
            <table className="mt-3 w-full border-collapse text-[14px]">
              <thead>
                <tr className="border-b border-border text-left text-[12px] text-faint">
                  <th className="w-[190px] py-2 pr-4 font-normal">Primitive</th>
                  <th className="py-2 font-normal">What it does</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.slug} className="border-b border-border">
                    <td className="py-2.5 pr-4 align-top">
                      <Link href={`/docs/primitives/${p.slug}`} className="font-mono text-[13px] underline-offset-2 hover:underline">
                        {p.name}
                      </Link>
                    </td>
                    <td className="py-2.5 text-subtle">{p.oneLiner}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}
