import { CodeBlock } from "@/components/Copy";
import { AGENT_SURFACES, FRAMEWORKS, SDKS } from "@/lib/docs";

export const metadata = { title: "Frameworks — Ravaka Run docs" };

export default function Frameworks() {
  return (
    <div className="max-w-[720px]">
      <h1 className="text-[34px] font-semibold leading-tight tracking-tight">Frameworks</h1>
      <p className="mt-3 text-[16px] leading-7 text-subtle">
        Two different things, easy to confuse: an <strong className="text-foreground">SDK</strong> is per
        language, a <strong className="text-foreground">framework</strong> is a recipe for your app that uses it.
      </p>

      <div className="mt-6 border-l-2 border-ink bg-panel p-4 text-[14px] leading-6">
        <div className="font-mono text-[12px] text-faint">the relation</div>
        <pre className="mt-2 overflow-x-auto font-mono text-[12.5px] leading-6">{`app (framework) ──uses──► SDK (per language) ──HTTP──► Ravaka Run server`}</pre>
        <div className="mt-2 text-subtle">
          Install <em>one</em> SDK for the language you write. Then copy the recipe for your framework — the
          recipe is just a few lines that call that SDK.
        </div>
      </div>

      <h2 id="sdks" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        1 · SDKs — one per language
      </h2>
      <table className="mt-3 w-full border-collapse text-[14px]">
        <thead>
          <tr className="border-b border-border text-left text-[12px] text-faint">
            <th className="py-2 pr-4 font-normal">Language</th>
            <th className="py-2 pr-4 font-normal">Package</th>
            <th className="py-2 pr-4 font-normal">Install</th>
            <th className="py-2 font-normal">Used by</th>
          </tr>
        </thead>
        <tbody>
          {SDKS.map((s) => (
            <tr key={s.lang} className="border-b border-border">
              <td className="py-2.5 pr-4">{s.lang}</td>
              <td className="py-2.5 pr-4 font-mono text-[12px] text-subtle">{s.pkg}</td>
              <td className="py-2.5 pr-4 font-mono text-[12px] text-subtle">{s.install}</td>
              <td className="py-2.5 text-subtle">
                {FRAMEWORKS.filter((f) => f.sdk === s.lang).map((f) => f.name).join(", ") || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="frameworks" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        2 · Frameworks — a recipe using that SDK
      </h2>
      <table className="mt-3 w-full border-collapse text-[14px]">
        <thead>
          <tr className="border-b border-border text-left text-[12px] text-faint">
            <th className="py-2 pr-4 font-normal">Framework</th>
            <th className="py-2 pr-4 font-normal">SDK it uses</th>
            <th className="py-2 pr-4 font-normal">File</th>
            <th className="py-2 font-normal">Note</th>
          </tr>
        </thead>
        <tbody>
          {FRAMEWORKS.map((f) => (
            <tr key={f.name} className="border-b border-border">
              <td className="py-2.5 pr-4">{f.name}</td>
              <td className="py-2.5 pr-4 font-mono text-[12px] text-subtle">{f.sdk}</td>
              <td className="py-2.5 pr-4 font-mono text-[12px] text-subtle">{f.file}</td>
              <td className="py-2.5 text-subtle">{f.note}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="not-a-framework" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">
        Not frameworks — other surfaces
      </h2>
      <table className="mt-3 w-full border-collapse text-[14px]">
        <tbody>
          {AGENT_SURFACES.map((x) => (
            <tr key={x.name} className="border-b border-border">
              <td className="w-[160px] py-2.5 pr-4 align-top">{x.name}</td>
              <td className="w-[280px] py-2.5 pr-4 align-top font-mono text-[12px] text-subtle">{x.file}</td>
              <td className="py-2.5 text-subtle">{x.note}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 id="nextjs" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Next.js</h2>
      <p className="mt-3 text-[15px] leading-7">
        A route handler that returns only verified results. A blocked refund becomes 409, a budget stop
        402, anything else 422.
      </p>
      <CodeBlock
        label="app/api/refunds/route.ts"
        code={`import { createClient } from "@ravakalabs/run";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL! });

export async function POST(request: Request) {
  const { ticketId, text, trusted } = await request.json();
  const run = await ai.run(
    { contract_id: "customer.refund", contract_version: 1, input: { text }, trusted, mode: "live" },
    { idempotencyKey: \`ticket:\${ticketId}:decide\` },
  );
  if (run.status !== "verified") {
    const status = run.failure?.code === "authorization_denied" ? 409
      : run.failure?.code === "budget_exceeded" ? 402 : 422;
    return Response.json({ error: run.failure, explanation: ai.explain(run) }, { status });
  }
  return Response.json({ decision: run.result, attempts: run.attempt_count });
}`}
      />

      <h2 id="fastapi" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">FastAPI</h2>
      <CodeBlock
        label="examples/frameworks/fastapi_app.py"
        code={`from ravaka_run import RavakaError, create_client, step_key

ai = create_client(os.environ.get("RAVAKA_URL", "http://localhost:8080"))

@app.post("/refunds")
def decide_refund(body: dict):
    run = ai.run(
        "customer.refund",
        params={"contract_version": 1, "mode": body.get("mode", "fixture"),
                "input": {"text": body.get("text", "")}, "trusted": body.get("trusted", {})},
        idempotency_key=step_key(f"ticket-{body.get('ticket_id', 'unknown')}", "decide"),
    )
    if run["status"] == "verified":
        return {"decision": run["result"], "attempts": run["attempt_count"]}
    code = (run.get("failure") or {}).get("code")
    status = 409 if code == "authorization_denied" else 402 if code == "budget_exceeded" else 422
    return JSONResponse({"error": run["failure"]}, status_code=status)`}
      />

      <h2 id="go" className="mt-9 border-b border-border pb-2 text-[19px] font-semibold">Go</h2>
      <CodeBlock
        label="packages/sdk-go"
        code={`client := ravaka.New("http://localhost:8080", "")
run, err := client.Run(ctx, ravaka.Request{
    ContractID: "invoice.extract", ContractVersion: 1,
    Input:   map[string]any{"text": text},
    Trusted: map[string]any{"source": source},
}, ravaka.WithIdempotencyKey(ravaka.StepKey("job-1", 1)))
if run.Verified() { fmt.Println(ravaka.Explain(run)) }`}
      />
    </div>
  );
}
