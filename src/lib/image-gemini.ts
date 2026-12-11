/**
 * Gemini image generation ("nano banana" models).
 *
 * This exists because the Stable Horde — the previous provider — is a
 * crowd-sourced queue: measured from production it was handing out
 * `queue_position: 593, wait_time: 799s` with only four eligible workers, so a
 * chat turn could never wait long enough and every request ended in a timeout.
 * Gemini answers in seconds with the same API key the chat already uses.
 *
 * The model is configurable: GEMINI_IMAGE_MODEL. Otherwise the first model in
 * GEMINI_IMAGE_MODELS that the key can actually see is used.
 */

const DEFAULT_BASE =
  process.env.GEMINI_API_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/models";

export const IMAGE_MODEL_CANDIDATES = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
  "gemini-3-pro-image",
];

export type ImageAspect = "square" | "portrait" | "landscape";

const ASPECT_RATIO: Record<ImageAspect, string> = {
  square: "1:1",
  portrait: "3:4",
  landscape: "4:3",
};

export class GeminiImageError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "GeminiImageError";
    this.status = status;
  }
}

function apiKey(): string | undefined {
  return process.env.GEMINI_API_KEY?.trim() || undefined;
}

export function geminiImageConfigured(): boolean {
  return Boolean(apiKey());
}

export function geminiImageModels(): string[] {
  const configured = process.env.GEMINI_IMAGE_MODEL?.trim();
  const list = configured ? [configured, ...IMAGE_MODEL_CANDIDATES] : IMAGE_MODEL_CANDIDATES;
  return [...new Set(list.filter(Boolean))];
}

function baseUrl(): string {
  return DEFAULT_BASE.replace(/\/+$/, "");
}

function timeoutSignal(signal: AbortSignal | null | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function mimeFromMagic(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  return "image/png";
}

type GeminiImageResponse = {
  candidates?: {
    content?: { parts?: { text?: string; inlineData?: { mimeType?: string; data?: string } }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string; code?: number };
};

/** One `generateContent` call to one image model. Throws on anything unusable. */
export async function callModel(
  model: string,
  prompt: string,
  aspect: ImageAspect,
  opts: { signal?: AbortSignal | null; timeoutMs?: number } = {},
): Promise<{ bytes: Uint8Array; mimeType: string; note?: string }> {
  const key = apiKey();
  if (!key) throw new GeminiImageError("GEMINI_API_KEY is not set.", 503);

  const isImageFamily = /image/.test(model);
  if (!isImageFamily) throw new GeminiImageError(`Model ${model} is not an image model.`, 400);

  const generationConfig: Record<string, unknown> = {
    responseModalities: ["TEXT", "IMAGE"],
  };
  // 3.x image models accept an explicit aspect ratio; older ones infer it.
  if (/gemini-3/.test(model)) {
    generationConfig.imageConfig = { aspectRatio: ASPECT_RATIO[aspect] };
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl()}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      cache: "no-store",
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig,
      }),
      signal: timeoutSignal(opts.signal, opts.timeoutMs ?? 90_000),
    });
  } catch (error) {
    if (opts.signal?.aborted) throw new GeminiImageError("Image generation was cancelled.", 499);
    const detail = error instanceof Error ? error.message : String(error);
    throw new GeminiImageError(`Could not reach Gemini for image generation (${detail}).`, 502);
  }

  const text = await res.text();
  let data: GeminiImageResponse = {};
  try {
    data = JSON.parse(text) as GeminiImageResponse;
  } catch {
    // handled below
  }

  if (!res.ok) {
    const message = data.error?.message || text.slice(0, 200) || `HTTP ${res.status}`;
    if (res.status === 404) throw new GeminiImageError(`Model ${model} is not available (${message}).`, 404);
    if (res.status === 429) {
      // Free-tier keys commonly have `limit: 0` for image models, which is a
      // permanent quota, not a transient rate limit — keep the API's words.
      throw new GeminiImageError(
        `Gemini image generation is unavailable for this key: ${message.slice(0, 220)}`,
        429,
      );
    }
    throw new GeminiImageError(`Gemini image generation failed (${res.status}): ${message}`, res.status);
  }

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.find((p) => p.inlineData?.data);
  if (!inline?.inlineData?.data) {
    const blocked = data.promptFeedback?.blockReason;
    const said = parts
      .map((p) => p.text)
      .filter(Boolean)
      .join(" ")
      .trim();
    if (blocked) {
      throw new GeminiImageError(`Gemini blocked this prompt (${blocked}). Try rephrasing it.`, 400);
    }
    throw new GeminiImageError(
      said
        ? `Gemini did not return an image: ${said.slice(0, 200)}`
        : "Gemini returned no image for that prompt. Try describing the picture differently.",
      502,
    );
  }

  const bytes = new Uint8Array(Buffer.from(inline.inlineData.data, "base64"));
  if (bytes.length === 0) throw new GeminiImageError("Gemini returned an empty image.", 502);
  if (bytes.length > 10 * 1024 * 1024) {
    throw new GeminiImageError("The generated image is too large to send in chat.", 502);
  }

  const mimeType = inline.inlineData.mimeType || mimeFromMagic(bytes);
  return { bytes, mimeType: mimeType.startsWith("image/") ? mimeType : mimeFromMagic(bytes) };
}

export type GeminiImageResult = {
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  waitedMs: number;
};

/**
 * Generates one image, trying each candidate model until one returns bytes.
 * A 404/400 (model not available for this key) falls through to the next model;
 * rate limits and blocks do not, because retrying those cannot help.
 */
export async function generateGeminiImage(
  prompt: string,
  opts: { size?: ImageAspect; signal?: AbortSignal | null; timeoutMs?: number } = {},
): Promise<GeminiImageResult> {
  const started = Date.now();
  const aspect: ImageAspect = opts.size ?? "square";
  const perModel = Math.min(opts.timeoutMs ?? 90_000, 75_000);
  const failures: string[] = [];

  for (const model of geminiImageModels()) {
    try {
      const { bytes, mimeType } = await callModel(model, prompt, aspect, {
        signal: opts.signal,
        timeoutMs: perModel,
      });
      return { bytes, mimeType, model, waitedMs: Date.now() - started };
    } catch (error) {
      if (error instanceof GeminiImageError && error.status === 499) throw error;
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${model}: ${message}`);
      if (error instanceof GeminiImageError && (error.status === 429 || error.status === 400)) throw error;
    }
  }

  throw new GeminiImageError(
    `Gemini could not generate that image. ${failures[0] ?? "No image model is available for this key."}`,
    502,
  );
}
