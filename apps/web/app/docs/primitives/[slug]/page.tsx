import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeTabs } from "@/components/docs/CodeTabs";
import { PRIMITIVES } from "@/lib/docs";

export function generateStaticParams() {
  return PRIMITIVES.map((p) => ({ slug: p.slug }));
}

export default async function PrimitivePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = PRIMITIVES.find((x) => x.slug === slug);
  if (!p) notFound();
  const idx = PRIMITIVES.findIndex((x) => x.slug === slug);
  const prev = PRIMITIVES[idx - 1];
  const next = PRIMITIVES[idx + 1];

  return (
    <div className="max-w-[720px]">
      <div className="flex items-start justify-between gap-4">
        <h1 className="font-mono text-[30px] font-semibold tracking-tight">{p.name}</h1>
        <div className="flex gap-1.5 pt-2">
          {prev && (
            <Link href={`/docs/primitives/${prev.slug}`} aria-label={`Previous: ${prev.name}`}
              className="border border-border px-2 py-1 text-[12px] text-subtle hover:text-foreground">←</Link>
          )}
          {next && (
            <Link href={`/docs/primitives/${next.slug}`} aria-label={`Next: ${next.name}`}
              className="border border-border px-2 py-1 text-[12px] text-subtle hover:text-foreground">→</Link>
          )}
        </div>
      </div>
      <p className="mt-2 text-[16px] leading-7 text-subtle">{p.oneLiner}</p>

      <p className="mt-6 text-[15px] leading-7">{p.what}</p>

      {p.signature && (
        <pre className="mt-4 overflow-x-auto border border-border bg-panel p-3 font-mono text-[12.5px] leading-6">{p.signature}</pre>
      )}

      <CodeTabs slug={p.slug} label={p.name} maxHeight={460} />

      <h2 id="what-it-does" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">What it does</h2>
      <p className="mt-3 text-[15px] leading-7">{p.what}</p>

      <h2 id="use-it" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Use it</h2>
      <ol className="mt-3 space-y-4">
        {p.useIt.map((s, i) => (
          <li key={s.title} className="relative pl-8">
            <span className="absolute left-0 top-0 flex h-6 w-6 items-center justify-center rounded-full border border-rule-strong bg-panel font-mono text-[11px] text-subtle">
              {i + 1}
            </span>
            <div className="text-[15px] font-medium">{s.title}</div>
            <p className="mt-0.5 text-[14px] leading-6 text-subtle">{s.body}</p>
          </li>
        ))}
      </ol>

      {p.options && (
        <>
          <h2 id="options" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Options</h2>
          <table className="mt-3 w-full border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-faint">
                <th className="py-2 pr-4 font-normal">Option</th>
                <th className="py-2 pr-4 font-normal">Type</th>
                <th className="py-2 font-normal">Note</th>
              </tr>
            </thead>
            <tbody>
              {p.options.map((o) => (
                <tr key={o.name} className="border-b border-border">
                  <td className="py-2 pr-4 font-mono text-[12.5px]">{o.name}</td>
                  <td className="py-2 pr-4 font-mono text-[12px] text-subtle">{o.type}</td>
                  <td className="py-2 text-subtle">{o.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
