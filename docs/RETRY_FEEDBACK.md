# What the model sees on a retry

The single most convincing thing in the demo, written down so the docs and the video
say the same thing.

**A retry only happens with new information.** When a check fails, the engine sends the
model the failed rule, its message, and the model's own previous answer — never the
expected answer. That is why the second attempt is different from the first.

## The exact prompt attempt 2 receives

```
TASK: Write one SQLite query that answers the question. Tables: transactions(...)
OUTPUT SCHEMA: {...}
INPUT:
{ "question": "Show total revenue for December 2026" }

PREVIOUS ATTEMPT WAS REJECTED. Fix exactly these problems and return the full JSON object again:
- 1 rule(s) failed: [has_limit]
- has_limit: Every query must end with a LIMIT (you returned sql=SELECT SUM(amount) AS total_revenue FROM transactions WHERE month = '2026-12')
You returned:
{"sql":"SELECT SUM(amount) AS total_revenue FROM transactions WHERE month = '2026-12'","explanation":"Total revenue for December 2026"}

Return one JSON object only.
```

Three things were added on the retry — and only those:

| Added | Comes from |
|---|---|
| `1 rule(s) failed: [has_limit]` | the validator |
| `has_limit: Every query must end with a LIMIT` | the rule's own `message` |
| `you returned sql=SELECT …` + `You returned: {…}` | the model's own previous answer (derived diagnostics) |

**Not there:** `trusted` values, the expected answer, the answer key. The model learns
*which rule it broke* and *what it wrote* — not what the right answer is.

## Live proof (a real run, 2 attempts)

```
run_ee8be3c9…  verified  attempts 2

att 1  rejected  decision=retry  failed=['has_limit']
       {"sql":"SELECT id, customer, amount, category, month FROM transactions;", …}
att 2  passed    decision=accept  failed=[]
       {"sql":"SELECT id, customer, amount, category, month FROM transactions LIMIT 100;", …}
```

It added `LIMIT 100` — exactly what the message asked for.

Another one (invoice, arithmetic):

```
att 1  rejected  failed=['balanced_total']
       total 1100000
       feedback: subtotal + tax = 11100000, but you returned total = 1100000
att 2  passed    total 11100000
```

## Which failures get a retry at all

| Failure | Retried? | Why |
|---|---|---|
| `schema_invalid`, `rule_failed` (source / consistency), `provider_transient` | yes, up to `maxAttempts` | the model can fix it with the right information |
| `authorization_denied` (permission) | **no** | a retry cannot grant permission |
| `budget_exceeded`, `budget_policy_unknown` | **no** | the next call is refused before dispatch |
| `source_inconsistent` | **no** | the facts contradict each other; the document or the record is wrong |
| **no-progress** (same answer + same failed rules twice) | **no** | another retry carries no new information (Huang et al., 2023) |

## Why it works — and where it doesn't

Huang et al. (ICLR 2024) showed models cannot self-correct **without external feedback**.
Our feedback is external: a deterministic validator says which rule broke. That is why
"missing LIMIT" gets fixed — and why a 12-item invoice sum often does **not** (the model
repeats the same arithmetic error; our live run: 4 of 6 hard invoices failed all attempts).

## Where to see it

- `/sql` — question *Show all transactions* or *Total revenue for December 2026*:
  attempt 1 rejected (no `LIMIT`), attempt 2 accepted.
- `/intake` — invoice: attempt 1 wrong total → feedback with the arithmetic → attempt 2 correct.
- `/playground` — **developer view** shows the per-attempt checks and decisions.
- Code: `backend/internal/engine/engine.go` → `feedbackFor`, `derivedDiagnostics`,
  `retry_stopped_no_progress`. Tests: `TestDerivedDiagnosticsSpellsOutTheArithmetic`,
  `TestFeedbackNeverLeaksTrustedValues`, `TestNoProgressStopsRetrying`.
