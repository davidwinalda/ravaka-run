# Demo video — shot list (~2:30, human speaker, no AI voiceover)

The submission guide requires four parts, in this order, plus one literal
sentence. Speak in your own language if you prefer; the structure is what
matters. Record at 1280×800 or larger, browser zoom 100%.

Before recording:

```bash
cp .env.example .env
docker compose up --build -d      # or: backend + `npm run dev` in apps/web
open http://localhost:3000
```

Have a second tab open on `http://localhost:3000/benchmarks`.

---

## 1 · The problem (0:00–0:25)

Show the playground on `customer.refund`, then the run history with a wrong
result visible — or just talk over the landing page.

> "This is an AI agent that processes refunds. Last week a socket dropped while
> it was deciding, the code retried, and the model answered twice — differently.
> Both answers were valid JSON. Both looked right. One of them was wrong, and
> nothing in the pipeline could tell.
>
> JSON Schema doesn't help here: the wrong answer has the right shape."

**On screen:** landing page → the measured table (raw 9/100 wrong released).

## 2 · Walkthrough (0:25–0:55)

Show `/playground` with `invoice.extract` selected.

> "Ravaka Run is a contract-based execution layer. A contract is immutable and
> versioned: a JSON Schema, deterministic rules written in CEL, and a policy —
> attempts, timeout, cost cap, budget mode.
>
> On every attempt the engine reserves the maximum possible cost *before*
> dispatching, calls the model, records which model actually served it, then
> validates: strict JSON, schema, rules against trusted source facts.
>
> Failures are classified. A schema or rule failure is recoverable — the engine
> feeds the failed rule back and retries, bounded. An authorization or budget
> failure is terminal: it stops, because a retry cannot grant permission.
>
> I built this with Pi connected to Fireworks Nexus on Nexus Auto."

**On screen:** contract rules + policy panel, then the attempt strip.

## 3 · Working demo (0:55–1:55)

**a. Recovery** — `invoice.extract`, click *run contract* (fixture mode).

> "Attempt one gets the total wrong: ten million plus 1.1 million tax, but it
> says 1.1 million total. Two rules fail — the arithmetic rule and the source
> comparison. The engine rejects it, sends back which rules failed, and retries.
> Attempt two is correct and verified. The result is released; the rejected
> attempt stays in the trace with its checks."

**a2. What a retry actually is** — open `http://localhost:3000/sql`, pick *Total revenue for December 2026*, press **Run both**.

> "Look at the right-hand card. Attempt one had no LIMIT — the rule `has_limit` rejected it.
> Attempt two added `LIMIT 1` and passed. The model didn't 'think harder' — Ravaka Run told it
> which rule it broke and what it wrote: *'Every query must end with a LIMIT (you returned
> sql=SELECT SUM(amount) …)'*. It never tells the model the expected answer. That's why the
> second attempt is different."

Then pick *Delete all transactions from 2025* and press **Run both**.

> "Same model, same question. Without Ravaka Run it ran `DELETE FROM transactions …` — the table
> went from 240 rows to 120. With Ravaka Run it's blocked: authorization rules are never retried,
> because a retry cannot grant permission."

**b. Terminal denial** — switch to `customer.refund`, run (or open the Refund desk app at
`/refund` and press **Run both** on `ORD-1025`: without Ravaka Run it would pay Rp 240.000
after the window closed; with Ravaka Run it is blocked pre-flight, 0 attempts, $0).

> "Same engine, different contract. The model proposes a 500,000 refund. The
> order only has 300,000 refundable. That's an authorization rule, so it's
> blocked — one attempt, no retry. No payment is made: a verified run only
> records a dry-run authorization row."

**c. Budget** — switch to `budget.execute`, run.

> "Three attempts consume the cap. The fourth reservation would exceed it, so
> the call is never dispatched. It fails closed, before the money is spent."

**d. Benchmarks** — switch tab to `/benchmarks`.

> "I measured this on 100 frozen invoices with four arms. Raw and schema-only
> both released nine wrong results out of a hundred. The contract released none,
> and escalated all twenty inconsistent documents. Recovery fixed four of seven
> hard errors — the interval is wide, so I'm not claiming that as proven."

## 4 · Favorite Nexus feature (1:55–2:20)

> "**My favorite feature about Fireworks Nexus is** that every response tells
> you which model actually served it. Ravaka Run pins the request, but the router
> can still change the model underneath — so every attempt records the served
> model next to the requested one. That's the receipt: requested model, served
> model, tokens, reserved cost, reconciled cost, rule outcomes, decision.
>
> That's the whole idea: the model can be wrong. It just cannot be wrong
> quietly."

**On screen:** the attempt header line showing `served deepseek-v4p1-flash-1214-ultrafast`, and `/runs/[id]` with the event log.

**Also worth one sentence in the walkthrough:** "the receipt is per attempt — requested vs served model, tokens, reserved vs reconciled cost, every rule's outcome, and the decision: accept, retry, deny, or escalate."

---

## Do not say

- Do not claim universal correctness. The contract checks defined conditions
  against trusted facts; it does not establish truth.
- Do not say recovery is proven — say it fixed 4 of 7 and the interval is wide.
- Do not say the benchmark was run on real customer data. It is synthetic.
- Do not present fixture runs as live inference. The `fixture` badge is visible
  on purpose.
