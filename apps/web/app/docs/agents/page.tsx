import { CodeBlock, Copy } from "@/components/Copy";
import { CodeTabs } from "@/components/docs/CodeTabs";
import { AGENT_PROMPT } from "@/lib/docs";

export const metadata = { title: "Built for Agents — Ravaka Run docs" };

export default function Agents() {
  return (
    <div className="max-w-[720px]">
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight">Built for Agents</h1>
      <p className="mt-3 text-[16px] leading-7 text-subtle">
        Ravaka Run gives agents the building blocks to write contracts, and the tools to read what happened.
      </p>

      <h2 id="agents-build-contracts" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        Agents build contracts
      </h2>
      <p className="mt-3 text-[15px] leading-7">
        You can ask an agent to add a reliability check in one sentence. The agent composes the
        primitives — <code className="font-mono text-[13px]">createContract</code>,{" "}
        <code className="font-mono text-[13px]">createRule.*</code>,{" "}
        <code className="font-mono text-[13px]">createPolicy</code> — and registers the result.
      </p>
      <CodeTabs slug="create-contract" label="a contract an agent writes" />
      <CodeBlock
        label="…then registers it"
        code={`// TypeScript
await ai.contracts.create(Refund);
// Python
ai.create_contract(Refund)
// Go
client.CreateContract(ctx, Refund)
// or over HTTP: POST /v1/contracts   (201 created · 200 same hash · 409 different definition)`}
      />

      <h2 id="copy-prompt" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        Copy the prompt
      </h2>
      <div className="mt-3 border border-border">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="font-mono text-[12px] text-faint">Prompt</span>
          <Copy text={AGENT_PROMPT} label="Copy Prompt" />
        </div>
        <pre className="whitespace-pre-wrap p-4 font-mono text-[12.5px] leading-6">{AGENT_PROMPT}</pre>
      </div>

      <h2 id="agents-use-ravaka" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        Agents use Ravaka Run
      </h2>
      <p className="mt-3 text-[15px] leading-7">
        An agent can run a contract, read a receipt, list contracts and list presets — four tools over
        MCP, no dependencies:
      </p>
      <CodeBlock
        label="MCP server"
        code={`claude mcp add ravaka --env RAVAKA_URL=http://localhost:8080 -- npx @ravakalabs/mcp

# tools: ravaka_run · ravaka_receipt · ravaka_contracts · ravaka_presets
# isError is true whenever the run is not "verified" — a blocked run cannot be read as an answer`}
      />

      <h2 id="skills" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Skills and docs</h2>
      <table className="mt-3 w-full border-collapse text-[14px]">
        <tbody>
          {[
            ["skills/ravaka-contracts/SKILL.md", "the skill an agent loads: rule kinds, policy, call pattern"],
            ["skills.sh.json", "points at ./skills so npx skills add finds it"],
            ["CLAUDE.md / AGENTS.md", "tell Claude Code and other agents to use the skill"],
            ["GET /llms.txt", "the whole API, error codes, SDK primitives and the prompt in one file"],
            ["node_modules/@ravakalabs/run/docs/llms.txt", "the same file ships inside the package — an agent can read it without the server"],
          ].map(([a, b]) => (
            <tr key={a} className="border-b border-border">
              <td className="w-[260px] py-2 pr-4 align-top font-mono text-[12px]">{a}</td>
              <td className="py-2 text-subtle">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
