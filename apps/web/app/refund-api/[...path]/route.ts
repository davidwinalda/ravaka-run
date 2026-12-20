import type { NextRequest } from "next/server";

// Runtime proxy to the refund-desk app server (examples/refund-desk).
const REFUND_APP = process.env.REFUND_APP_URL ?? "http://localhost:3060";
const HOP = new Set(["host", "connection", "content-length", "accept-encoding"]);

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = new URL(req.url);
  const target = `${REFUND_APP}/${path.join("/")}${url.search}`;
  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!HOP.has(k.toLowerCase())) headers.set(k, v);
  });
  const body = ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer();
  let res: Response;
  try {
    res = await fetch(target, { method: req.method, headers, body, cache: "no-store" });
  } catch {
    return Response.json({ error: { code: "REFUND_APP_UNAVAILABLE", message: `cannot reach ${REFUND_APP}` } }, { status: 502 });
  }
  const out = new Headers();
  const ct = res.headers.get("content-type");
  if (ct) out.set("content-type", ct);
  return new Response(res.body, { status: res.status, headers: out });
}

export { proxy as GET, proxy as POST };
