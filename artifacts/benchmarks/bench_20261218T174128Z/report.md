# Benchmark bench_20261218T174128Z

- model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
- seed: 2026
- cases: 100
- dataset sha256: `661404a7df368a1b3bb243052e4059739280506a6738c7ff906377c2cc711022`

## Arms

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |
|---|---|---|---|---|---|---|
| A | 74/80 | 7/100 | 0/20 | 100 | $0.000171 | 1125 ms |
| B | 74/80 | 7/100 | 0/20 | 100 | $0.000171 | 1125 ms |
| C | 74/80 | 0/100 | 20/20 | 100 | $0.000215 | 1125 ms |
| D | 77/80 | 0/100 | 20/20 | 110 | $0.000238 | 1274 ms |

## Paired vs A (raw)

| comparison | diff | 95% CI | McNemar p | discordant |
|---|---|---|---|---|
| B.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.invalid_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| C.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.invalid_release | -7.0% | [-12.0%, -2.0%] | 0.01563 | 7 / 0 |
| D.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| D.correct_release | +3.8% | [+0.0%, +8.8%] | 0.25 | 0 / 3 |
| D.invalid_release | -7.0% | [-12.0%, -2.0%] | 0.01563 | 7 / 0 |

A truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.
