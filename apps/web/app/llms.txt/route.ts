// The machine-readable API description is served by the Go server at /llms.txt
// (embedded in the binary). This route mirrors it for the web app, so both
// http://localhost:8080/llms.txt and http://localhost:3000/llms.txt work.
export const dynamic = "force-dynamic";

const BACKEND = process.env.BACKEND_URL ?? "http://localhost:8080";

const FALLBACK = `# Ravaka Run

> Contract-based execution for AI operations. Only a run with status "verified"
> carries a result.

The full API description is served by the Ravaka Run server:

    curl -s ${BACKEND}/llms.txt

Start one with:  npx @ravakalabs/cli serve   (fixture mode, $0)
`;

export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/llms.txt`, { cache: "no-store" });
    if (res.ok) {
      return new Response(await res.text(), {
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
  } catch {
    /* backend down — serve the short fallback */
  }
  return new Response(FALLBACK, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
