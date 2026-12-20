import { notFound } from "next/navigation";
import { GUIDES } from "@/lib/docs";

export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

type Block = { kind: "p" | "pre" | "ul" | "table"; text?: string; lines?: string[]; rows?: string[][] };

// Tiny renderer: paragraphs, 4-space code blocks, "- " lists, | tables |.
function parse(body: string): Block[] {
  const out: Block[] = [];
  const lines = body.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (/^\s{4}/.test(line)) {
      const code: string[] = [];
      while (i < lines.length && (/^\s{4}/.test(lines[i]) || !lines[i].trim())) {
        if (!lines[i].trim() && !/^\s{4}/.test(lines[i + 1] ?? "")) break;
        code.push(lines[i].replace(/^ {4}/, ""));
        i++;
      }
      out.push({ kind: "pre", text: code.join("\n") });
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        const cells = lines[i].split("|").slice(1, -1).map((c) => c.trim());
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
        i++;
      }
      out.push({ kind: "table", rows });
      continue;
    }
    if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith("- ")) { items.push(lines[i].slice(2)); i++; }
      out.push({ kind: "ul", lines: items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s{4}/.test(lines[i]) && !lines[i].startsWith("|") && !lines[i].startsWith("- ")) {
      para.push(lines[i].trim());
      i++;
    }
    out.push({ kind: "p", text: para.join(" ") });
  }
  return out;
}

function inline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("`") && p.endsWith("`")) return <code key={i} className="font-mono text-[13px]">{p.slice(1, -1)}</code>;
    return <span key={i}>{p}</span>;
  });
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const g = GUIDES.find((x) => x.slug === slug);
  if (!g) notFound();
  const blocks = parse(g.body.replace(/^ {4}/gm, "    "));

  return (
    <div className="max-w-[720px]">
      <h1 className="text-[30px] font-semibold leading-tight tracking-tight">{g.title}</h1>
      <p className="mt-2 text-[16px] leading-7 text-subtle">{g.oneLiner}</p>

      <h2 id="details" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Details</h2>
      <div className="mt-4 space-y-4">
        {blocks.map((b, i) => {
          if (b.kind === "pre") {
            return (
              <pre key={i} className="overflow-x-auto border border-border bg-panel p-3 font-mono text-[12.5px] leading-6">
                {b.text}
              </pre>
            );
          }
          if (b.kind === "ul") {
            return (
              <ul key={i} className="list-disc space-y-1 pl-5 text-[15px] leading-7">
                {b.lines!.map((l, j) => <li key={j}>{inline(l)}</li>)}
              </ul>
            );
          }
          if (b.kind === "table") {
            const [head, ...rows] = b.rows!;
            return (
              <table key={i} className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-faint">
                    {head.map((h) => <th key={h} className="py-2 pr-4 font-normal">{inline(h)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, j) => (
                    <tr key={j} className="border-b border-border">
                      {r.map((c, k) => <td key={k} className="py-2 pr-4 align-top text-subtle">{inline(c)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          }
          return <p key={i} className="text-[15px] leading-7">{inline(b.text!)}</p>;
        })}
      </div>
    </div>
  );
}
