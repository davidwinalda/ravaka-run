# Publishing the repo (manual)

**Done 2026-12-20** — repo is public at `github.com/davidwinalda/ravaka-run`, tags `v0.1.0`,
`v0.1.2`, `packages/sdk-go/v0.1.0` pushed, npm + PyPI + Go module published. This file is the
record of how it was done.

For the maintainer. 256 files, ~4.1 MB, no secrets or databases (`*.db`, `.env*`, `data/`,
`node_modules/`, `.next/`, `dist/`, compiled Go binaries are git-ignored).

## 0 · Owner — personal account

The repo is **`github.com/davidwinalda/ravaka-run`**. Module paths and URLs were switched to
that owner: Go module `github.com/davidwinalda/ravaka-run/backend` and
`github.com/davidwinalda/ravaka-run/packages/sdk-go`, the `repository` URLs in the three
`package.json` files, `pyproject.toml`, the docs and `llms.txt`.

## 1 · Commit locally

```bash
cd /path/to/ravaka-run
git init -b main
git add -A
git status --short | wc -l        # expect ~256 files
git status --short | grep -E "\.db|\.env|node_modules" || echo "clean — no db/env/node_modules"
git commit -m "Ravaka Run v0.1.0"
```

Check `git ls-files | wc -l` (256) and `git ls-files -s | awk '$1=="100755"'` (the two
executables: `packages/cli/bin/ravaka.mjs`, `packages/mcp/server.mjs`).

## 2 · Create the repository on GitHub

Web UI (simplest): github.com/new → Owner: **davidwinalda** → Repository name:
`ravaka-run` → **Public** → do **not** add a README / .gitignore / license (they already
exist here) → Create repository.

Or with the `gh` CLI (already logged in as `davidwinalda`):

```bash
gh repo create davidwinalda/ravaka-run --public --source=. --remote=origin --push
```

## 3 · Push

```bash
git remote add origin https://github.com/davidwinalda/ravaka-run.git   # skip if gh --push did it
git push -u origin main
```

## 4 · Check it on GitHub

- the repository is **Public** and the README renders (screenshot / badges are text only)
- the file list has no `*.db`, no `.env`, no `node_modules/`
- the licence shows **MIT**
- About: description "The reliability layer for AI-native software — run intelligence, verify
  outcomes." + topics `ai`, `llm`, `agents`, `verification`, `contracts`, `fireworks`
- `https://github.com/davidwinalda/ravaka-run/blob/main/docs/PUBLISH.md` is reachable

## 5 · Tags — product release + Go SDK

All packages are version `0.1.0`; npm/PyPI publish from their manifests, Go publishes from a
path-prefixed tag (the module lives in `packages/sdk-go`).

```bash
git tag v0.1.0                          # whole-product release (GitHub Release, changelog)
git tag packages/sdk-go/v0.1.0          # publishes the Go SDK to the module proxy
git push origin v0.1.0 packages/sdk-go/v0.1.0
# then, in any Go project:
#   go get github.com/davidwinalda/ravaka-run/packages/sdk-go@v0.1.0
```

`make release-tags VERSION=0.1.0` does the same.

## 6 · Then npm + PyPI

See `docs/PUBLISH.md`:

```bash
cd packages/sdk && npm publish --access public --otp=<6-digit code>
cd packages/cli && npm publish --access public --otp=<6-digit code>
cd packages/mcp && npm publish --access public --otp=<6-digit code>   # after @ravakalabs/run
cd packages/sdk-python && python3 -m build && python3 -m twine upload dist/*
```

npm needs the 2FA code (`--otp=`). The packages are published under the free org scope
`@ravakalabs/*` (the `ravaka` org name is taken on npm). PyPI needs an API token for
`ravaka-run` and `twine`.

After the first npm/PyPI publish, the install lines in `README.md`, `QUICKSTART.md`,
`apps/web/components/docs/InstallTabs.tsx`, `apps/web/lib/docs.ts` and
`apps/web/app/llms.txt/route.ts` now point at the published packages
(`npm install @ravakalabs/run` / `pip install ravaka-run`).
