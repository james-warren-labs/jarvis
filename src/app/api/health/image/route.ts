import { generateImage, imageBaseUrl, imageConfigured, imageProviderName, listImageModels, resolveImageModel } from "@/lib/image";

export const dynamic = "force-dynamic";
export const maxDuration = 150;

/**
 * Self-test for image generation. Public on purpose (it sits under /api/health,
 * which the passcode proxy allows) and it never returns the API key — only what
 * the provider replies, so a deployment can be debugged from a browser.
 *
 *   (no params)  configuration + which model would be used
 *   ?models=1    every image-capable model this key can see
 *   ?run=1       one real render, with its byte count and latency
 */
export async function GET(request: Request) {
  const started = Date.now();
  const params = new URL(request.url).searchParams;

  const out: Record<string, unknown> = {
    configured: imageConfigured(),
    provider: imageProviderName(),
    base: imageBaseUrl(),
    pinnedModel: (process.env.IMAGE_MODEL || process.env.AIMLAPI_IMAGE_MODEL || process.env.OPENAI_IMAGE_MODEL)?.trim() || null,
  };

  if (!imageConfigured()) {
    return Response.json({ ok: false, ...out, error: "IMAGE_API_KEY is not set." });
  }

  try {
    if (params.get("models") === "1") {
      const { models, all } = await listImageModels();
      return Response.json({
        ok: true,
        ...out,
        count: models.length,
        models,
        allCount: all.length,
        // `?models=1&all=1` dumps every id the key can see, for picking a model.
        ...(params.get("all") === "1" ? { all: all.slice(0, 400) } : {}),
      });
    }

    if (params.get("run") === "1") {
      const size = params.get("size");
      const result = await generateImage(
        params.get("prompt")?.slice(0, 400) ||
          "a single ripe red apple on a wooden table, soft studio lighting, photorealistic",
        {
          size: size === "portrait" || size === "landscape" ? size : "square",
          timeoutMs: 120_000,
        },
      );
      return Response.json({
        ok: true,
        ...out,
        tookMs: Date.now() - started,
        model: result.model,
        bytes: result.bytes.length,
        mimeType: result.mimeType,
        providerMs: result.waitedMs,
      });
    }

    return Response.json({ ok: true, ...out, model: await resolveImageModel(), tookMs: Date.now() - started });
  } catch (error) {
    return Response.json({
      ok: false,
      ...out,
      tookMs: Date.now() - started,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  }
}
