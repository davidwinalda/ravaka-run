# Related work — what the papers changed in Ravaka Run

Researched with Firecrawl (search + scrape, 2026-12-18), then **validated** against the
arXiv API and OpenAlex (venue, year, citations, authors) before anything was changed.

| Paper | Venue | Cites | Authors | Verdict |
|---|---|---|---|---|
| Large Language Models Cannot Self-Correct Reasoning Yet | ICLR 2024 | 1 878 | Huang, Chen, Mishra, Zheng, Yu, Song, Zhou (Google DeepMind) | ✅ keep |
| Let's Verify Step by Step | ICLR 2024 | 2 885 | Lightman, Kosaraju, Burda, Edwards, Baker, Lee, Leike, Schulman, Sutskever, Cobbe (OpenAI) | ✅ keep |
| FrugalGPT | TMLR 2024 | 1 773 | Chen, Zaharia, Zou (Stanford) | ✅ keep |
| Grammar-Aligned Decoding | NeurIPS 2024 | 162 | Park, Wang, Berg-Kirkpatrick, Polikarpova, D'Antoni (UCSD / UW) | ✅ added |
| Let Me Speak Freely? | arXiv 2024 | 182 | Tam, Wu, Tsai, Lin, Lee, Chen (AWS AI Labs, NTU) | ✅ added |
| JSONSchemaBench | arXiv 2025 | 250 | Geng, Cooper, Moskal, Jenkins, Berman, Ranchin… (Microsoft Research) | ⚠️ preprint, high citation — kept with that caveat |
| Constrained Decoding Eliminates Structural Failures in Small LLMs | arXiv 2026 | **2** | **1 author, 6 pages, no venue** | ❌ dropped |

Four of the original five were solid; one was a single-author 6-page preprint with two
citations, and it was replaced by the two papers above.

## 1 · LLMs cannot self-correct without external feedback

**Huang et al., "Large Language Models Cannot Self-Correct Reasoning Yet"** (arXiv:2310.01798)
— *intrinsic* self-correction (the model re-reading its own answer, no new information)
does not improve reasoning and can make it worse; only **external** feedback helps.

**What it means for us.** A retry is only worth paying for when the engine hands the
model information it did not have: which rule failed and why. That is exactly what our
feedback is — and it explains why our retries recovered 4/7 in one run and 1/8 in
another: the failures that *can* be fixed by the rule message get fixed, the ones that
need new information (a 12-item sum) do not.

**Changed in code.**

- Feedback now includes the model's own previous answer next to the failed rules
  (`You returned: {...}`), and never includes `trusted` values — the expected answer
  stays server-side.
- **No-progress stop**: if two attempts in a row produce the same answer with the same
  failed rules, the engine stops instead of paying for a third identical try
  (`retry_stopped_no_progress` event; policy flag `stopOnNoProgress`, default `true`).

**Built.** Feedback now carries **derived diagnostics** computed from the model's own
answer, never from `trusted`: for a rule like `output.total == output.subtotal + output.tax`
it says `subtotal + tax = 11100000, but you returned total = 1100000`; for any other rule it
echoes the values of the fields the expression reads (`you returned total=1100000`).
Tests: `TestDerivedDiagnosticsSpellsOutTheArithmetic`, `TestFeedbackNeverLeaksTrustedValues`.

## 2 · Cascades: cheap first, escalate on failure

**FrugalGPT** (arXiv:2305.05176) — an LLM cascade matches the best single model at a
fraction of the cost by trying the cheapest model first and escalating only when needed.

**Changed in code.** `policy.models: [cheap, strong]` — attempt 1 uses `models[0]`,
attempt 2 `models[1]`, the last entry repeats; bounded by `maxAttempts`
(`TestModelCascadeEscalatesOnFailure`).

**Built.** `cmd/insights` + `GET /v1/insights/routing` read the ledger and suggest a cascade
per contract — capable models (pass@1 ≥ 50 %) ordered by **cost per success**, the rest as
escalation. Live example after 6 runs of one contract:

```
invoice.cascade  minimax-m4        pass@1 100%  cost/success $0.000439
invoice.cascade  deepseek-…-ultrafast  pass@1  67%  cost/success $0.000325
→ suggested: deepseek-…-ultrafast  →  minimax-m4
```

## 3 · Constrained decoding solves structure, not meaning

Two stronger papers replace the single-author preprint that first pointed at this
(arXiv:2609.23742 — 1 author, 6 pages, 2 citations, no venue: not a source to lean on).

**Park, Wang, Berg-Kirkpatrick, Polikarpova, D'Antoni, "Grammar-Aligned Decoding"**
(NeurIPS 2024, arXiv:2405.21047, 162 citations) — constrained decoding **distorts the
model's distribution**: outputs are grammatical but appear at likelihoods the model would
never choose, and are low quality. Their fix is grammar-aligned sampling.

**Tam, Wu, Tsai, Lin, Lee, Chen, "Let Me Speak Freely?"** (AWS AI Labs, 2024,
arXiv:2408.02442, 182 citations) — format restrictions cause a **significant decline in
reasoning**, and stricter formats degrade more.

**This is our benchmark result, independently.** Our arm B ("schema only") released
**7–11 wrong results out of 100** across runs — identical to raw — because every one was
schema-valid. The contract rules (arms C/D) released **0**. Schema enforcement and
semantic verification are two different jobs, and only the second one is ours.

**Changed in code — and then changed back after measuring.** The output schema was moved
out of the prompt into `response_format: json_schema` (≈184 fewer input tokens per call).
An A/B on our own 60-case set, same seed, same model, unpaired:

| | avg input tokens | D correct | D false rejections | attempts | spend |
|---|---|---|---|---|---|
| schema as `response_format` | 317 | 43 | 2 | 71 | $0.01137 |
| **schema in the prompt** | 501 | **45** | **0** | **68** | **$0.00936** |

The token saving was real; the quality cost was realer. **Default is now schema-in-prompt**
(`RAVAKA_SCHEMA_IN_PROMPT`, default `true`), with `policy.schemaInPrompt: false` as a
per-contract opt-in for tasks where only the shape matters.

## 4 · Process supervision beats outcome supervision

**Lightman et al., "Let's Verify Step by Step"** (arXiv:2305.20050) — feedback per step
(process supervision) outperforms feedback on the final outcome.

**What we already do.** Evidence is per rule, not per run: `checks[]` records each
rule's outcome and message, and the retry feedback is the list of failed rules rather
than "that was wrong".

**Next.** Report per-rule failure rates from the ledger — which rule catches what, and
which rule never fires (a rule that never fires is either always satisfied or dead
weight).

## What the papers say we should *not* do

- Don't retry without new information (Huang et al.) → no-progress stop, terminal
  failures never retry.
- Don't count schema enforcement as semantic validation (JSONSchemaBench, 2609.23742)
  → our benchmark reports them as separate arms.
- Don't pay for a stronger model before the cheap one has been tried (FrugalGPT) →
  `policy.models` cascade.
