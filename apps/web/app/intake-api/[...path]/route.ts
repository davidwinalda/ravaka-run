import type { NextRequest } from "next/server";

// Runtime proxy to the invoice-intake app server (examples/invoice-intake).
// The intake app owns the database and calls Ravaka Run; this page only talks to it.
const INTAKE = process.env.INTAKE_URL ?? "http://localhost:3030";

const HOP = new Set(["host", "connection", "content-length", "accept-encoding"]);

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = new URL(req.url);
  const target = `${INTAKE}/${path.join("/")}${url.search}`;

  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!HOP.has(k.toLowerCase())) headers.set(k, v);
  });
  const hasBody = !["GET", "HEAD"].includes(req.method);
  const body = hasBody ? await req.arrayBuffer() : undefined;

  let res: Response;
  try {
    res = await fetch(target, { method: req.method, headers, body, cache: "no-store" });
  } catch {
    return Response.json(
      { error: { code: "INTAKE_UNAVAILABLE", message: `cannot reach the invoice-intake app at ${INTAKE}` } },
      { status: 502 },
    );
  }
  const out = new Headers();
  const ct = res.headers.get("content-type");
  if (ct) out.set("content-type", ct);
  return new Response(res.body, { status: res.status, headers: out });
}

export { proxy as GET, proxy as POST };
