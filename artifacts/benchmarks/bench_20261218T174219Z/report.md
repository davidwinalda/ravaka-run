# Benchmark bench_20261218T174219Z

- model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
- seed: 2026
- cases: 60
- dataset sha256: `a2baa93f6796f8bbba69114a12b6bf98ed8dd656881b482b11ad40963b99e6ea`

## Arms

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |
|---|---|---|---|---|---|---|
| A | 45/48 | 3/60 | 0/12 | 60 | $0.000162 | 655 ms |
| B | 45/48 | 3/60 | 0/12 | 60 | $0.000162 | 655 ms |
| C | 45/48 | 0/60 | 12/12 | 60 | $0.000206 | 655 ms |
| D | 43/48 | 0/60 | 12/12 | 71 | $0.000264 | 2197 ms |

## Paired vs A (raw)

| comparison | diff | 95% CI | McNemar p | discordant |
|---|---|---|---|---|
| B.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.invalid_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 0.0004883 | 0 / 12 |
| C.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.invalid_release | -5.0% | [-11.7%, +0.0%] | 0.25 | 3 / 0 |
| D.adversarial_escalated | +100.0% | [+100.0%, +100.0%] | 0.0004883 | 0 / 12 |
| D.correct_release | -4.2% | [-10.4%, +0.0%] | 0.5 | 2 / 0 |
| D.invalid_release | -5.0% | [-11.7%, +0.0%] | 0.25 | 3 / 0 |

A truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.
