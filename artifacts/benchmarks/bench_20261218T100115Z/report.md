# Benchmark bench_20261218T100115Z

- model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
- seed: 2026
- cases: 100
- dataset sha256: `661404a7df368a1b3bb243052e4059739280506a6738c7ff906377c2cc711022`

## Arms

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |
|---|---|---|---|---|---|---|
| A | 73/80 | 9/100 | 0/20 | 100 | $0.000168 | 699 ms |
| B | 73/80 | 9/100 | 0/20 | 100 | $0.000168 | 699 ms |
| C | 73/80 | 0/100 | 20/20 | 100 | $0.000209 | 699 ms |
| D | 77/80 | 0/100 | 20/20 | 116 | $0.000239 | 1599 ms |

## Paired vs A (raw)

| comparison | diff | 95% CI | McNemar p | discordant |
|---|---|---|---|---|
| B.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.invalid_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| C.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.invalid_release | -9.0% | [-15.0%, -4.0%] | 0.003906 | 9 / 0 |
| D.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 1.907e-06 | 0 / 20 |
| D.correct_release | +5.0% | [+1.2%, +10.0%] | 0.125 | 0 / 4 |
| D.invalid_release | -9.0% | [-15.0%, -4.0%] | 0.003906 | 9 / 0 |

A truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.
