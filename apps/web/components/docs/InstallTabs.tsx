"use client";

import { useState } from "react";
import { Copy } from "@/components/Copy";

const LANGS = [
  {
    key: "ts",
    label: "TypeScript",
    install: `npm install ./packages/sdk        # from this repo
# not on npm yet — once published: npm install @ravakalabs/run`,
    call: `import { createClient, createContract, createPolicy, createRule } from "@ravakalabs/run";

const ai = createClient({ baseUrl: "http://localhost:8080" });`,
  },
  {
    key: "py",
    label: "Python",
    install: `pip install ./packages/sdk-python   # from this repo
# not on PyPI yet — once published: pip install ravaka-run`,
    call: `from ravaka_run import create_client, create_contract, create_policy, create_rule

ai = create_client("http://localhost:8080")`,
  },
  {
    key: "go",
    label: "Go",
    install: `# in go.mod, point the module at this repo:
#   require github.com/davidwinalda/ravaka-run/packages/sdk-go v0.0.0
#   replace github.com/davidwinalda/ravaka-run/packages/sdk-go => ./packages/sdk-go
# not published yet — no go get today`,
    call: `import "github.com/davidwinalda/ravaka-run/packages/sdk-go"

client := ravaka.New("http://localhost:8080", "")`,
  },
];

const SERVER = `docker compose up --build -d        # fixture mode, no key needed
# or, without Docker:
cd backend && go run ./cmd/server`;

const CLI = `node packages/cli/bin/ravaka.mjs init    # config + a contract + an example
node packages/cli/bin/ravaka.mjs serve   # start the local server
node packages/cli/bin/ravaka.mjs demo    # run the presets in fixture mode ($0)
# not on npm yet — once published: npx @ravakalabs/cli <cmd>`;

export function InstallTabs() {
  const [lang, setLang] = useState(LANGS[0].key);
  const l = LANGS.find((x) => x.key === lang) ?? LANGS[0];

  return (
    <div className="mt-4 space-y-3">
      <div className="border border-border">
        <div className="flex items-center gap-1 border-b border-border px-3 py-2">
          {LANGS.map((x) => (
            <button
              key={x.key}
              onClick={() => setLang(x.key)}
              className={`border px-2 py-0.5 font-mono text-[11.5px] ${
                x.key === lang ? "border-brand bg-brand text-ink" : "border-border text-subtle hover:text-ink"
              }`}
            >
              {x.label}
            </button>
          ))}
          <span className="ml-auto"><Copy text={l.install} label="copy" /></span>
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-6 whitespace-pre-wrap">{l.install}</pre>
      </div>

      <div className="border border-border">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="font-mono text-[12px] text-faint">start the server</span>
          <Copy text={SERVER} label="copy" />
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-6 whitespace-pre-wrap">{SERVER}</pre>
      </div>

      <div className="border border-border">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="font-mono text-[12px] text-faint">or the CLI</span>
          <Copy text={CLI} label="copy" />
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-6 whitespace-pre-wrap">{CLI}</pre>
      </div>
    </div>
  );
}
