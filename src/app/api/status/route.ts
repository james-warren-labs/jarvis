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
    // Images render on the Stable Horde's shared queue and land in the chat when
    // ready; Gemini is tried first when the key has image quota.
    image: {
      provider: "stable-horde",
      queue: "async",
      geminiConfigured: geminiImageConfigured(),
      model: geminiImageConfigured() ? geminiImageModels()[0] : undefined,
      keyConfigured: geminiImageConfigured() || imageConfigured(),
    },
  });
}
