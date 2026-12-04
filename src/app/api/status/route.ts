import { getApiKey, primaryModel } from "@/lib/gemini";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    geminiConfigured: Boolean(getApiKey()),
    model: primaryModel(),
  });
}
