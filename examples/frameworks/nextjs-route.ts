// A Next.js route handler: the browser only ever receives verified results.
import { createClient, createRunner } from "../packages/sdk/dist/index.js";

const ai = createClient({
  baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080",
  apiKey: process.env.RAVAKA_API_KEY,
});

export async function POST(request: Request) {
  const { ticketId, text, orderRecord } = await request.json();

  const run = await ai.run(
    { contract_id: "customer.refund", contract_version: 1, input: { text }, trusted: orderRecord, mode: "live" },
    // one logical step = one key: a retried request returns the same run
    { idempotencyKey: `ticket:${ticketId}:decide` },
  );

  if (run.status !== "verified") {
    // 409 for a permission denial, 402 for a budget denial, 422 otherwise
    const status = run.failure?.code === "authorization_denied" ? 409
      : run.failure?.code === "budget_exceeded" ? 402 : 422;
    return Response.json({ error: run.failure, explanation: ai.explain(run) }, { status });
  }
  return Response.json({ decision: run.result, attempts: run.attempt_count });
}
