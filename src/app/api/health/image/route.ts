import { generateImage, hordeDiagnostics } from "@/lib/image";

export const dynamic = "force-dynamic";
export const maxDuration = 150;

/**
 * Self-test for image generation. Public on purpose (it sits under /api/health,
 * which the passcode proxy allows) and it never returns the API key — only its
 * length and the Stable Horde's own replies, so a deployment can be debugged
 * from a browser.
 *
 * `?run=1` additionally performs one real generation through the exact same
 * code path the `create_image` tool uses, which isolates "the Horde client is
 * broken" from "the chat plumbing is broken".
 */
export async function GET(request: Request) {
  const started = Date.now();
  const run = new URL(request.url).searchParams.get("run") === "1";

  if (run) {
    try {
      const result = await generateImage(
        "a single ripe red apple on a wooden table, soft studio lighting, photorealistic",
        { size: "square", timeoutMs: 120_000 },
      );
      return Response.json({
        ok: true,
        ran: true,
        tookMs: Date.now() - started,
        bytes: result.bytes.length,
        mimeType: result.mimeType,
        model: result.model,
        anonymous: result.anonymous,
        waitedMs: result.waitedMs,
      });
    } catch (error) {
      return Response.json({
        ok: false,
        ran: true,
        tookMs: Date.now() - started,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      });
    }
  }

  const diagnostics = await hordeDiagnostics();
  return Response.json({ ok: true, tookMs: Date.now() - started, ...diagnostics });
}
