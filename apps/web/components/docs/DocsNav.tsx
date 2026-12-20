"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { NAV } from "@/lib/docs";

export function DocsSidebar() {
  const pathname = usePathname();
  const [q, setQ] = useState("");
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("q");
    if (fromUrl) setQ(fromUrl);
  }, []);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return NAV;
    return NAV.map((g) => ({
      ...g,
      items: g.items.filter((i) => i.label.toLowerCase().includes(needle) || i.href.toLowerCase().includes(needle)),
    })).filter((g) => g.items.length > 0);
  }, [q]);

  return (
    <nav aria-label="Docs">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search the docs"
        aria-label="Search the docs"
        className="w-full border border-border bg-panel px-2.5 py-1.5 text-[13px] outline-none focus:border-brand"
      />
      <div className="mt-5 space-y-6">
        {groups.map((g) => (
          <div key={g.group}>
            <div className="text-[11px] uppercase tracking-wide text-faint">{g.group}</div>
            <ul className="mt-2 space-y-1">
              {g.items.map((i) => {
                const active = pathname === i.href.split("#")[0] && (i.href.includes("#") ? false : true);
                return (
                  <li key={i.href}>
                    <Link
                      href={i.href}
                      className={`block py-0.5 text-[13.5px] leading-5 ${
                        active ? "text-foreground" : "text-subtle hover:text-foreground"
                      }`}
                    >
                      {i.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}

export function DocsToc() {
  const [items, setItems] = useState<{ id: string; text: string }[]>([]);
  const pathname = usePathname();

  useEffect(() => {
    const els = Array.from(document.querySelectorAll("article h2[id]"));
    setItems(els.map((e) => ({ id: e.id, text: (e.textContent || "").trim() })));
  }, [pathname]);

  if (items.length === 0) return null;

  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-faint">On this page</div>
      <ul className="mt-2 space-y-1">
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} className="block py-0.5 text-[13px] text-subtle hover:text-foreground">
              {i.text}
            </a>
          </li>
        ))}
      </ul>
      <div className="mt-6 space-y-2 border-t border-border pt-4 text-[12.5px] text-subtle">
        <a href="/llms.txt" className="block hover:text-foreground">↗ Open as Markdown (llms.txt)</a>
        <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="block hover:text-foreground">
          ↑ Scroll to top
        </button>
      </div>
    </div>
  );
}
