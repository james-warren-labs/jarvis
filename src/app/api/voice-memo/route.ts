import { db } from "@/db";
import { notes } from "@/db/schema";
import { generateGemini, getApiKey } from "@/lib/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!getApiKey()) {
    return Response.json({ error: "GEMINI_API_KEY is not configured." }, { status: 500 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    mimeType?: string;
    data?: string;
  };

  if (!body.data || !body.mimeType?.startsWith("audio/")) {
    return Response.json({ error: "Valid audio data is required." }, { status: 400 });
  }

  try {
    const answer = await generateGemini({
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: body.mimeType, data: body.data } },
            {
              text: 'Transcribe this voice memo accurately in the original language, clean up filler pauses, and give it a concise title (max 6 words). Respond strictly with valid JSON: {"title": "...", "content": "..."}',
            },
          ],
        },
      ],
      temperature: 0.2,
      signal: req.signal,
    });

    let title = "Voice memo";
    let content = answer.text.trim();

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as { title?: string; content?: string };
        if (parsed.title?.trim()) title = parsed.title.trim().slice(0, 120);
        if (parsed.content?.trim()) content = parsed.content.trim();
      } catch {
        // use raw transcription
      }
    }

    if (!content) {
      return Response.json({ error: "Could not hear speech in that recording." }, { status: 400 });
    }

    const [note] = await db
      .insert(notes)
      .values({ title, content: content.slice(0, 10000) })
      .returning();

    return Response.json({ note }, { status: 201 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Voice memo transcription failed." },
      { status: 502 },
    );
  }
}
