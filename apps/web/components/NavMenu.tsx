"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const GROUPS = [
  {
    label: "Apps",
    note: "real apps with their own database",
    items: [
      { href: "/intake", label: "Invoice intake", note: "only invoices that match the purchase order get booked" },
      { href: "/sql", label: "SQL guard", note: "the model writes SQL; read-only + LIMIT enforced" },
      { href: "/refund", label: "Refund desk", note: "the model decides refunds; balance + window enforced" },
    ],
  },
  {
    label: "Tools",
    note: "around the engine",
    items: [
      { href: "/playground", label: "Playground", note: "five contracts, trace per attempt" },
      { href: "/build", label: "Build", note: "one sentence → a validated contract" },
      { href: "/contracts", label: "Contracts", note: "the contract files" },
      { href: "/runs", label: "Runs", note: "run history and evidence" },
      { href: "/benchmarks", label: "Benchmarks", note: "two slices of 100 invoices, four ways, measured" },
    ],
  },
];

export function NavMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("menu") === "1") setOpen(true);
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-1 text-[13.5px] text-subtle hover:text-ink"
      >
        Apps &amp; tools
        <span className="font-mono text-[10px]">{open ? "▴" : "▾"}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+10px)] z-50 w-[520px] border border-border bg-panel p-5 shadow-[0_10px_40px_rgba(14,17,21,0.10)]"
        >
          <div className="grid grid-cols-2 gap-6">
            {GROUPS.map((g) => (
              <div key={g.label}>
                <div className="text-[11px] uppercase tracking-[0.14em] text-faint">{g.label}</div>
                <div className="mt-0.5 text-[11.5px] text-faint">{g.note}</div>
                <ul className="mt-3 space-y-2.5">
                  {g.items.map((i) => (
                    <li key={i.href}>
                      <Link
                        href={i.href}
                        onClick={() => setOpen(false)}
                        className="block border-l-2 border-transparent pl-2 hover:border-ink"
                      >
                        <span className="block text-[13.5px] text-ink">{i.label}</span>
                        <span className="block text-[12px] leading-4 text-subtle">{i.note}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
