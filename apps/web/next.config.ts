import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // /api/* is proxied by app/api/[...path]/route.ts using BACKEND_URL at runtime.
  // The benchmark summaries are read with fs — make sure they ship with the serverless bundle.
  outputFileTracingIncludes: {
    "/": ["./data/bench/*.json"],
    "/benchmarks": ["./data/bench/*.json"],
  },
};

export default nextConfig;
