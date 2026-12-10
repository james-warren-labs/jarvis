import { hordeDiagnostics, probeCheck, probeCollect, probeSubmit } from "@/lib/image";

export const dynamic = "force-dynamic";
export const maxDuration = 150;

/**
 * Self-test for image generation. Public on purpose (it sits under /api/health,
 * which the passcode proxy allows) and it never returns the API key — only its
 * length and the Stable Horde's own replies, so a deployment can be debugged
 * from a browser.
 *
 * Every stage is a separate short request so nothing here can hang:
 *   (no params)   network + key + `dry_run` submit probe
 *   ?run=1        actually queue a job, returns its id
 *   ?job=<id>     check/collect that job (queue position, then the real image)
 */
export async function GET(request: Request) {
  const started = Date.now();
  const params = new URL(request.url).searchParams;
  const started0 = Date.now();

  try {
    if (params.get("run") === "1") {
      const kudos = Number(params.get("kudos"));
      const id = await probeSubmit(
        "a single ripe red apple on a wooden table, soft studio lighting, photorealistic",
        Number.isFinite(kudos) && kudos > 0 ? { kudos } : {},
      );
      return Response.json({ ok: true, stage: "submit", id, tookMs: Date.now() - started });
    }

    const job = params.get("job");
    if (job) {
      const check = await probeCheck(job);
      const collect = params.get("collect") === "1" ? await probeCollect(job) : undefined;
      return Response.json({ ok: true, stage: "job", id: job, tookMs: Date.now() - started, check, collect });
    }
  } catch (error) {
    return Response.json({
      ok: false,
      tookMs: Date.now() - started0,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  }

  const diagnostics = await hordeDiagnostics();
  return Response.json({ ok: true, tookMs: Date.now() - started, ...diagnostics });
}
