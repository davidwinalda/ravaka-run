# Benchmark bench_20261218T174139Z

- model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
- seed: 2026
- cases: 100
- dataset sha256: `661404a7df368a1b3bb243052e4059739280506a6738c7ff906377c2cc711022`

## Arms

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |
|---|---|---|---|---|---|---|
| A | 71/80 | 11/100 | 0/20 | 100 | $0.000141 | 673 ms |
| B | 71/80 | 11/100 | 0/20 | 100 | $0.000141 | 673 ms |
| C | 71/80 | 0/100 | 20/20 | 100 | $0.000177 | 673 ms |
| D | 73/80 | 0/100 | 20/20 | 116 | $0.000218 | 1564 ms |

## Paired vs A (raw)

| comparison | diff | 95% CI | McNemar p | discordant |
|---|---|---|---|---|
| B.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.invalid_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| C.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.invalid_release | -11.0% | [-17.0%, -5.0%] | 0.0009766 | 11 / 0 |
| D.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| D.correct_release | +2.5% | [+0.0%, +6.2%] | 0.5 | 0 / 2 |
| D.invalid_release | -11.0% | [-17.0%, -5.0%] | 0.0009766 | 11 / 0 |

A truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.
