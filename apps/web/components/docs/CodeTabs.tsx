"use client";

import { useEffect, useState } from "react";
import { Copy } from "@/components/Copy";
import { EXAMPLES, LANG_LABEL, type Lang } from "@/lib/docs-examples";

const ORDER: Lang[] = ["ts", "py", "go"];

export function CodeTabs({
  slug,
  label = "example",
  maxHeight = 420,
}: {
  slug: string;
  label?: string;
  maxHeight?: number;
}) {
  const examples = EXAMPLES[slug] ?? {};
  const langs = ORDER.filter((l) => examples[l]);
  const [lang, setLang] = useState<Lang>(langs[0] ?? "ts");

  // the chosen language follows you across the docs
  useEffect(() => {
    const saved = window.localStorage.getItem("ravaka.lang") as Lang | null;
    if (saved && examples[saved]) setLang(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pick(l: Lang) {
    setLang(l);
    window.localStorage.setItem("ravaka.lang", l);
  }

  const code = examples[lang] ?? "";
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-center gap-1">
          {langs.map((l) => (
            <button
              key={l}
              onClick={() => pick(l)}
              className={`border px-2 py-0.5 font-mono text-[11.5px] ${
                l === lang
                  ? "border-brand bg-brand text-ink"
                  : "border-border text-subtle hover:border-rule-strong hover:text-ink"
              }`}
            >
              {LANG_LABEL[l]}
            </button>
          ))}
          <span className="ml-2 font-mono text-[11px] text-faint">{label}</span>
        </div>
        <Copy text={code} label="copy" />
      </div>
      <pre
        className="mt-1 overflow-auto border border-border bg-panel p-3 font-mono text-[12px] leading-5"
        style={{ maxHeight }}
      >
        {code}
      </pre>
    </div>
  );
}
