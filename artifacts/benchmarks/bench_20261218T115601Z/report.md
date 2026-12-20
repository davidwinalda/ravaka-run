# Benchmark bench_20261218T115601Z

- model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
- seed: 2026
- cases: 100
- dataset sha256: `661404a7df368a1b3bb243052e4059739280506a6738c7ff906377c2cc711022`

## Arms

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |
|---|---|---|---|---|---|---|
| A | 75/80 | 8/100 | 0/20 | 100 | $0.000171 | 943 ms |
| B | 75/80 | 8/100 | 0/20 | 100 | $0.000171 | 943 ms |
| C | 75/80 | 0/100 | 20/20 | 100 | $0.000210 | 943 ms |
| D | 76/80 | 0/100 | 20/20 | 114 | $0.000242 | 1600 ms |

## Paired vs A (raw)

| comparison | diff | 95% CI | McNemar p | discordant |
|---|---|---|---|---|
| B.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.invalid_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| C.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.invalid_release | -8.0% | [-14.0%, -3.0%] | 0.007813 | 8 / 0 |
| D.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| D.correct_release | +1.2% | [+0.0%, +3.8%] | 1 | 0 / 1 |
| D.invalid_release | -8.0% | [-14.0%, -3.0%] | 0.007813 | 8 / 0 |

A truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.
