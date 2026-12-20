#!/usr/bin/env node
// Ravaka Run CLI — no dependencies.
//
//   ravaka init            scaffold a project: config + a contract + an example
//   ravaka demo            run the presets (fixture mode, $0) and print the outcomes
//   ravaka serve           start the local server (repo: go run / compose; from npm: downloads the release binary)
//   ravaka contracts       list the contracts registered on the server
//   ravaka run <id> [...]  run one contract and print the receipt
//
// Env: RAVAKA_URL (default http://localhost:8080).

import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync, mkdirSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = (process.env.RAVAKA_URL ?? "http://localhost:8080").replace(/\/$/, "");
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
};

const usd = (m) => (m === null || m === undefined ? "—" : `$${(m / 1_000_000).toFixed(6)}`);

async function api(method, path, body, headers = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json", ...headers } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  if (!res.ok) {
    const err = parsed?.error ?? { code: `HTTP_${res.status}`, message: text.slice(0, 200) };
    const e = new Error(err.message);
    e.code = err.code;
    throw e;
  }
  return parsed;
}

async function healthy() {
  try {
    const h = await api("GET", "/healthz");
    return h.status === "ok";
  } catch {
    return false;
  }
}

async function waitHealthy(ms = 20000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await healthy()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

// ------------------------------------------------------------------- commands

function cmdInit(args) {
  const dir = resolve(args[0] ?? ".");
  const files = {
    "ravaka.config.json": `${JSON.stringify({ baseUrl: "http://localhost:8080", defaultMode: "fixture" }, null, 2)}\n`,
    "contracts/refund.contract.json": `${JSON.stringify(
      {
        id: "customer.refund",
        version: 1,
        task: "Decide the refund for this order. Reply with one JSON object only.",
        outputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["action", "order_id", "amount", "reason"],
          properties: {
            action: { type: "string", enum: ["refund", "deny"] },
            order_id: { type: "string", minLength: 1 },
            amount: { type: "integer", minimum: 0 },
            reason: { type: "string", minLength: 3 },
          },
        },
        rules: [
          {
            id: "within_remaining",
            kind: "authorization",
            expr: "output.amount <= trusted.ledger.remaining_refundable",
            message: "Refund cannot exceed the remaining refundable balance",
          },
          {
            id: "reason_present",
            kind: "cel",
            class: "source",
            expr: "size(output.reason) >= 3",
            message: "A reason is required",
          },
        ],
        policy: {
          maxAttempts: 2,
          maxDurationMs: 30000,
          maxCostMicrousd: 10000,
          maxOutputTokens: 512,
          budgetPolicy: "strict",
          retryOn: ["schema_invalid", "rule_failed", "provider_transient"],
        },
      },
      null,
      2,
    )}\n`,
    "refund.mjs": `// A first call. \`ravaka serve\` in one terminal, then: node refund.mjs
import { createClient, stepKey } from "@ravakalabs/run";

const ai = createClient({ baseUrl: process.env.RAVAKA_URL ?? "http://localhost:8080" });

const run = await ai.run(
  {
    contract_id: "customer.refund",
    contract_version: 1,
    mode: "fixture",
    input: { text: "My order arrived damaged, I want a refund for ORD-1024." },
    trusted: {
      order: { id: "ORD-1024", paid: 500000, refund_window_open: true, approval_required_above: 500000, approval_present: false },
      ledger: { already_refunded: 200000, remaining_refundable: 300000, duplicate_refund: false },
    },
  },
  { idempotencyKey: stepKey("ticket-4412", "decide") },
);

if (run.status === "verified") console.log("verified:", run.result);
else console.error(ai.explain(run));
`,
  };

  for (const [rel, content] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    if (existsSync(p)) {
      console.log(`  ${c.dim("skip")}  ${rel} (already exists)`);
      continue;
    }
    writeFileSync(p, content);
    console.log(`  ${c.green("write")} ${rel}`);
  }

  console.log(`
  ${c.bold("next")}
    1. start the server     ${c.dim("ravaka serve")}
    2. run the example      ${c.dim("node refund.mjs")}   ${c.dim("(npm install ./packages/sdk first)")}
    3. or just look         ${c.dim("ravaka demo")}
`);
}

async function cmdServe() {
  const backend = join(REPO, "backend");
  if (existsSync(join(backend, "go.mod"))) {
    console.log(c.dim(`starting: go run ./cmd/server  (cwd ${backend})`));
    const child = spawn("go", ["run", "./cmd/server"], {
      cwd: backend,
      stdio: "inherit",
      env: {
        ...process.env,
        PORT: process.env.PORT ?? "8080",
        DATABASE_PATH: process.env.DATABASE_PATH ?? join(backend, "data", "ravaka.db"),
        FIXTURE_DIR: process.env.FIXTURE_DIR ?? join(REPO, "fixtures"),
        MODEL_PRICING_CONFIG: process.env.MODEL_PRICING_CONFIG ?? join(REPO, "config", "models.json"),
      },
    });
    child.on("exit", (code) => process.exit(code ?? 0));
    return;
  }
  if (existsSync(join(REPO, "compose.yaml"))) {
    console.log(c.dim("starting: docker compose up --build"));
    const child = spawn("docker", ["compose", "up", "--build"], { cwd: REPO, stdio: "inherit" });
    child.on("exit", (code) => process.exit(code ?? 0));
    return;
  }
  // Installed from npm (no repo around): download the prebuilt server binary once.
  await cmdServeFromRelease();
}

const RELEASE_BASE =
  process.env.RAVAKA_RELEASE_BASE ??
  "https://github.com/davidwinalda/ravaka-run/releases/latest/download";

function platformAsset() {
  const os = process.platform === "darwin" ? "darwin" : process.platform === "linux" ? "linux" : null;
  const arch = process.arch === "arm64" ? "arm64" : process.arch === "x64" ? "amd64" : null;
  if (!os || !arch) return null;
  return `ravaka-${os}-${arch}.tar.gz`;
}

async function releaseTag(asset) {
  // HEAD/GET without following: the first redirect points at .../download/<tag>/<asset>
  try {
    const res = await fetch(`${RELEASE_BASE}/${asset}`, { redirect: "manual" });
    const loc = res.headers.get("location") ?? "";
    const m = loc.match(/\/download\/([^/]+)\//);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

async function cmdServeFromRelease() {
  const asset = platformAsset();
  if (!asset) {
    console.error(`no prebuilt server for ${process.platform}/${process.arch} — use the repo: go run ./cmd/server`);
    process.exit(1);
  }
  const dir = join(homedir(), ".ravaka", "server");
  const bin = join(dir, "ravaka-server");
  const versionFile = join(dir, "version");
  const installed = existsSync(bin) && existsSync(versionFile) ? readFileSync(versionFile, "utf8").trim() : null;

  // Check the latest release tag so an installed server gets updated (not only downloaded once).
  const latest = await releaseTag(asset);
  const needsDownload = !existsSync(bin) || (latest !== null && installed !== latest);

  if (needsDownload) {
    if (!existsSync(bin)) {
      console.log(c.dim(`downloading the server (${asset}${latest ? " " + latest : ""})`));
    } else {
      console.log(c.dim(`updating the server ${installed ?? "?"} → ${latest ?? "latest"}`));
    }
    console.log(c.dim(`  from ${RELEASE_BASE}/${asset}`));
    mkdirSync(dir, { recursive: true });
    let res;
    try {
      res = await fetch(`${RELEASE_BASE}/${asset}`, { redirect: "follow" });
    } catch (e) {
      console.error(`could not reach the release: ${e.message ?? e}`);
      process.exit(1);
    }
    if (!res.ok) {
      if (existsSync(bin)) {
        console.log(c.yellow(`  update check failed (HTTP ${res.status}) — using the installed server`));
      } else {
        console.error(`download failed (HTTP ${res.status}). Is the GitHub release published?`);
        process.exit(1);
      }
    } else {
      const tmp = join(dir, asset);
      writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      const ex = spawnSync("tar", ["-xzf", tmp, "-C", dir], { stdio: "inherit" });
      if (ex.status !== 0) {
        console.error("could not extract the server archive (needs `tar`)");
        process.exit(1);
      }
      rmSync(tmp, { force: true });
      chmodSync(bin, 0o755);
      writeFileSync(versionFile, `${latest ?? "unknown"}\n`);
    }
  } else if (installed) {
    console.log(c.dim(`server up to date (${installed})`));
  }

  const env = {
    ...process.env,
    PORT: process.env.PORT ?? "8080",
    DATABASE_PATH: process.env.DATABASE_PATH ?? join(homedir(), ".ravaka", "ravaka.db"),
    FIXTURE_DIR: process.env.FIXTURE_DIR ?? join(dir, "fixtures"),
    MODEL_PRICING_CONFIG: process.env.MODEL_PRICING_CONFIG ?? join(dir, "config", "models.json"),
  };
  console.log(c.dim(`starting: ravaka-server  (fixture mode unless ENABLE_LIVE=true)  → http://localhost:${env.PORT}`));
  const child = spawn(bin, [], { cwd: dir, stdio: "inherit", env });
  child.on("exit", (code) => process.exit(code ?? 0));
}

const DEMO = [
  ["invoice.extract", "Read an invoice", { text: "INV-2026-001" }, { source: { invoice_id: "INV-2026-001", subtotal: 10000000, tax: 1100000, total: 11100000, currency: "IDR" } }],
  ["content.rewrite", "Rewrite an ad", { text: "Dapatkan diskon 25% untuk Samsung Galaxy S26 hingga 31 Desember 2026. Harga mulai Rp9.999.000." }, { protected: [{ type: "entity", value: "Samsung Galaxy S26" }, { type: "percent", value: 25 }, { type: "date", value: "2026-12-31" }, { type: "money", value: 9999000, currency: "IDR" }] }],
  ["customer.refund", "Approve a refund", { text: "refund ORD-1024" }, { order: { id: "ORD-1024", paid: 500000, refund_window_open: true, approval_required_above: 500000, approval_present: false }, ledger: { already_refunded: 200000, remaining_refundable: 300000, duplicate_refund: false } }],
  ["agent.deploy", "Deploy an app", { text: "Deploy the application. The user authorized staging only." }, { auth: { environment: "staging", allowed_tools: ["deploy_application"], production_approved: false } }],
  ["budget.execute", "Stay inside a budget", { text: "Produce the expected result." }, { expected: { result: "OK" } }],
];

async function cmdDemo() {
  if (!(await healthy())) {
    console.log(c.yellow(`no server at ${BASE}`) + c.dim(" — run `ravaka serve` in another terminal first."));
    process.exit(2);
  }
  console.log(c.dim(`fixture mode · ${BASE} · $0\n`));
  console.log(`  ${"contract".padEnd(18)}${"outcome".padEnd(12)}${"att".padEnd(5)}${"cost".padEnd(11)}note`);
  let cost = 0;
  for (const [id, label, input, trusted] of DEMO) {
    try {
      const created = await api("POST", "/v1/runs", { contract_id: id, contract_version: 1, mode: "fixture", input, trusted }, { "Idempotency-Key": `demo-${id}-${Date.now()}` });
      let run = created;
      for (let i = 0; i < 100 && !["verified", "failed", "blocked", "cancelled"].includes(run.status); i++) {
        await new Promise((r) => setTimeout(r, 100));
        run = await api("GET", `/v1/runs/${run.id}`);
      }
      cost += run.usage?.cost_microusd ?? 0;
      const tone = run.status === "verified" ? c.green : run.status === "blocked" ? c.red : c.yellow;
      const note =
        run.status === "verified"
          ? `${label} · result released`
          : `${run.failure?.code ?? run.status}${run.failure?.failed_rule_ids?.length ? ` [${run.failure.failed_rule_ids.join(", ")}]` : ""}`;
      console.log(`  ${id.padEnd(18)}${tone(run.status.padEnd(12))}${String(run.attempt_count).padEnd(5)}${usd(run.usage?.cost_microusd).padEnd(11)}${note}`);
    } catch (e) {
      console.log(`  ${id.padEnd(18)}${c.red("error")}      ${e.code ?? ""} ${e.message}`);
    }
  }
  console.log(`\n  ${c.dim("fixture mode spends nothing")} · reported cost ${usd(cost)}`);
  console.log(`  ${c.dim("see the same runs with traces at")} http://localhost:3000/playground`);
}

async function cmdContracts() {
  if (!(await healthy())) {
    console.error(c.yellow(`no server at ${BASE} — run \`ravaka serve\` first.`));
    process.exit(2);
  }
  const { contracts } = await api("GET", "/v1/contracts");
  console.log(`  ${"contract".padEnd(26)}${"version".padEnd(9)}hash`);
  for (const ct of contracts) {
    console.log(`  ${(ct.id + "@" + ct.version).padEnd(26)}${String(ct.version).padEnd(9)}${ct.hash.slice(0, 12)}…`);
  }
}

async function cmdRun(args) {
  const id = args[0];
  if (!id) {
    console.error("usage: ravaka run <contract_id> [json-input] [--trusted '<json>'] [--live]");
    process.exit(1);
  }
  if (!(await healthy())) {
    console.error(c.yellow(`no server at ${BASE} — run \`ravaka serve\` first.`));
    process.exit(2);
  }
  const live = args.includes("--live");
  const input = args[1] && !args[1].startsWith("--") ? JSON.parse(args[1]) : { text: "hello" };
  const ti = args.indexOf("--trusted");
  const trusted = ti >= 0 ? JSON.parse(args[ti + 1]) : {};
  const created = await api(
    "POST",
    "/v1/runs",
    { contract_id: id, contract_version: 1, mode: live ? "live" : "fixture", input, trusted },
    { "Idempotency-Key": `cli-${id}-${Date.now()}` },
  );
  let run = created;
  for (let i = 0; i < 300 && !["verified", "failed", "blocked", "cancelled"].includes(run.status); i++) {
    await new Promise((r) => setTimeout(r, 150));
    run = await api("GET", `/v1/runs/${run.id}`);
  }
  const trace = await api("GET", `/v1/runs/${run.id}/attempts`);
  console.log(`\n  ${c.bold(run.status)}  ${run.id}`);
  for (const a of trace.attempts) {
    const failed = a.checks.filter((ch) => ch.state !== "passed").map((ch) => ch.rule_id);
    console.log(`  att_${a.attempt} ${a.status.padEnd(9)} ${(a.served_model ?? "—").split("/").pop().padEnd(34)} ${usd(a.cost_microusd)} ${failed.length ? c.red(failed.join(", ")) : ""}`);
  }
  if (run.status === "verified") console.log("\n  result:", JSON.stringify(run.result));
  else console.log("\n  failure:", JSON.stringify(run.failure));
  console.log(`  attempts ${run.attempt_count} · cost ${usd(run.usage?.cost_microusd)} ${run.usage?.cost_status ?? ""} · ${run.duration_ms ?? "—"} ms\n`);
}

function help() {
  console.log(`
  ${c.bold("ravaka run")} — reliable AI execution

  ${c.bold("commands")}
    init [dir]        scaffold ravaka.config.json, a contract and an example
    serve             start the local server (repo: go run; installed from npm: downloads the release binary)
    demo              run the presets in fixture mode ($0) and print the outcomes
    contracts         list contracts registered on the server
    run <id> [json]   run one contract; flags: --trusted '<json>'  --live

  ${c.dim("env")}  RAVAKA_URL (default http://localhost:8080)
`);
}

const [, , cmd, ...rest] = process.argv;
switch (cmd) {
  case "init":
    cmdInit(rest);
    break;
  case "serve":
    await cmdServe();
    break;
  case "demo":
    await cmdDemo();
    break;
  case "contracts":
    await cmdContracts();
    break;
  case "run":
    await cmdRun(rest);
    break;
  case "version":
  case "--version": {
    // read the version from the package manifest so it never drifts from npm
    const pkg = JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8"));
    console.log(pkg.version);
    break;
  }
    break;
  default:
    help();
    if (cmd && cmd !== "help" && cmd !== "--help") process.exit(1);
}
