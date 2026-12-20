"use client";

import Link from "next/link";
import { useState } from "react";
import { CodeBlock, Copy } from "@/components/Copy";
import { CodeTabs } from "@/components/docs/CodeTabs";
import { InstallTabs } from "@/components/docs/InstallTabs";
import { FRAMEWORKS, GROUPS, PRIMITIVES, QUICKSTART_PROMPT, SDKS } from "@/lib/docs";

export default function DocsHome() {
  const [lang, setLang] = useState(SDKS[0].lang);
  const inLang = FRAMEWORKS.filter((f) => f.sdk === lang);
  const [fw, setFw] = useState(FRAMEWORKS[0].name);
  // A language with no framework recipe (Go) keeps an empty framework — no silent Next.js fallback.
  const framework = inLang.some((f) => f.name === fw) ? fw : inLang[0]?.name ?? "";
  const prompt = QUICKSTART_PROMPT(framework, lang);

  return (
    <div className="max-w-[720px]">
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight">Get Started</h1>
      <p className="mt-3 text-[16px] leading-7 text-subtle">
        Paste one prompt into your agent and you&apos;re set up. Then pick where to go next.
      </p>

      <p className="mt-6 text-[15px] leading-7">
        Ravaka Run is a reliability layer for AI operations: a contract says what an answer must
        satisfy, the engine checks the model&apos;s answer against it, retries with feedback when that
        can help, and refuses when it cannot. It works from TypeScript, Python and Go.
      </p>

      <h2 id="install" className="mt-10 border-b border-border pb-2 text-[20px] font-semibold">
        Install
      </h2>
      <p className="mt-4 text-[15px] leading-7">
        Pick a language, start the server, and you have the API. No account, no key: fixture mode replays
        scripted answers and spends nothing.
      </p>
      <InstallTabs />

      <h2 id="hello-world" className="mt-10 border-b border-border pb-2 text-[20px] font-semibold">
        Hello world — 2 terminals, $0
      </h2>
      <p className="mt-4 text-[15px] leading-7">
        No repo, no Go install: the CLI downloads the server binary once and runs it in fixture mode.
      </p>
      <CodeBlock
        label="terminal 1 — start the server"
        code={`npx @ravakalabs/cli serve          # → http://localhost:8080 (fixture, $0)`}
      />
      <CodeBlock
        label="terminal 2 — a 20-line app"
        code={`mkdir ravaka-hello && cd ravaka-hello && npm init -y && npm install @ravakalabs/run`}
      />
      <CodeBlock
        label="hello.mjs"
        code={`import { createClient } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });

const run = await ai.run(
  { contract_id: "invoice.extract", contract_version: 1 },
  {
    input: { text: "INV-2026-001 subtotal 10000000 tax 1100000 total 11100000 IDR" },
    trusted: {
      source: { invoice_id: "INV-2026-001", subtotal: 10000000, tax: 1100000, total: 11100000, currency: "IDR" },
    },
    mode: "fixture",
  },
);

console.log("status:", run.status);
console.log("result:", run.result ?? run.failure);

const trace = await ai.getAttempts(run.id);
for (const a of trace.attempts) {
  const failed = a.checks.filter((c) => c.state !== "passed").map((c) => c.rule_id);
  console.log(\`attempt \${a.attempt}: \${a.status} → \${a.decision}\${failed.length ? "  failed: " + failed.join(", ") : ""}\`);
}`}
      />
      <CodeBlock
        label="node hello.mjs"
        code={`status: verified
result: { currency: 'IDR', invoice_id: 'INV-2026-001', subtotal: 10000000, tax: 1100000, total: 11100000 }
attempt 1: rejected → retry  failed: balanced_total, source_total
attempt 2: passed → accept`}
      />
      <p className="mt-4 text-[15px] leading-7 text-subtle">
        Attempt 1 had a wrong total, the engine told the model which rules failed, attempt 2 was right — and
        only the verified answer is released. One command, no code:{" "}
        <code className="font-mono text-[13px]">npx @ravakalabs/cli demo</code>.
      </p>

      <h2 id="quick-start" className="mt-10 border-b border-border pb-2 text-[20px] font-semibold">
        Quick Start
      </h2>
      <p className="mt-4 text-[15px] leading-7">
        An <strong className="text-foreground">SDK</strong> is per <em>language</em> — you install one.
        A <strong className="text-foreground">framework</strong> is a recipe for your app, written with that
        SDK. Pick the language, then the framework, then copy the prompt into your agent.
      </p>

      <div className="mt-4 border border-border">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            aria-label="Language / SDK"
            className="border border-border bg-panel px-2 py-1 font-mono text-[12.5px]"
          >
            {SDKS.map((x) => (
              <option key={x.lang} value={x.lang}>{x.lang} SDK</option>
            ))}
          </select>
          {inLang.length > 0 ? (
            <select
              value={framework}
              onChange={(e) => setFw(e.target.value)}
              aria-label="Framework"
              className="border border-border bg-panel px-2 py-1 font-mono text-[12.5px]"
            >
              {inLang.map((f) => (
                <option key={f.name} value={f.name}>{f.name}</option>
              ))}
            </select>
          ) : (
            <span className="border border-dashed border-border px-2 py-1 font-mono text-[12px] text-faint">
              no framework recipe — SDK only
            </span>
          )}
          <span className="font-mono text-[11.5px] text-faint">
            {SDKS.find((x) => x.lang === lang)?.install}
          </span>
          <span className="ml-auto"><Copy text={prompt} label="Copy Prompt" /></span>
        </div>
        <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-6 whitespace-pre-wrap">{prompt}</pre>
      </div>

      <p className="mt-6 text-[15px] leading-7">Then ask your agent to build a contract:</p>
      <div className="mt-3 border border-border">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="font-mono text-[12px] text-faint">Prompt</span>
          <Copy text={`Add a contract so a refund can never exceed what the customer can still get back. Use createContract, createRule.authorization and createPolicy from @ravakalabs/run, register it with POST /v1/contracts, and call ai.run() with trusted facts from our order and ledger tables.`} label="Copy Prompt" />
        </div>
        <pre className="p-4 font-mono text-[12.5px] leading-6 whitespace-pre-wrap">Add a contract so a refund can never exceed what the customer can still get back. Use createContract, createRule.authorization and createPolicy from @ravakalabs/run, register it with POST /v1/contracts, and call ai.run() with trusted facts from our order and ledger tables.</pre>
      </div>

      <h2 id="the-same-call-in-three-sdks" className="mt-10 border-b border-border pb-2 text-[20px] font-semibold">
        The same call, three SDKs
      </h2>
      <p className="mt-4 text-[15px] leading-7">
        TypeScript, Python and Go speak the same wire API. The language you pick here follows you
        across every primitive page.
      </p>
      <CodeTabs slug="run" label="ai.run · createContract · createPolicy" />

      <h2 id="find-a-primitive" className="mt-10 border-b border-border pb-2 text-[20px] font-semibold">
        Find a primitive
      </h2>
      <p className="mt-4 text-[15px] leading-7">
        Every piece has one job. Browse by topic — each name links to its page.
      </p>
      <div className="mt-4 space-y-6">
        {GROUPS.map((g) => {
          const list = PRIMITIVES.filter((p) => p.group === g);
          if (list.length === 0) return null;
          return (
            <div key={g}>
              <div className="text-[13px] font-medium">{g}</div>
              <table className="mt-2 w-full border-collapse text-[14px]">
                <tbody>
                  {list.map((p) => (
                    <tr key={p.slug} className="border-b border-border">
                      <td className="w-[190px] py-2 pr-4 align-top">
                        <Link href={`/docs/primitives/${p.slug}`} className="font-mono text-[13px] underline-offset-2 hover:underline">
                          {p.name}
                        </Link>
                      </td>
                      <td className="py-2 text-subtle">{p.oneLiner}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>

      <h2 id="work-with-agents" className="mt-10 border-b border-border pb-2 text-[20px] font-semibold">
        Work with agents
      </h2>
      <p className="mt-4 text-[15px] leading-7">
        Agents get the same primitives through three surfaces:{" "}
        <Link href="/docs/agents" className="underline">the Agents page</Link>,{" "}
        <code className="font-mono text-[13px]">GET /llms.txt</code>, and the MCP server.
      </p>
    </div>
  );
}
