# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json* ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY apps/web/ ./
# The benchmark artifact is baked so /benchmarks can render measured numbers.
COPY artifacts/proof/summary.json ./artifacts/proof/summary.json
ENV BENCHMARK_SUMMARY_PATH=/app/artifacts/proof/summary.json
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/artifacts ./artifacts
ENV BENCHMARK_SUMMARY_PATH=/app/artifacts/proof/summary.json
EXPOSE 3000
CMD ["npx", "next", "start", "-p", "3000"]
