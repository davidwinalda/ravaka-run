"use client";

import { useState } from "react";

export function Copy({
  text,
  label = "copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [done, setDone] = useState(false);

  async function click() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard API can be blocked; fall back to a hidden textarea
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        /* ignore */
      }
      document.body.removeChild(ta);
    }
    setDone(true);
    setTimeout(() => setDone(false), 1400);
  }

  return (
    <button
      type="button"
      onClick={click}
      aria-label={`Copy ${label}`}
      className={`border border-rule px-2 py-0.5 font-mono text-[11px] text-subtle hover:border-rule-strong hover:text-ink ${className}`}
    >
      {done ? "copied" : label}
    </button>
  );
}

export function CodeBlock({
  code,
  label,
  maxHeight = 360,
}: {
  code: string;
  label?: string;
  maxHeight?: number;
}) {
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-mono text-[11px] text-faint">{label}</span>
        <Copy text={code} label="copy" />
      </div>
      <pre
        className="mt-1 overflow-auto border border-rule bg-panel p-3 font-mono text-[12px] leading-5"
        style={{ maxHeight }}
      >
        {code}
      </pre>
    </div>
  );
}
