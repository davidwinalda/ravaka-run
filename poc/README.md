# PoC — Idempotent inference on Fireworks Nexus

Two spikes, both against the real Nexus endpoint (`model: auto`):

```bash
python3 poc/demo.py         # in-process: the guarantee itself (6 scenarios)
python3 poc/proxy_test.py   # over real HTTP: socket cuts, SSE, failover, concurrency
```

Stdlib only (uses `certifi` for TLS if present). Set `FIREWORKS_API_KEY` to run it.

## Spike 1 — `demo.py` (in-process ledger)

| # | Scenario | Result |
|---|---|---|
| S1 | Naive agent: response lost, code retries | **2** upstream calls, **2** refund rows, **2 different answers** |
| S2 | Same chaos, one idempotency key | 1 committed object, retry `replayed=true`, **0** tokens billed |
| S3 | 6 concurrent duplicate keys | **1** upstream call, all 6 identical |
| S4 | Primary model 404s | `att_1` failed, `att_2` served by `deepseek-v4p1-flash-1214-ultrafast` |
| S5 | Re-run a 3-case eval suite | 0 upstream calls, 0 tokens, **$0.000000** |
| S6 | Same key, different body | refused (`IdempotencyConflict`) |

## Spike 2 — `proxy_test.py` (real HTTP proxy, real socket cuts)

`poc/proxy.py` is a working `Idempotency-Key` proxy for
`POST /v1/chat/completions` (replay, in-flight join, failover, byte-exact stream
replay, plus `/_fault` for fault injection).

| # | Scenario | Result |
|---|---|---|
| T1 | Real **RST** after upstream replied | client `ConnectionResetError` → retry `replayed=true`, **0 new upstream calls**, `att_1 ok=True` |
| T2 | Real **RST mid-SSE** (277 of 2001 bytes delivered) | retry replays the **full** stream, 0 new calls, JSON reassembles |
| T3 | Real **ECONNREFUSED** route → failover | `att_1` failed, `att_2` served by Nexus, both recorded |
| T4 | 6 concurrent duplicates over HTTP | **1** upstream call, 1 distinct body, 5 joins |

Whole spike: **5 upstream calls.**

## What the spikes proved that we didn't assume

1. **A lost response costs nothing when the ledger is server-side.** In T1 the proxy
   already holds the answer, so the retry is a replay — not even the first call is
   wasted. (The client-side spike S2 could not know this: there, `att_1` really was
   billed and lost.)
2. **Streaming is survivable.** Buffering the SSE upstream while forwarding means a
   mid-stream RST still commits the full body; the retry reassembles a complete answer.
3. **`reasoning_effort: "none"`** cuts a 40-token JSON answer from 152 → 54 tokens.
   Cost control belongs in the same product.
4. **Real bug found:** sharing one SQLite connection across request threads broke a
   join with `bad parameter or other API misuse`. All ledger reads now take the lock.
   (Production: Postgres, or a per-thread connection.)

## Still open

- **Postgres / multi-process.** SQLite WAL is single-host, fine for a demo box.
- **Reconciliation.** A response lost *upstream* (not just client-side) is still billed
  by Fireworks with no client-side record — reconcile the ledger against Nexus usage.
- **Streaming semantics on partial consumer disconnect** (client stops reading but
  connection stays open) — currently we keep draining and commit.
