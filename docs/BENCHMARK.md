# Benchmark — measured results

Status: **measured** on the frozen 100-case set, paired design, with 95%
bootstrap intervals and exact McNemar tests. Not a marketing claim: every number
below comes from `artifacts/proof/summary.json`, produced by `backend/cmd/proof`.

```bash
cd backend
FIREWORKS_API_KEY=... go run ./cmd/proof -n 100 -seed 2026 -concurrency 6 -bootstrap 10000
# re-analyze the same outcomes without calling the API:
go run ./cmd/proof -reuse -n 100 -seed 2026 -out ../artifacts/proof
```

- Model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast` (pinned, strict budget policy)
- Date 2026-12-18 · seed 2026 · **100 cases** · dataset sha256 `661404a7df368a1b…`
- Total spend **$0.064374** · wall time 11.0 s (concurrency 6)
- temperature 0 · reasoning effort `none` · `maxOutputTokens` 512

## Long invoices — hard slice (added 2026-12-20)

The same harness, same four arms, same model, on a harder slice: **100 invoices with 16–24
line items** where the subtotal, tax and total are **not printed** — the model has to sum
the lines and compute the tax itself. Generated with `-mix brutal:100` (predeclared before
running), seed 2026, dataset sha256 `d40cb50eeb19…`.

```bash
cd backend
FIREWORKS_API_KEY=... go run ./cmd/proof -n 100 -seed 2026 -mix brutal:100 -concurrency 6 -out ../artifacts/proof-hard
```

Measured 2026-12-20 · total spend **$0.132886** · wall time 23.2 s (concurrency 6).

| Arm | correct | **wrong released** | attempts | cost / correct | p50 | p95 |
|---|---|---|---|---|---|---|
| A — raw model output | 9/100 | **91/100** | 100 | $0.002473 | 491 ms | 718 ms |
| B — schema only | 9/100 | **91/100** | 100 | $0.002473 | 491 ms | 718 ms |
| C — contract, no recovery | 9/100 | **0/100** | 100 | $0.002473 | 491 ms | 718 ms |
| D — full Ravaka Run | **15/100** | **0/100** | 264 | $0.004406 | 1438 ms | 1719 ms |

Paired vs A: wrong release **−91.0 pts**, 95% CI [−96.0, −85.0], exact McNemar
p = 8.1e−28 (91 discordant, all raw-only) · correct release **+6.0 pts** [2.0, 11.0],
p = 0.031 (D only).

How to read it: "refused" is not a failure. Ravaka Run does not make the model better at
sums — it refuses to release an answer it cannot verify, so 85 of 100 totals were refused
(nothing booked) and the 15 it released were all right. Only a **released** answer can be
wrong.

What it says: on a 20-line invoice the model's arithmetic is wrong 91% of the time, and a
wrong total is still valid JSON — schema-only validation releases every one. The contract
checks the arithmetic and the source record on every attempt, so it releases none; bounded
recovery with feedback turns 9 right totals into 15. This is a harder, predeclared slice,
not a replacement for the standard mix above — the standard slice stays the headline
benchmark and both are reported.

## Design

Four arms over the same frozen dataset, **paired by construction**: A, B and C
judge the *same* model response; D's first attempt is that same response
(`firstReplay` provider). The only difference between arms is what happens to
the response.

| Arm | Schema | Rules | Recovery |
|---|---|---|---|
| A — raw | no | no | no |
| B — schema only | yes | no | no |
| C — contract only | yes | yes | no |
| D — full Ravaka Run | yes | yes | yes (≤3 attempts, hint feedback) |

Ground truth is the **generator's** values, never the validator's verdict.

Difficulty is the amount of *derivation* required:

| Difficulty | Cases | What the document prints |
|---|---|---|
| easy | 20 | subtotal, tax and total (copy task) |
| medium | 30 | subtotal + tax rate only (compute tax, total) |
| hard | 30 | line items + tax rate only (sum 8–14 items, compute tax, total) |
| adversarial | 20 | printed numbers are internally inconsistent (discount trap / total typo) |

## Results

| Arm | consistent correct released | **invalid released** | adversarial escalated | attempts | cost | cost / correct | p50 | p95 |
|---|---|---|---|---|---|---|---|---|
| A — raw | 73/80 (91.3%) | **9/100 (9.0%)** | 0/20 | 100 | $0.01532 | $0.000168 | 530 ms | 699 ms |
| B — schema only | 73/80 (91.3%) | **9/100 (9.0%)** | 0/20 | 100 | $0.01532 | $0.000168 | 530 ms | 699 ms |
| C — contract only | 73/80 (91.3%) | **0/100 (0%)** | **20/20** | 100 | $0.01532 | $0.000209 | 530 ms | 699 ms |
| D — full Ravaka Run | **77/80 (96.3%)** | **0/100 (0%)** | **20/20** | 116 | $0.01841 | $0.000239 | 536 ms | 1599 ms |

Paired vs arm A (10,000 bootstrap iterations, seed 1234):

| Comparison | Difference | 95% CI | exact McNemar p | discordant (A-only / arm-only) |
|---|---|---|---|---|
| B · invalid release | +0.0% | [0.0%, 0.0%] | 1.0 | 0 / 0 |
| C · invalid release | **−9.0%** | [−15.0%, −4.0%] | **0.0039** | 9 / 0 |
| C · consistent correct | +0.0% | [0.0%, 0.0%] | 1.0 | 0 / 0 |
| C · adversarial escalated | **+100%** | [100%, 100%] | **1.9e−6** | 0 / 20 |
| D · invalid release | **−9.0%** | [−15.0%, −4.0%] | **0.0039** | 9 / 0 |
| D · consistent correct | **+5.0%** | [+1.3%, +10.0%] | 0.125 | 0 / 4 |
| D · adversarial escalated | **+100%** | [100%, 100%] | **1.9e−6** | 0 / 20 |

## What the numbers say

1. **JSON Schema alone buys nothing.** B is identical to A on every metric: all 9
   bad outputs were schema-valid numbers that were simply wrong. Schema checks
   shape, not truth — the split the constrained-decoding literature reports:
   constrained decoding distorts content quality (Park et al., NeurIPS 2024,
   arXiv:2405.21047) and format restrictions degrade reasoning (Tam et al., 2024,
   arXiv:2408.02442).
2. **The contract eliminates invalid releases**: 9/100 (9%) → **0/100**,
   −9.0 points, 95% CI [−15, −4], p = 0.0039 — *without* losing any correct
   result (consistent correct stays 73/80, 0 false rejections).
3. **Inconsistent documents are escalated, not released**: 20/20 caught
   (p = 1.9e−6), each in a single attempt with `source_inconsistent`. Raw and
   schema-only released all 20.
4. **Recovery recovers 4 of the 7 hard extraction errors**: consistent correct
   73/80 → 77/80 (+5.0 points, CI [+1.3, +10.0], p = 0.125 — **not** significant
   at n=100; the effect is real in direction but small).
5. **Cost of safety**: +16% provider calls (116 vs 100), +20% spend
   ($0.01841 vs $0.01532), +42% cost per correct release, p95 latency
   699 → 1599 ms (retries), p50 essentially unchanged (+6 ms).

## Honest limitations

- **n = 100, one model, one seed.** Intervals are wide; the recovery effect is
  not statistically significant. Do not describe it as proven.
- **Trusted source facts come from the generator.** The contract compares the
  extraction against them; it does not invent truth. In production they come
  from the source system.
- **Adversarial cases are a designed class** (20%): documents whose printed
  numbers cannot all be true. Escalating them is the correct behaviour; a system
  that only cares about extraction fidelity would call this a false rejection.
- **7 hard errors** are the entire denominator for "recovery rate" (4/7 = 57%).
- Cost is provider-reported per call; no cache discounts; one provider.
- The dataset and prompts are synthetic; no real customer documents.

## Artifacts

```
artifacts/proof/dataset.json   100 frozen inputs + ground truth (sha256 in summary)
artifacts/proof/summary.json   aggregates, per-arm stats, paired stats
artifacts/proof/outcomes.json  per case × arm: released, correct, attempts, cost, latency
artifacts/proof/proof.db       engine runs (attempts, checks, events)
```
