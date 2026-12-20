# Publishing — npm, PyPI, Go module

State as of 2026-12-20: **packages are built and verified locally, not published.**
Names checked on the public registries: `@ravakalabs/run`, `@ravakalabs/cli`, `@ravakalabs/mcp` (npm) and
`ravaka-run` (PyPI) all return 404 — free at the time of checking.

## What is ready

| Package | Registry | Name | Version | Verified |
|---|---|---|---|---|
| TypeScript SDK | npm | `@ravakalabs/run` | 0.1.0 | `npm pack` → install → `import { createClient, … }` ✓ |
| CLI | npm | `@ravakalabs/cli` (bin `ravaka`) | 0.1.0 | packed → installed → `ravaka --version`, `ravaka contracts` ✓ |
| MCP server | npm | `@ravakalabs/mcp` (bin `ravaka-mcp`) | 0.1.0 | packed → installed → `initialize` + `tools/list` ✓ (depends on `@ravakalabs/run`) |
| Python SDK | PyPI | `ravaka-run` (import `ravaka_run`) | 0.1.0 | wheel built → fresh venv install → `import ravaka_run` ✓ |
| Go SDK | Go module proxy | `github.com/davidwinalda/ravaka-run/packages/sdk-go` | v0.1.0 | needs the GitHub repo + tag first |

All have `license: MIT` (added `LICENSE` at the repo root — **confirm or change before
publishing**), repository/homepage/bugs URLs pointing at `github.com/davidwinalda/ravaka-run`, and
`files` / `readme` so the tarballs contain only what is needed.

Quick check (no network, no auth): `make publish-check`

## What is still needed

1. **npm auth** — `~/.npmrc` has a token but `npm whoami` returns 401 (expired). Log in again:
   ```bash
   npm login                      # or: npm config set //registry.npmjs.org/:_authToken=...
   npm whoami                     # must print your username
   ```
   The org `ravakalabs` is owned by `davidwinalda`; `--access public` keeps the scoped packages public.
2. **PyPI auth** — `twine` is not installed and no token is set:
   ```bash
   python3 -m pip install --user build twine
   ```
   then create a PyPI API token (`pypi.org/manage/account/token/`, scope: `ravaka-run`).
3. **GitHub repo** — the folder is not a git repository yet and `github.com/davidwinalda/ravaka-run`
   returns 404. Needed for the `repository` URLs and for the Go module:
   ```bash
   git init && git add -A && git commit -m "Ravaka Run v0.1.0"
   gh repo create ravaka/ravaka-run --public --source=. --push   # or create it in the UI
   ```
4. **License** — MIT was added as the default; confirm that is what you want.
5. After publishing, flip the install lines in `README.md`, `QUICKSTART.md`,
   `apps/web/components/docs/InstallTabs.tsx`, `apps/web/lib/docs.ts` (SDKS table) and
   `apps/web/app/llms.txt/route.ts` from "not published yet — from this repo" to
   `npm install @ravakalabs/run` / `pip install ravaka-run`.

## Versioning — one product version, two kinds of tag

All packages carry the same product version (`0.1.0`): `packages/sdk/package.json`,
`packages/cli/package.json`, `packages/mcp/package.json`, `packages/sdk-python/pyproject.toml`
(+ `__version__`), and the Go module tag.

- **npm / PyPI** read the version from the package manifest — a git tag publishes nothing there.
- **Go** has no registry: the module proxy reads a **path-prefixed** tag, because the Go module
  lives in a subdirectory of the monorepo (`packages/sdk-go`). Go only accepts a bare `v0.1.0`
  tag for a module at the repository root, so `packages/sdk-go/v0.1.0` is the Go SDK's `v0.1.0`.
  A plain `v0.1.0` tag does not publish anything to Go — it is the whole-product release tag
  (GitHub Release / changelog), useful to mark "all SDKs 0.1.0 shipped together".

So a release of `X.Y.Z` creates two tags that mean the same version:

```bash
# release the whole product (GitHub Release, changelog, "all SDKs at X.Y.Z")
git tag vX.Y.Z

# publish the Go SDK at X.Y.Z (module path …/packages/sdk-go)
git tag packages/sdk-go/vX.Y.Z
```

If the Go SDK ever moved to the repo root (or its own repo), a bare `vX.Y.Z` tag would be the
Go version — but then the monorepo layout is lost. Keeping the per-module tag is the standard
Go multi-module convention (e.g. `google.golang.org/genproto/googleapis/api` style).

`make release-tags VERSION=0.1.0` creates both tags for the current commit.

## Commands

```bash
# npm (from the package dir; prepublishOnly builds + tests the SDK)
cd packages/sdk && npm publish --access public
cd packages/cli && npm publish --access public
cd packages/mcp && npm publish --access public     # after @ravakalabs/run is live

# PyPI
cd packages/sdk-python
python3 -m build
python3 -m twine upload dist/*

# Go module: the proxy fetches from the repo, so a path-prefixed tag is the publish
git tag packages/sdk-go/v0.1.0 && git push origin packages/sdk-go/v0.1.0
# and the whole-product release tag (optional, for the GitHub Release):
git tag v0.1.0 && git push origin v0.1.0
# then: go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0
```

Bump `version` in `packages/sdk/package.json`, `packages/cli/package.json`,
`packages/mcp/package.json`, `packages/sdk-python/pyproject.toml` (and `__version__` in
`ravaka_run/__init__.py`) for later releases.
