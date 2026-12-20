import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // /api/* is proxied by app/api/[...path]/route.ts using BACKEND_URL at runtime.
};

export default nextConfig;
