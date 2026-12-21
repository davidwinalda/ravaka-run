# Demo video — shot list (target 4:00 · hard stop 5:00 · your own voice)

> **Slide deck:** live at <https://ravaka-run-deck.vercel.app/> (or open [`docs/slides.html`](slides.html) locally — 13 slides, brand theme).
> `←` / `→` or click to navigate · `N` speaker notes · `F` fullscreen. The notes hold the
> exact lines to say on each slide; switch to the browser for the two live showcases.

## Official requirements (checked against what-to-submit + rubrics, 2026-12-20)

- **One demo video**, recorded **in your own voice** (any language). Human speaker required.
  **AI-generated voices / videos are prohibited → ineligible.**
- **Aim for 4 minutes. Recording stops at 5 minutes.**
- Must cover, in this order:
  1. **Problem and who it affects**
  2. **Design** and **how you used Fireworks Nexus** with your **coding agent** and **model option**
  3. **Run the project on screen with a real input** and show the result
  4. Say **“My favorite feature about Fireworks Nexus is…”** and give an **example from your build**
- Indie track rubric: **User value 40%** · **Technical execution 30%** ·
  **Presentation & demonstration 25%** · **Documentation 5%**.
- Deadline: **Sun 20 Dec 8:59 PM PST = Mon 21 Dec 11:59 WIB** (target: tonight 22:00 WIB).

## Before you record

Services (all on this machine):

```bash
curl -s localhost:8090/healthz        # {"db":"ok","live":true,...}  ← live model
curl -s -o /dev/null -w "%{http_code}\n" localhost:3001/   # web
# apps: refund-desk :3060 · sql-guard :3050 · invoice-intake :3030
```

Open these tabs, in this order:

1. `http://localhost:3001/` — landing (hero receipt + "Measured, not asserted")
2. `http://localhost:3001/refund` — Refund desk (real app, real order/ledger DB)
3. `http://localhost:3001/benchmarks` — benchmarks (91 → 0 + the refused example)
4. `http://localhost:3001/sql` — SQL guard (optional, if time)
5. `https://github.com/davidwinalda/ravaka-run` or `https://www.npmjs.com/package/@ravakalabs/run` (optional, 5 s)

Recording: 1280×800 or larger, browser zoom 100 %, terminal font large, QuickTime
(File → New Screen Recording, microphone on) or Loom. Don't show `.env`, API keys,
email or billing. Speak normally — a small stumble is fine, an AI voice is not.

---

## 0:00–0:40 · The problem, and who it affects (User value — 40%)

**On screen:** landing page, hero ("The model writes. The contract checks.") + the
"Measured, not asserted" card.

> "Every company is putting AI agents in front of real operations: refunds, invoices,
> SQL queries, deployments. The model is usually right — and when it is wrong, the
> answer still looks fine. It is valid JSON. It has the right shape.
>
> I tested this. A hundred long invoices, 16 to 24 line items, totals not printed.
> The raw model released **91 wrong totals out of 100**. A JSON-schema check let all
> 91 through, because a wrong number is still valid JSON.
>
> This is for developers and operations teams who cannot afford that: they need the
> AI to be checked against the business rules before anything is paid, booked or run."

## 0:40–1:30 · Design, and how I used Fireworks Nexus (Technical — 30%)

**On screen:** landing "Built from small primitives" → scroll to the receipt, then the
repo README (or `/docs`).

> "Ravaka Run is a contract-based execution layer. A contract is immutable and
> versioned: a JSON Schema for the answer, rules written in CEL — authorization,
> consistency, protected facts — and a policy: attempts, timeout, cost cap, budget
> mode. The engine is a Go server. It reserves the maximum cost before dispatch,
> records which model actually served the attempt, validates strict JSON, then the
> schema, then the rules. Recoverable failures retry with feedback — the failed rule
> and the model's own answer, never the expected value. Authorization and budget
> failures are terminal: one attempt, never retried.
>
> I built it with **Pi connected to Fireworks Nexus on Nexus Auto**, which routed my
> development turns to `deepseek-v4p1-flash-1214-ultrafast`. At runtime the server
> calls the Fireworks inference API with that model pinned, under the strict budget
> policy. There are SDKs for TypeScript, Python and Go, a CLI, and an MCP server —
> all published: `npm install @ravakalabs/run`, `pip install ravaka-run`,
> `npx @ravakalabs/cli serve`."

## 1:30–3:00 · Working demo — real input, real result (Presentation — 25%)

### a) Refund desk — the money decision (1:30–2:20)

**On screen:** `/refund`. Click **ORD-1024** → **Run both**.

> "This is a support desk with its own SQLite database: orders and a ledger. A
> customer writes in asking for a full refund of Rp 500.000. **Run both** calls the
> same live model twice.
>
> Without Ravaka Run — left card — it would pay the full Rp 500.000. But the customer
> already had Rp 200.000 refunded; only Rp 300.000 is still refundable.
>
> With Ravaka Run — right card — the decision is checked against the order and the
> ledger, and it is **verified at Rp 300.000**: capped at what is still owed. No
> money moves; a verified refund books a dry-run authorization row."

Then click **ORD-1025** → **Run both**.

> "Same model, same kind of message — but this order is 60 days old and the refund
> window is closed. Left: it would pay Rp 240.000. Right: **blocked**, pre-flight,
> **zero attempts, zero cost** — the rule only reads trusted facts, so the model was
> never even called. A retry cannot grant permission."

### b) Benchmarks — 91 → 0, and one refused invoice (2:20–3:00)

**On screen:** `/benchmarks` → "Long invoices" section, then the "Example — one of the
85 refused" card.

> "Back to the 100 long invoices. Raw model: 91 wrong totals released. Schema-only:
> same 91. With Ravaka Run: **zero wrong totals released**. 85 were refused — and
> the 15 it released were all right. It does not make the model better at sums; it
> refuses to let an unverified answer through.
>
> One of those 85: invoice INV-2026-625. Right total from the record is Rp 37.462.500.
> The model answered 33.4 million, then 35.6, then 35.3 — three attempts, all wrong,
> so it was **refused and nothing was booked**. The raw path would have booked the
> first wrong number: 4 million rupiah too high. Three attempts cost $0.0007."

*(Optional, if you have 15 s: `/sql` → pick "Delete all transactions from 2025" →
**Run both**: without Ravaka Run the table goes 240 → 120 rows; with it, blocked.)*

## 3:00–3:35 · Engineering and limits (Technical execution)

**On screen:** `/runs` or a run detail page (attempts, checks, receipt), or README
"Limits".

> "Everything is evidenced per attempt: requested vs served model, tokens, the
> reserved cost, the reconciled cost, every rule's outcome and the decision — all in
> SQLite, served by the API, in the UI, and in the SDK receipts.
>
> I am explicit about limits. A contract passing is not universal truth: it checks
> defined rules against trusted facts that your system supplies. The benchmark set is
> synthetic, and recovery is directional — it fixed 4 of 7 hard errors, p = 0.125 at
> n = 100. I do not claim that as proven."

## 3:35–4:00 · Favorite feature + close (the literal sentence)

**On screen:** the receipt on the landing page (or `/runs/<id>` attempt header), with
`served deepseek-v4p1-flash-1214-ultrafast` and the cost lines visible.

> "**My favorite feature about Fireworks Nexus is** that every response tells you
> which model actually served it. I pin the request, but the router can still change
> the model underneath — so every attempt in Ravaka Run records the served model
> right next to the requested one, with tokens, reserved versus reconciled cost, the
> rule outcomes and the decision. You can see it right here in the receipt: requested
> deepseek-v4p1-flash-1214-ultrafast, served deepseek-v4p1-flash-1214-ultrafast,
> cost $0.0001 reported.
>
> That is the whole idea: the model can be wrong. It just cannot be wrong quietly."

---

## Do not say

- Do not claim universal correctness. The contract checks defined conditions against
  trusted facts; it does not establish truth.
- Do not say recovery is proven — say it fixed 4 of 7 and the interval is wide.
- Do not say the benchmark is real customer data. It is synthetic (100 frozen cases,
  seed 2026).
- Do not present fixture runs as live inference — `mode: fixture` is labelled in the
  API and UI. (The `/refund` demo above is live; the landing hero is a recorded live run.)
- Do not mention competitor names.

## After the video — the rest of the submission

Per builder:

- [ ] **Nexus Account ID** + one paragraph: how you used Nexus for a specific task
      (Pi + Nexus Auto, `deepseek-v4p1-flash-1214-ultrafast`, what it built/decided).
- [ ] **Screenshot 1 — Analytics → Usage**: dates, total tokens, model names for
      build week. Account ID visible. Hide API keys / email / billing.
- [ ] **Screenshot 2 — Savings**: last 7 days of savings and spend. Same redaction.
- [ ] Social profiles: LinkedIn, X, Discord (mark any you don't have).
- [ ] Select **“I'm ready to submit”** — when everyone is ready, one person clicks **Submit**.

Per project:

- [ ] Name: **Ravaka Run**
- [ ] ≤ 180-char description (draft, 153 chars):
      `Ravaka Run: contract-based execution for AI operations. Define success, verify every result, recover when allowed, block permission and budget violations.`
- [ ] Public GitHub repo: `https://github.com/davidwinalda/ravaka-run`
- [ ] Track: **Indie** · model category: **Open + closed** (we call
      `deepseek-v4p1-flash-1214-ultrafast` on Fireworks) — confirm what your team chose.
