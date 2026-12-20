"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function NavSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        router.push(q.trim() ? `/docs?q=${encodeURIComponent(q.trim())}` : "/docs");
      }}
      className="hidden md:block"
    >
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search the docs"
        aria-label="Search the docs"
        className="w-[170px] border border-border bg-panel px-2 py-1 font-mono text-[12px] outline-none focus:border-brand"
      />
    </form>
  );
}
