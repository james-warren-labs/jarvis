import { MODEL_LABEL } from "@/lib/brand";
import { getApiKey, primaryModel } from "@/lib/gemini";
import { imageConfigured } from "@/lib/image";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    geminiConfigured: Boolean(getApiKey()),
    // `model` is the raw engine id, kept for debugging; `label` is what the UI shows.
    model: primaryModel(),
    label: MODEL_LABEL,
    // Images run on the Stable Horde; a registered key is optional but queues faster.
    image: { provider: "stable-horde", keyConfigured: imageConfigured() },
  });
}
