import { hordeDiagnostics } from "@/lib/image";

export const dynamic = "force-dynamic";

/**
 * Self-test for image generation. Public on purpose (it sits under /api/health,
 * which the passcode proxy allows) and it never returns the API key — only its
 * length and the Stable Horde's own replies, so a deployment can be debugged
 * from a browser.
 */
export async function GET() {
  const started = Date.now();
  const diagnostics = await hordeDiagnostics();
  return Response.json({ ok: true, tookMs: Date.now() - started, ...diagnostics });
}
