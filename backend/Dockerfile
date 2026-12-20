# syntax=docker/dockerfile:1
FROM golang:1.27-alpine AS build
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
# modernc.org/sqlite is pure Go, so a static binary needs no C toolchain.
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/ravaka ./cmd/server \
 && mkdir -p /out/data

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /out/ravaka /app/ravaka
COPY --from=build --chown=nonroot:nonroot /out/data /data
COPY --chown=nonroot:nonroot config/ /app/config/
COPY --chown=nonroot:nonroot fixtures/ /app/fixtures/
USER nonroot:nonroot
ENV PORT=8080 \
    DATABASE_PATH=/data/ravaka.db \
    FIXTURE_DIR=/app/fixtures \
    MODEL_PRICING_CONFIG=/app/config/models.json
EXPOSE 8080
ENTRYPOINT ["/app/ravaka"]
