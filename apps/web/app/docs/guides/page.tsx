import Link from "next/link";
import { GUIDES } from "@/lib/docs";

export const metadata = { title: "Guides — Ravaka Run docs" };

export default function Guides() {
  return (
    <div className="max-w-[720px]">
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight">Guides</h1>
      <p className="mt-3 text-[16px] leading-7 text-subtle">
        The five things worth understanding before you rely on a contract.
      </p>
      <div className="mt-8 divide-y divide-border border-y border-border">
        {GUIDES.map((g) => (
          <Link key={g.slug} href={`/docs/guides/${g.slug}`} className="block py-4 hover:bg-panel">
            <div className="text-[17px] font-medium">{g.title}</div>
            <div className="mt-1 text-[14px] leading-6 text-subtle">{g.oneLiner}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
