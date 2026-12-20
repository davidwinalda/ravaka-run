import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  Ravaka, RavakaError, RavakaTimeoutError, createRavaka, defineContract, isVerified, stepKey,
  createClient, createContract, createPolicy, createRule, createRunner, createReceipt, formatUsd, toMicrousd,
} from "../dist/index.js";

/** Minimal fake backend: scripted responses, records requests. */
function fakeBackend(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null };
      calls.push(entry);
      const { status = 200, json } = handler(entry, calls.length);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        calls,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

const verifiedRun = {
  id: "run_1",
  status: "verified",
  contract_id: "invoice.extract",
  contract_version: 1,
  contract_hash: "abc",
  mode: "fixture",
  model: "m",
  attempt_count: 2,
  result: { total: 11100000 },
  failure: null,
  usage: { input_tokens: 10, output_tokens: 20, cost_microusd: 40, cost_status: "estimated", attempts: 2 },
  duration_ms: 12,
  created_at: "2026-12-18T00:00:00Z",
};

test("createRun sends the idempotency key and the request body", async () => {
  const be = await fakeBackend(() => ({ status: 202, json: { ...verifiedRun, status: "queued" } }));
  const ai = new Ravaka({ baseUrl: be.url, apiKey: "secret" });
  const run = await ai.createRun(
    { contract_id: "invoice.extract", input: { text: "x" } },
    { idempotencyKey: "k-1" },
  );
  assert.equal(run.status, "queued");
  const call = be.calls[0];
  assert.equal(call.method, "POST");
  assert.equal(call.url, "/v1/runs");
  assert.equal(call.headers["idempotency-key"], "k-1");
  assert.equal(call.headers.authorization, "Bearer secret");
  assert.deepEqual(call.body, { contract_id: "invoice.extract", contract_version: 1, input: { text: "x" } });
  await be.close();
});

test("run() polls until terminal and returns the verified union member", async () => {
  let n = 0;
  const be = await fakeBackend(() => {
    n += 1;
    if (n === 1) return { status: 202, json: { ...verifiedRun, status: "queued", result: null } };
    if (n === 2) return { status: 200, json: { ...verifiedRun, status: "running", result: null } };
    return { status: 200, json: verifiedRun };
  });
  const ai = new Ravaka({ baseUrl: be.url, pollIntervalMs: 5 });
  const run = await ai.run({ contract_id: "invoice.extract", input: {} });
  assert.equal(run.status, "verified");
  assert.ok(isVerified(run));
  assert.deepEqual(run.result, { total: 11100000 });
  assert.equal(be.calls.length, 3);
  await be.close();
});

test("a blocked run carries a failure and never a result", async () => {
  const be = await fakeBackend(() => ({
    status: 200,
    json: {
      ...verifiedRun,
      status: "blocked",
      result: null,
      failure: { code: "authorization_denied", message: "1 rule(s) failed", failed_rule_ids: ["within_remaining"] },
    },
  }));
  const ai = new Ravaka({ baseUrl: be.url, pollIntervalMs: 5 });
  const run = await ai.run({ contract_id: "customer.refund", input: {} });
  assert.equal(run.status, "blocked");
  assert.equal(run.result, null);
  assert.equal(run.failure.code, "authorization_denied");
  assert.deepEqual(run.failure.failed_rule_ids, ["within_remaining"]);
  assert.equal(isVerified(run), false);
  await be.close();
});

test("409 conflict surfaces as RavakaError with the server code", async () => {
  const be = await fakeBackend(() => ({
    status: 409,
    json: { error: { code: "IDEMPOTENCY_CONFLICT", message: "same key, different body" } },
  }));
  const ai = new Ravaka({ baseUrl: be.url });
  await assert.rejects(
    () => ai.createRun({ contract_id: "c", input: {} }, { idempotencyKey: "dup" }),
    (err) => {
      assert.ok(err instanceof RavakaError);
      assert.equal(err.status, 409);
      assert.equal(err.code, "IDEMPOTENCY_CONFLICT");
      return true;
    },
  );
  await be.close();
});

test("polling timeout does not hide the run id", async () => {
  const be = await fakeBackend(() => ({ status: 200, json: { ...verifiedRun, status: "running", result: null } }));
  const ai = new Ravaka({ baseUrl: be.url, pollIntervalMs: 5 });
  await assert.rejects(
    () => ai.run({ contract_id: "c", input: {} }, { timeoutMs: 40 }),
    (err) => {
      assert.ok(err instanceof RavakaTimeoutError);
      assert.equal(err.runId, "run_1");
      return true;
    },
  );
  await be.close();
});

test("getAttempts returns checks per attempt", async () => {
  const be = await fakeBackend((call) => {
    if (call.url.endsWith("/attempts")) {
      return {
        status: 200,
        json: {
          attempts: [
            {
              attempt: 1, provider: "fixture", requested_model: "m", served_model: "m", status: "rejected",
              reservation_microusd: 100, cost_microusd: 40, cost_status: "estimated", latency_ms: 3,
              output_preview: "{}", provider_request_id: "", usage: null, decision: "retry",
              checks: [{ rule_id: "balanced_total", kind: "cel", state: "failed", message: "total" }],
            },
          ],
          events: [{ seq: 1, type: "run_started", created_at: "2026-12-18T00:00:00Z" }],
        },
      };
    }
    return { status: 200, json: verifiedRun };
  });
  const ai = new Ravaka({ baseUrl: be.url });
  const t = await ai.getAttempts("run_1");
  assert.equal(t.attempts.length, 1);
  assert.equal(t.attempts[0].checks[0].rule_id, "balanced_total");
  assert.equal(t.attempts[0].checks[0].state, "failed");
  assert.equal(t.events[0].type, "run_started");
  await be.close();
});

test("transport failure is reported as a typed error, not a crash", async () => {
  const ai = new Ravaka({ baseUrl: "http://127.0.0.1:1", pollIntervalMs: 5 });
  await assert.rejects(
    () => ai.getRun("run_1"),
    (err) => {
      assert.ok(err instanceof RavakaError);
      assert.equal(err.code, "TRANSPORT");
      return true;
    },
  );
});

test("cancelRun posts to the cancel endpoint and returns the run", async () => {
  const be = await fakeBackend((call) => {
    if (call.method === "POST" && call.url === "/v1/runs/run_1/cancel") {
      return { status: 200, json: { ...verifiedRun, status: "cancelled", result: null, failure: { code: "cancelled", message: "cancelled by request" } } };
    }
    return { status: 404, json: { error: { code: "NOT_FOUND", message: "nope" } } };
  });
  const ai = new Ravaka({ baseUrl: be.url });
  const run = await ai.cancelRun("run_1");
  assert.equal(run.status, "cancelled");
  assert.equal(run.result, null);
  assert.equal(run.failure.code, "cancelled");
  assert.equal(be.calls[0].method, "POST");
  await be.close();
});


test("defineContract + run(contract) sends contract_id/version and types the result", async () => {
  const Invoice = defineContract({
    id: "invoice.extract",
    version: 1,
    task: "Extract the invoice",
    outputSchema: { type: "object" },
    rules: [{ id: "balanced_total", expr: "output.total == output.subtotal + output.tax" }],
    policy: { maxAttempts: 3 },
  });
  assert.equal(Invoice.key, "invoice.extract@1");

  const be = await fakeBackend(() => ({ status: 202, json: verifiedRun }));
  const ai = createRavaka({ baseUrl: be.url });
  const run = await ai.run(Invoice, { input: { text: "x" }, trusted: { source: {} } });
  assert.equal(run.status, "verified");
  assert.equal(be.calls[0].body.contract_id, "invoice.extract");
  assert.equal(be.calls[0].body.contract_version, 1);
  assert.deepEqual(be.calls[0].body.trusted, { source: {} });
  await be.close();
});

test("contracts.create posts the definition and contracts.get/list read it back", async () => {
  const be = await fakeBackend((call) => {
    if (call.method === "POST" && call.url === "/v1/contracts") {
      return { status: 201, json: { id: "demo.echo", version: 1, hash: "abc", created: true } };
    }
    if (call.url === "/v1/contracts/demo.echo/1") {
      return { status: 200, json: { id: "demo.echo", version: 1, task: "t", outputSchema: {}, rules: [], policy: {} } };
    }
    if (call.url === "/v1/contracts") {
      return { status: 200, json: { contracts: [{ id: "demo.echo", version: 1, hash: "abc" }] } };
    }
    return { status: 404, json: { error: { code: "NOT_FOUND", message: "no" } } };
  });
  const ai = new Ravaka({ baseUrl: be.url });
  const Echo = defineContract({ id: "demo.echo", version: 1, task: "t", outputSchema: {} });
  const created = await ai.contracts.create(Echo);
  assert.equal(created.created, true);
  assert.equal(be.calls[0].body.id, "demo.echo");
  const got = await ai.contracts.get("demo.echo", 1);
  assert.equal(got.id, "demo.echo");
  const list = await ai.contracts.list();
  assert.equal(list.contracts.length, 1);
  await be.close();
});

test("explain() gives one sentence for verified, blocked and failed runs", async () => {
  const ai = new Ravaka({ baseUrl: "http://127.0.0.1:1" });
  const verified = { ...verifiedRun, status: "verified", attempt_count: 2, failure: null };
  assert.match(ai.explain(verified), /verified after 2 attempts/);
  const blocked = {
    ...verifiedRun,
    status: "blocked",
    result: null,
    attempt_count: 1,
    failure: { code: "authorization_denied", message: "1 rule(s) failed", failed_rule_ids: ["within_remaining"] },
  };
  const line = ai.explain(blocked);
  assert.match(line, /^blocked: /);
  assert.match(line, /retrying cannot grant permission/);
  assert.match(line, /within_remaining/);
});

test("stepKey is stable for a workflow step", () => {
  assert.equal(stepKey("run_8f2", 3), "run:run_8f2:step:3");
  assert.equal(stepKey("run_8f2", "decide"), "run:run_8f2:step:decide");
});

test("onAttempt fires when the attempt count changes while polling", async () => {
  let n = 0;
  const be = await fakeBackend(() => {
    n += 1;
    if (n === 1) return { status: 202, json: { ...verifiedRun, status: "queued", result: null, attempt_count: 0 } };
    if (n === 2) return { status: 200, json: { ...verifiedRun, status: "running", result: null, attempt_count: 1 } };
    return { status: 200, json: verifiedRun };
  });
  const ai = new Ravaka({ baseUrl: be.url, pollIntervalMs: 5 });
  const seen = [];
  await ai.run({ contract_id: "invoice.extract", input: {} }, { onAttempt: (i) => seen.push(i.attemptCount) });
  assert.ok(seen.includes(2), `expected attempt 2 in ${JSON.stringify(seen)}`);
  await be.close();
});

test("server hints surface on RavakaError", async () => {
  const be = await fakeBackend(() => ({
    status: 409,
    json: { error: { code: "IDEMPOTENCY_CONFLICT", message: "same key, different body", hint: "use a new Idempotency-Key" } },
  }));
  const ai = new Ravaka({ baseUrl: be.url });
  await assert.rejects(
    () => ai.createRun({ contract_id: "c", input: {} }, { idempotencyKey: "k" }),
    (err) => {
      assert.ok(err instanceof RavakaError);
      assert.equal(err.hint, "use a new Idempotency-Key");
      assert.match(err.message, /use a new Idempotency-Key/);
      return true;
    },
  );
  await be.close();
});


test("createRule builds the three rule kinds", () => {
  assert.deepEqual(createRule.cel("a", "output.x > 0", "x must be positive"), {
    id: "a", kind: "cel", class: "source", expr: "output.x > 0", message: "x must be positive",
  });
  assert.equal(createRule.consistency("b", "output.total == output.subtotal + output.tax").class, "consistency");
  assert.equal(createRule.authorization("c", "output.amount <= trusted.limit").kind, "authorization");
  const pf = createRule.protectedFacts("p", { field: "rewrite", tokens: "trusted.protected", forbidExtra: ["percent"] });
  assert.deepEqual(pf.params, { field: "rewrite", tokens: "trusted.protected", forbid_extra: ["percent"] });
});

test("createPolicy takes USD and milliseconds, and converts to wire units", () => {
  const p = createPolicy({ attempts: 3, timeoutMs: 15_000, budgetUsd: 0.05, mode: "strict", maxOutputTokens: 512 });
  assert.equal(p.maxAttempts, 3);
  assert.equal(p.maxDurationMs, 15000);
  assert.equal(p.maxCostMicrousd, 50000);
  assert.equal(p.budgetPolicy, "strict");
  assert.equal(toMicrousd(0.05), 50000);
  assert.throws(() => toMicrousd(-1), /non-negative/);
});

test("createContract validates locally and reports every problem at once", () => {
  assert.throws(
    () => createContract({ id: "", version: 0, task: "", outputSchema: {}, rules: [{ id: "r", kind: "cel" }] }),
    (err) => {
      assert.match(err.message, /id is required/);
      assert.match(err.message, /version must be >= 1/);
      assert.match(err.message, /task is required/);
      assert.match(err.message, /rule "r" \(cel\) needs an expr/);
      return true;
    },
  );
  const c = createContract({
    id: "invoice.extract", version: 1, task: "Extract", outputSchema: { type: "object" },
    rules: [createRule.consistency("balanced_total", "output.total == output.subtotal + output.tax")],
    policy: { attempts: 2, budgetUsd: 0.01 },
  });
  assert.equal(c.key, "invoice.extract@1");
  assert.equal(c.definition.policy.maxCostMicrousd, 10000);
  assert.equal(c.definition.rules[0].class, "consistency");
});

test("createRunner binds client + contract + defaults", async () => {
  const be = await fakeBackend(() => ({ status: 202, json: verifiedRun }));
  const ai = createClient({ baseUrl: be.url });
  const Refund = createContract({
    id: "customer.refund", version: 1, task: "Decide", outputSchema: { type: "object" },
    rules: [createRule.authorization("within_remaining", "output.amount <= trusted.ledger.remaining")],
  });
  const refunds = createRunner(ai, Refund, {
    mode: "fixture",
    trusted: { ledger: { remaining: 300000 } },
    idempotencyKey: (input) => `refund:${JSON.stringify(input).length}`,
  });
  await refunds.run({ text: "please refund" });
  const body = be.calls[0].body;
  assert.equal(body.contract_id, "customer.refund");
  assert.equal(body.mode, "fixture");
  assert.deepEqual(body.trusted, { ledger: { remaining: 300000 } });
  assert.equal(be.calls[0].headers["idempotency-key"], "refund:24");
  await be.close();
});

test("createReceipt summarises a run and its trace", () => {
  const run = { ...verifiedRun, status: "verified", attempt_count: 2 };
  const trace = {
    attempts: [
      { attempt: 1, served_model: "m-a", reservation_microusd: 1200 },
      { attempt: 2, served_model: "m-b", reservation_microusd: 1200 },
    ],
    events: [],
  };
  const r = createReceipt(run, trace);
  assert.equal(r.status, "verified");
  assert.deepEqual(r.servedModels, ["m-a", "m-b"]);
  assert.equal(r.reservedUsd, formatUsd(2400));
  assert.equal(r.costUsd, formatUsd(40));
  assert.deepEqual(r.failedRules, []);
});
