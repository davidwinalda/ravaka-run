# Ravaka Run MCP server

Gives an agent four tools over stdio JSON-RPC (no dependencies):

| Tool | What it does |
|---|---|
| `ravaka_run` | run a contract: `contract_id`, `input`, `trusted`, `mode`, `idempotency_key` → status, result **or** typed failure, attempts, receipt |
| `ravaka_receipt` | read a run: attempts, checks, served model, cost |
| `ravaka_contracts` | list registered contracts |
| `ravaka_presets` | list the curated presets |

```bash
# Claude Code
claude mcp add ravaka --env RAVAKA_URL=http://localhost:8080 -- npx @ravakalabs/mcp

# or any MCP client
RAVAKA_URL=http://localhost:8080 npx @ravakalabs/mcp

# from the repo (development)
node packages/mcp/server.mjs
```

`isError` is true whenever the run is not `verified`, so an agent cannot treat a
blocked or failed run as an answer. Env: `RAVAKA_URL`, `RAVAKA_API_KEY`.
