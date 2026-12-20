import type { NextRequest } from "next/server";

// Runtime-configurable proxy to the Go backend. Keeping this in a route
// handler (rather than a next.config rewrite) means BACKEND_URL is read per
// request, so the same build works locally and in Docker.
const BACKEND = process.env.BACKEND_URL ?? "http://localhost:8080";

const HOP = new Set(["host", "connection", "content-length", "accept-encoding"]);

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = new URL(req.url);
  const target = `${BACKEND}/${path.join("/")}${url.search}`;

  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP.has(key.toLowerCase())) headers.set(key, value);
  });

  const hasBody = !["GET", "HEAD"].includes(req.method);
  const body = hasBody ? await req.arrayBuffer() : undefined;

  let res: Response;
  try {
    res = await fetch(target, { method: req.method, headers, body, cache: "no-store" });
  } catch (e) {
    return Response.json(
      { error: { code: "BACKEND_UNAVAILABLE", message: `cannot reach backend at ${BACKEND}` } },
      { status: 502 },
    );
  }

  const out = new Headers();
  const ct = res.headers.get("content-type");
  if (ct) out.set("content-type", ct);
  const replayed = res.headers.get("x-idem-replayed");
  if (replayed) out.set("x-idem-replayed", replayed);
  return new Response(res.body, { status: res.status, headers: out });
}

export { proxy as GET, proxy as POST };
