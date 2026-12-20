// Ravaka Run behind Express.
//   npm install express
//   RAVAKA_URL=http://localhost:8090 node examples/frameworks/express.mjs
import express from "express";
import { createClient, stepKey } from "../../packages/sdk/dist/index.js";

const app = express();
app.use(express.json());
const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080" });

app.post("/refunds", async (req, res) => {
  const { ticket_id = "unknown", text = "", trusted = {}, mode = "fixture" } = req.body ?? {};
  try {
    const run = await ai.run(
      { contract_id: "customer.refund", contract_version: 1, input: { text }, trusted, mode },
      { idempotencyKey: stepKey(`ticket-${ticket_id}`, "decide") },
    );
    if (run.status === "verified") {
      return res.json({ decision: run.result, attempts: run.attempt_count, explanation: ai.explain(run) });
    }
    const code = run.failure?.code;
    const status = code === "authorization_denied" ? 409 : code === "budget_exceeded" ? 402 : 422;
    return res.status(status).json({ error: run.failure, explanation: ai.explain(run) });
  } catch (e) {
    return res.status(e.status >= 400 ? e.status : 502).json({ error: { code: e.code, message: e.message } });
  }
});

app.listen(3042, () => console.log("express example on http://localhost:3042"));
