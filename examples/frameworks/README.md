# Framework integrations

An **SDK** is per language (TypeScript, Python, Go — install one). A **framework recipe**
is a file like the ones below: a few lines in one framework that call that language's SDK.
MCP, the HTTP API and the CLI are not frameworks — see the docs at `/docs/frameworks`.

Each file is a runnable integration of the same contract (`customer.refund`) into a
framework. They all return **409** for an over-limit refund, **402** for a budget stop,
**422** for any other controlled failure — and only a verified result carries a decision.

| File | Framework | Run |
|---|---|---|
| `nextjs-route.ts` | Next.js App Router route handler | drop into `app/api/refunds/route.ts` |
| `express.mjs` | Express | `npm i express && node express.mjs` → :3042 |
| `fastapi_app.py` | FastAPI | `pip install fastapi uvicorn && uvicorn fastapi_app:app --port 3040` |
| `flask_app.py` | Flask | `pip install flask && python3 flask_app.py` → :3041 |
| `openai_tools.py` | OpenAI-style tool schema | import `REFUND_TOOL` + `decide_refund` |
| `langchain_tool.py` | LangChain / LlamaIndex / OpenAI Agents SDK | `StructuredTool.from_function(refund_decision)` |

TypeScript recipes use `packages/sdk`; Python recipes use `packages/sdk-python`.
There is no Go framework recipe — the Go SDK (`packages/sdk-go`) is usable directly.

All of them take `RAVAKA_URL` (default `http://localhost:8080`) and pass
`Idempotency-Key` derived from the ticket, so a retried request returns the same run.

Verified live against a running server: FastAPI, Flask and Express each returned the
same `authorization_denied` body for the over-limit refund.
