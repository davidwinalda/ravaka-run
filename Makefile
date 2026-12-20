# Ravaka Run — developer entry points. Run `make help` for the list.
SHELL := /bin/bash
BACKEND := backend
WEB := apps/web
SDK := packages/sdk

.PHONY: help build test lint race sdk-test web-build e2e fixture-up fixture-down \
        benchmark-pilot benchmark benchmark-persist smoke-live publish-check release-tags clean

help:
	@echo "Ravaka Run targets"
	@echo "  make build             go build + web build + sdk build"
	@echo "  make test              go test + sdk test + web typecheck"
	@echo "  make race              go test -race"
	@echo "  make fixture-up        docker compose up (fixture mode, no key needed)"
	@echo "  make fixture-down      docker compose down"
	@echo "  make benchmark-pilot   20-case live ablation pilot"
	@echo "  make benchmark         100-case live ablation (frozen seed)"
	@echo "  make benchmark-persist same, and persist the result for GET /v1/benchmarks"
	@echo "  make smoke-live        live smoke of the five presets (needs FIREWORKS_API_KEY)"
	@echo "  make publish-check     dry-run pack the npm packages + build the Python wheel"
	@echo "  make release-tags VERSION=x.y.z  tag vX.Y.Z + packages/sdk-go/vX.Y.Z"
	@echo "  make clean             remove build output and local databases"

build:
	cd $(BACKEND) && go build ./...
	cd $(SDK) && npm run build
	cd $(WEB) && npm run build

test:
	cd $(BACKEND) && go test ./...
	cd $(SDK) && npm test
	cd packages/sdk-python && python3 -m unittest discover -s tests
	cd packages/sdk-go && go test ./...
	cd $(WEB) && npx tsc --noEmit

race:
	cd $(BACKEND) && go test -race ./...

lint:
	cd $(BACKEND) && go vet ./...

sdk-test:
	cd $(SDK) && npm test
	cd packages/sdk-python && python3 -m unittest discover -s tests
	cd packages/sdk-go && go test ./...

web-build:
	cd $(WEB) && npm run build

fixture-up:
	docker compose up --build -d
	@echo "web http://localhost:3000  api http://localhost:8080/healthz"

fixture-down:
	docker compose down

e2e:
	cd $(BACKEND) && go test ./internal/api/... -run 'TestFivePresetsThroughHTTP|TestIdempotencyKey' -v

benchmark-pilot:
	cd $(BACKEND) && go run ./cmd/proof -n 20 -seed 11 -concurrency 4

benchmark:
	cd $(BACKEND) && go run ./cmd/proof -n 100 -seed 2026 -concurrency 6 -bootstrap 10000

benchmark-persist:
	cd $(BACKEND) && go run ./cmd/proof -n 100 -seed 2026 -concurrency 6 -bootstrap 10000 \
	  -server-db ../data/ravaka.db

smoke-live:
	cd $(BACKEND) && go run ./cmd/livesmoke -concurrency 2

# Release tags for one product version: vX.Y.Z (whole product) + packages/sdk-go/vX.Y.Z (Go).
release-tags:
	@test -n "$(VERSION)" || (echo "usage: make release-tags VERSION=0.1.0" && exit 1)
	git tag -f v$(VERSION)
	git tag -f packages/sdk-go/v$(VERSION)
	@echo "tagged v$(VERSION) and packages/sdk-go/v$(VERSION) — push with: git push origin v$(VERSION) packages/sdk-go/v$(VERSION)"

publish-check:
	cd $(SDK) && npm pack --dry-run
	cd packages/cli && npm pack --dry-run
	cd packages/mcp && npm pack --dry-run
	rm -rf /tmp/ravaka-wheel && mkdir -p /tmp/ravaka-wheel
	cd packages/sdk-python && python3 -m pip wheel . --no-deps -w /tmp/ravaka-wheel
	@echo "ok — see docs/PUBLISH.md for the publish commands"

clean:
	rm -rf $(WEB)/.next $(SDK)/dist artifacts/proof/proof.db* data
