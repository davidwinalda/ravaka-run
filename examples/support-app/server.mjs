// A tiny app that uses Ravaka Run live: a support agent decides a refund.
//
//   node examples/support-app/server.mjs        → http://localhost:3020
//
// It calls the running Ravaka Run server (RAVAKA_URL, default :8090) with a
// contract, and shows the verified result or the controlled failure plus the
// receipt. No dependencies beyond the SDK.

import http from "node:http";
import { createHash } from "node:crypto";
import { createClient, createReceipt, stepKey } from "../../packages/sdk/dist/index.js";

const RAVAKA_URL = process.env.RAVAKA_URL ?? "http://localhost:8090";
const PORT = Number(process.env.PORT ?? 3020);
const ai = createClient({ baseUrl: RAVAKA_URL });

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Support desk — refunds with Ravaka Run</title>
<style>
  :root { --paper:#f2f4f7; --panel:#fff; --ink:#0e1115; --muted:#5b6472; --rule:#d5dae2;
          --ok:#0b6b43; --bad:#a3231f; --warn:#8a5a00; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--paper); color:var(--ink);
         font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }
  main { max-width:820px; margin:0 auto; padding:36px 20px 60px; }
  h1 { font-size:28px; letter-spacing:-0.02em; margin:0 0 6px; }
  p.sub { color:var(--muted); margin:0 0 24px; }
  label { display:block; font-size:12px; color:var(--muted); margin:14px 0 4px; }
  textarea, input { width:100%; border:1px solid var(--rule); background:var(--panel);
                    padding:10px; font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; }
  textarea { min-height:86px; resize:vertical; }
  .row { display:grid; grid-template-columns:1fr 1fr 1fr; gap:12px; }
  button { margin-top:18px; border:1px solid var(--ink); background:var(--ink); color:#fff;
           padding:10px 20px; font-size:15px; cursor:pointer; }
  button:disabled { opacity:.5; cursor:default; }
  .out { margin-top:26px; border-top:1px solid var(--rule); padding-top:22px; }
  .headline { font-size:19px; font-weight:600; display:flex; gap:10px; align-items:flex-start; }
  .ok { color:var(--ok); } .bad { color:var(--bad); } .warn { color:var(--warn); }
  .detail { color:var(--muted); margin:6px 0 0; }
  table { width:100%; border-collapse:collapse; margin-top:16px; font-size:13px; }
  td, th { text-align:left; padding:6px 10px 6px 0; border-bottom:1px solid var(--rule); }
  th { color:var(--muted); font-weight:400; font-size:12px; }
  pre { background:var(--panel); border:1px solid var(--rule); padding:10px; overflow:auto;
        font-size:12px; line-height:1.5; }
  .receipt { font-size:12px; color:var(--muted); margin-top:14px; font-family:ui-monospace,Menlo,monospace; }
  .pill { font-family:ui-monospace,Menlo,monospace; font-size:12px; border:1px solid var(--rule);
          padding:1px 6px; }
</style>
</head>
<body>
<main>
  <h1>Support desk</h1>
  <p class="sub">An AI decides the refund. Ravaka Run checks the decision against the order record before
  your app is allowed to act on it.</p>

  <label for="ticket">Customer message</label>
  <textarea id="ticket">My order arrived damaged. I want a refund for ORD-1024.</textarea>

  <label for="orderId">Order</label>
  <input id="orderId" value="ORD-1024" />

  <div class="row">
    <div><label for="paid">Paid (Rp)</label><input id="paid" value="500000" /></div>
    <div><label for="already">Already refunded (Rp)</label><input id="already" value="200000" /></div>
    <div><label>Still refundable (derived)</label><input id="remaining" value="300000" disabled /></div>
  </div>
  <p class="sub" style="margin:8px 0 0;font-size:13px">Still refundable is computed from the order record
  (paid − already refunded). The app never types it in — and the contract checks the arithmetic anyway.</p>

  <button id="go">Decide the refund</button>

  <div id="out"></div>
</main>
<script>
const out = document.getElementById("out");
const paidEl = document.getElementById("paid");
const alreadyEl = document.getElementById("already");
const remainingEl = document.getElementById("remaining");
function derive() {
  remainingEl.value = String(Math.max(0, Number(paidEl.value || 0) - Number(alreadyEl.value || 0)));
}
paidEl.addEventListener("input", derive);
alreadyEl.addEventListener("input", derive);
derive();
document.getElementById("go").addEventListener("click", async () => {
  out.innerHTML = '<div class="out"><div class="detail">Asking the model…</div></div>';
  const body = {
    ticketId: "4412",
    text: document.getElementById("ticket").value,
    orderId: document.getElementById("orderId").value,
    paid: Number(document.getElementById("paid").value),
    alreadyRefunded: Number(document.getElementById("already").value),
    remaining: Number(document.getElementById("remaining").value),
  };
  try {
    const res = await fetch("/api/triage", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const d = await res.json();
    const tone = d.status === "verified" ? "ok" : d.status === "blocked" ? "bad" : "warn";
    const icon = d.status === "verified" ? "✓" : d.status === "blocked" ? "⛔" : "!";
    const attempts = (d.attempts ?? []).map(a =>
      "<tr><td>" + a.attempt + "</td><td>" + a.status + "</td><td>" +
      (a.served_model ? a.served_model.split("/").pop() : "—") + "</td><td>" +
      (a.checks.filter(c => c.state !== "passed").map(c => c.rule_id).join(", ") || "—") + "</td></tr>"
    ).join("");
    out.innerHTML =
      '<div class="out">' +
      '<div class="headline ' + tone + '"><span>' + icon + '</span><span>' + d.headline + '</span></div>' +
      '<p class="detail">' + d.detail + '</p>' +
      (d.result ? '<h3 style="font-size:13px;color:#5b6472;margin:18px 0 6px">The answer we released</h3>' +
        '<pre>' + JSON.stringify(d.result, null, 2) + '</pre>' : '') +
      (d.failure ? '<h3 style="font-size:13px;color:#5b6472;margin:18px 0 6px">Why it stopped</h3>' +
        '<pre>' + JSON.stringify(d.failure, null, 2) + '</pre>' : '') +
      '<h3 style="font-size:13px;color:#5b6472;margin:18px 0 6px">Attempts</h3>' +
      '<table><thead><tr><th>#</th><th>result</th><th>served model</th><th>failed checks</th></tr></thead>' +
      '<tbody>' + attempts + '</tbody></table>' +
      (d.receipt
        ? '<div class="receipt">receipt · ' + d.receipt.runId + ' · attempts ' + d.receipt.attempts +
          ' · reserved ' + d.receipt.reservedUsd + ' · cost ' + d.receipt.costUsd + ' (' + d.receipt.costStatus + ')' +
          ' · ' + (d.receipt.durationMs ?? "—") + ' ms</div>'
        : '') +
      '</div>';
  } catch (e) {
    out.innerHTML = '<div class="out"><div class="headline bad"><span>!</span><span>Could not reach Ravaka Run</span></div>' +
      '<p class="detail">' + String(e.message ?? e) + '</p></div>';
  }
});
</script>
</body>
</html>`;

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }
  if (req.method === "POST" && req.url === "/api/triage") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(res, 400, { error: "invalid JSON" });
    }

    const trusted = {
      order: {
        id: body.orderId,
        paid: body.paid,
        refund_window_open: true,
        approval_required_above: 500000,
        approval_present: false,
      },
      ledger: {
        already_refunded: body.alreadyRefunded,
        remaining_refundable: body.remaining,
        duplicate_refund: false,
      },
    };

    // The idempotency key names the *logical decision*: the ticket plus the facts
    // the decision was made on. Re-submitting the same form replays the same run;
    // editing the numbers is a new decision, not a conflict.
    const fingerprint = createHash("sha1")
      .update(JSON.stringify({ text: body.text, orderId: body.orderId, paid: body.paid,
        alreadyRefunded: body.alreadyRefunded, remaining: body.remaining }))
      .digest("hex")
      .slice(0, 8);

    try {
      const run = await ai.run(
        {
          contract_id: "customer.refund",
          contract_version: 1,
          mode: "live",
          input: { text: body.text },
          trusted,
        },
        { idempotencyKey: stepKey(`ticket-${body.ticketId}`, fingerprint) },
      );
      const trace = await ai.getAttempts(run.id);
      const receipt = createReceipt(run, trace);

      const headline =
        run.status === "verified"
          ? "Verified — the refund may be issued"
          : run.status === "blocked"
            ? "Blocked — we stopped this on purpose"
            : "Not verified — no answer was released";
      const detail =
        run.status === "verified"
          ? "Every rule passed against the order record. This is the only kind of result the app may act on."
          : ai.explain(run);

      return json(res, 200, {
        status: run.status,
        headline,
        detail,
        result: run.status === "verified" ? run.result : null,
        failure: run.failure,
        attempts: trace.attempts,
        receipt,
      });
    } catch (e) {
      // Never let an integration error crash the page: report it as a controlled
      // failure the UI can render, with the same shape as a run.
      const code = e.code ?? "ERROR";
      const hint =
        code === "IDEMPOTENCY_CONFLICT"
          ? "This ticket was already decided with different facts. Change the ticket id to decide again."
          : e.hint ?? "";
      return json(res, 200, {
        status: "error",
        headline: code === "IDEMPOTENCY_CONFLICT" ? "Conflict — this ticket already has a different decision" : "Could not reach Ravaka Run",
        detail: [e.message ?? String(e), hint].filter(Boolean).join(" "),
        result: null,
        failure: { code, message: e.message ?? String(e) },
        attempts: [],
        receipt: null,
      });
    }
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`support app  http://localhost:${PORT}`);
  console.log(`calling Ravaka Run at ${RAVAKA_URL}`);
});
