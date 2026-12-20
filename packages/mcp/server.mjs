#!/usr/bin/env node
// Ravaka Run MCP server — stdio JSON-RPC, no dependencies.
//
// Gives an agent four tools: run a contract, read a receipt, list contracts,
// list presets. Add it to Claude Code / Cursor / any MCP client:
//
//   claude mcp add ravaka -- node packages/mcp/server.mjs
//
// Env: RAVAKA_URL (default http://localhost:8080), RAVAKA_API_KEY.

import readline from "node:readline";

// Published: the SDK comes from node_modules (@ravakalabs/run). In the repo: ../sdk/dist.
let createClient, createReceipt;
try {
  ({ createClient, createReceipt } = await import("@ravakalabs/run"));
} catch {
  ({ createClient, createReceipt } = await import("../sdk/dist/index.js"));
}

const ai = createClient({
  baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080",
  apiKey: process.env.RAVAKA_API_KEY,
});

const PROTOCOL = "2024-11-05";

const TOOLS = [
  {
    name: "ravaka_run",
    description:
      "Execute a contract against an AI operation. Returns verified result or a typed failure. " +
      "Only status 'verified' carries a result; authorization_denied and budget_exceeded are terminal.",
    inputSchema: {
      type: "object",
      required: ["contract_id", "input"],
      properties: {
        contract_id: { type: "string" },
        contract_version: { type: "number", default: 1 },
        input: { type: "object" },
        trusted: { type: "object", description: "facts from your system; never from the model" },
        mode: { type: "string", enum: ["fixture", "live"], default: "fixture" },
        model: { type: "string" },
        idempotency_key: { type: "string", description: "one key per logical step" },
      },
    },
  },
  {
    name: "ravaka_receipt",
    description: "Read a run: status, result or failure, per-attempt checks, served model, cost.",
    inputSchema: {
      type: "object",
      required: ["run_id"],
      properties: { run_id: { type: "string" } },
    },
  },
  {
    name: "ravaka_contracts",
    description: "List the contracts registered on the server.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "ravaka_presets",
    description: "List the curated preset cases (input + trusted facts + expected).",
    inputSchema: { type: "object", properties: {} },
  },
];

function text(payload) {
  return [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2) }];
}

async function callTool(name, args) {
  if (name === "ravaka_run") {
    const run = await ai.run(
      {
        contract_id: args.contract_id,
        contract_version: args.contract_version ?? 1,
        input: args.input,
        trusted: args.trusted,
        mode: args.mode ?? "fixture",
        model: args.model,
      },
      { idempotencyKey: args.idempotency_key },
    );
    const trace = await ai.getAttempts(run.id);
    const receipt = createReceipt(run, trace);
    return {
      run_id: run.id,
      status: run.status,
      result: run.status === "verified" ? run.result : null,
      failure: run.failure,
      explanation: ai.explain(run),
      attempts: trace.attempts.map((a) => ({
        attempt: a.attempt,
        status: a.status,
        served_model: a.served_model,
        decision: a.decision,
        failed: a.checks.filter((c) => c.state !== "passed").map((c) => c.rule_id),
      })),
      receipt,
    };
  }
  if (name === "ravaka_receipt") {
    const run = await ai.getRun(args.run_id);
    const trace = await ai.getAttempts(args.run_id);
    return {
      run_id: run.id,
      status: run.status,
      result: run.status === "verified" ? run.result : null,
      failure: run.failure,
      explanation: ai.explain(run),
      attempts: trace.attempts,
      receipt: createReceipt(run, trace),
    };
  }
  if (name === "ravaka_contracts") {
    return ai.contracts.list();
  }
  if (name === "ravaka_presets") {
    const res = await fetch(`${process.env.RAVAKA_URL ?? "http://localhost:8080"}/v1/presets`);
    return res.json();
  }
  throw new Error(`unknown tool ${name}`);
}

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function fail(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return fail(null, -32700, "parse error");
  }
  const { id, method, params } = msg;

  if (method === "initialize") {
    return reply(id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: "ravaka", version: "0.1.0" },
    });
  }
  if (method === "notifications/initialized" || method === "ping") {
    if (id !== undefined) return reply(id, {});
    return;
  }
  if (method === "tools/list") {
    return reply(id, { tools: TOOLS });
  }
  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments ?? {};
    try {
      const out = await callTool(name, args);
      const ok = name === "ravaka_run" || name === "ravaka_receipt" ? out.status === "verified" : true;
      return reply(id, { content: text(out), isError: !ok });
    } catch (e) {
      return reply(id, {
        content: text({ error: e.code ?? "ERROR", message: String(e.message ?? e) }),
        isError: true,
      });
    }
  }
  if (id !== undefined) fail(id, -32601, `method not found: ${method}`);
});
