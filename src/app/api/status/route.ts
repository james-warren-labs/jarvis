import { MODEL_LABEL } from "@/lib/brand";
import { getApiKey, primaryModel } from "@/lib/gemini";
import { imageConfigured, imageProviderName } from "@/lib/image";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    geminiConfigured: Boolean(getApiKey()),
    // `model` is the raw engine id, kept for debugging; `label` is what the UI shows.
    model: primaryModel(),
    label: MODEL_LABEL,
    // Pictures run on an OpenAI-compatible image API (OpenAI or OpenRouter).
    image: { provider: imageProviderName(), keyConfigured: imageConfigured() },
  });
}
