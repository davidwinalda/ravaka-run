// Wrap a contract as a tool an agent can call. The agent never sees an
// unverified answer, and gets a receipt it can quote.
import { createClient, createReceipt, stepKey } from "../packages/sdk/dist/index.js";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080" });

export async function decideRefund(args: { runId: string; step: number; text: string; trusted: unknown }) {
  const run = await ai.run(
    { contract_id: "customer.refund", contract_version: 1, input: { text: args.text }, trusted: args.trusted, mode: "fixture" },
    { idempotencyKey: stepKey(args.runId, args.step) },
  );
  const trace = await ai.getAttempts(run.id);
  return {
    ok: run.status === "verified",
    result: run.status === "verified" ? run.result : null,
    explanation: ai.explain(run),
    receipt: createReceipt(run, trace),
  };
}
