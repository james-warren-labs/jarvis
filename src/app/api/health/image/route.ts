import { getApiKey } from "@/lib/gemini";
import { callModel, geminiImageModels, generateGeminiImage } from "@/lib/image-gemini";
import { hordeDiagnostics, probeSubmit, readHordeJob } from "@/lib/image";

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
    if (params.get("models") === "1") {
      // Which image-capable models does this Gemini key actually see?
      const key = getApiKey();
      if (!key) return Response.json({ ok: false, error: "GEMINI_API_KEY is not set." });
      const base = (
        process.env.GEMINI_API_BASE_URL?.trim() ||
        "https://generativelanguage.googleapis.com/v1beta/models"
      ).replace(/\/+$/, "");
      const res = await fetch(`${base}?key=${encodeURIComponent(key)}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        models?: { name?: string; supportedGenerationMethods?: string[]; outputModalities?: string[] }[];
      };
      const models = (data.models ?? []).map((m) => ({
        name: m.name,
        methods: m.supportedGenerationMethods ?? [],
        output: m.outputModalities ?? null,
      }));
      const image = models.filter(
        (m) => /image|imagen/i.test(m.name ?? "") || (m.output ?? []).includes("IMAGE"),
      );
      return Response.json({ ok: res.ok, status: res.status, count: models.length, image });
    }

    if (params.get("models2") === "1") {
      // Per-model image attempt: free-tier quotas are per model, so a 429 on
      // one model says nothing about the others.
      const prompt = "a single ripe red apple on a wooden table, soft studio lighting, photorealistic";
      const results = [];
      for (const model of geminiImageModels()) {
        const t0 = Date.now();
        try {
          const r = await callModel(model, prompt, "square", { timeoutMs: 60_000 });
          results.push({ model, ok: true, ms: Date.now() - t0, bytes: r.bytes.length, mimeType: r.mimeType });
        } catch (error) {
          results.push({
            model,
            ok: false,
            ms: Date.now() - t0,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return Response.json({ ok: results.some((r) => r.ok), stage: "models2", results });
    }

    if (params.get("gemini") === "1") {
      // One real Gemini render — the provider `create_image` prefers.
      const t0 = Date.now();
      const result = await generateGeminiImage(
        "a single ripe red apple on a wooden table, soft studio lighting, photorealistic",
        { size: "square", timeoutMs: 80_000 },
      );
      return Response.json({
        ok: true,
        stage: "gemini",
        tookMs: Date.now() - t0,
        bytes: result.bytes.length,
        mimeType: result.mimeType,
        model: result.model,
      });
    }

    if (params.get("run") === "1") {
      const kudos = Number(params.get("kudos"));
      const anonymous = params.get("anon") === "1";
      const id = await probeSubmit(
        "a single ripe red apple on a wooden table, soft studio lighting, photorealistic",
        Number.isFinite(kudos) && kudos > 0 ? { kudos } : {},
        anonymous,
      );
      return Response.json({
        ok: true,
        stage: "submit",
        anonymous,
        id,
        tookMs: Date.now() - started,
      });
    }

    const job = params.get("job");
    if (job) {
      // Same function the chat card polls, so a green probe proves the card works.
      const state = await readHordeJob(job);
      const file = state.file ? { name: state.file.name, bytes: state.file.bytes, mimeType: state.file.mimeType, model: state.file.model } : undefined;
      return Response.json({
        ok: true,
        stage: "job",
        id: job,
        tookMs: Date.now() - started,
        state: { ...state, file },
      });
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
