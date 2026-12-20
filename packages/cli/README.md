# @ravakalabs/cli

The `ravaka` command for **Ravaka Run**.

```bash
npx @ravakalabs/cli init       # ravaka.config.json + a contract + an example
npx @ravakalabs/cli serve      # start the local server (fixture mode, $0)
npx @ravakalabs/cli demo       # run the presets in fixture mode and print the outcomes
npx @ravakalabs/cli contracts  # list the contracts on the server
npx @ravakalabs/cli run invoice.extract '{"text":"..."}' --trusted '{"source":{...}}'
```

No dependencies. Env: `RAVAKA_URL` (default `http://localhost:8080`).

MIT © Ravaka
