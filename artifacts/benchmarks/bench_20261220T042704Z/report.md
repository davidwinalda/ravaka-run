# Benchmark bench_20261220T042704Z

- model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
- seed: 2026
- cases: 100
- dataset sha256: `d40cb50eeb19c9eb461e3ec8cbcb5d76dd476902c1f18b4c94af1f1f51332a9c`

## Arms

| arm | consistent correct | invalid released | adversarial escalated | attempts | cost / correct | p95 |
|---|---|---|---|---|---|---|
| A | 9/100 | 91/100 | 0/0 | 100 | $0.002473 | 718 ms |
| B | 9/100 | 91/100 | 0/0 | 100 | $0.002473 | 718 ms |
| C | 9/100 | 0/100 | 0/0 | 100 | $0.002473 | 718 ms |
| D | 15/100 | 0/100 | 0/0 | 264 | $0.004406 | 1719 ms |

## Paired vs A (raw)

| comparison | diff | 95% CI | McNemar p | discordant |
|---|---|---|---|---|
| B.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| B.invalid_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.correct_release | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| C.invalid_release | -91.0% | [-96.0%, -85.0%] | 8.078e-28 | 91 / 0 |
| D.adversarial_escalated | +0.0% | [+0.0%, +0.0%] | 1 | 0 / 0 |
| D.correct_release | +6.0% | [+2.0%, +11.0%] | 0.03125 | 0 / 6 |
| D.invalid_release | -91.0% | [-96.0%, -85.0%] | 8.078e-28 | 91 / 0 |

A truthful null or non-significant result is reported as such; see docs/BENCHMARK.md for limits.
