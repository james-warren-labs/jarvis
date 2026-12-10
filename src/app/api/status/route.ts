import { MODEL_LABEL } from "@/lib/brand";
import { getApiKey, primaryModel } from "@/lib/gemini";
import { geminiImageConfigured, geminiImageModels } from "@/lib/image-gemini";
import { imageConfigured } from "@/lib/image";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    geminiConfigured: Boolean(getApiKey()),
    // `model` is the raw engine id, kept for debugging; `label` is what the UI shows.
    model: primaryModel(),
    label: MODEL_LABEL,
    // Images run on Gemini (seconds); the Stable Horde stays as a fallback.
    image: {
      provider: geminiImageConfigured() ? "gemini" : "stable-horde",
      model: geminiImageConfigured() ? geminiImageModels()[0] : undefined,
      keyConfigured: geminiImageConfigured() || imageConfigured(),
    },
  });
}
