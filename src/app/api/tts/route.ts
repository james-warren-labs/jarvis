import { getApiKey } from "@/lib/gemini";

export const dynamic = "force-dynamic";

const BASE_URL = (
  process.env.GEMINI_API_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/models"
).replace(/\/+$/, "");

function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function POST(req: Request) {
  const key = getApiKey();
  if (!key) return Response.json({ error: "GEMINI_API_KEY missing" }, { status: 500 });

  const body = (await req.json().catch(() => ({}))) as { text?: string; voiceName?: string };
  const text = (body.text ?? "").trim().slice(0, 1200);
  if (!text) return Response.json({ error: "Text is required" }, { status: 400 });

  const model = process.env.GEMINI_TTS_MODEL?.trim() || "gemini-2.5-flash-preview-tts";
  const url = `${BASE_URL}/${model}:generateContent`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: body.voiceName || "Charon" },
            },
          },
        },
      }),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(15_000)]),
      cache: "no-store",
    });

    if (!res.ok) {
      const errText = await res.text();
      return Response.json(
        { error: `Neural TTS unavailable (${res.status}): ${errText.slice(0, 200)}` },
        { status: 502 },
      );
    }

    const json = (await res.json()) as {
      candidates?: {
        content?: {
          parts?: { inlineData?: { mimeType?: string; data?: string } }[];
        };
      }[];
    };

    const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inline?.data) {
      return Response.json({ error: "No audio returned" }, { status: 502 });
    }

    const raw = Buffer.from(inline.data, "base64");
    const mime = inline.mimeType ?? "audio/L16;rate=24000";

    if (/audio\/(l16|pcm)/i.test(mime)) {
      const rateMatch = mime.match(/rate=(\d+)/i);
      const rate = rateMatch ? Number(rateMatch[1]) : 24000;
      const wav = pcmToWav(raw, rate);
      return new Response(new Uint8Array(wav), {
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store",
        },
      });
    }

    return new Response(new Uint8Array(raw), {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Neural TTS failed" },
      { status: 502 },
    );
  }
}
