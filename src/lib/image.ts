/**
 * Image generation through an OpenAI-compatible API.
 *
 * Two shapes are supported, because the key can point at either service:
 *
 *  1. `POST /images/generations` — OpenAI's own image models (`gpt-image-1`,
 *     `dall-e-3`). Returns `data[0].b64_json` (or a URL we download).
 *  2. `POST /chat/completions` with `modalities: ["image", "text"]` — how
 *     OpenRouter (and other OpenAI-compatible gateways) serve image models such
 *     as `google/gemini-2.5-flash-image`. Returns the picture in
 *     `choices[0].message.images[]`.
 *
 * The base URL and model are discovered, not guessed:
 *   - OPENAI_BASE_URL wins if set;
 *   - otherwise an `sk-or-…` key means OpenRouter, anything else OpenAI;
 *   - OPENAI_IMAGE_MODEL wins if set;
 *   - otherwise `/models` is asked for the first model whose architecture
 *     declares image output, falling back to `gpt-image-1`.
 */

const OPENAI_BASE = "https://api.openai.com/v1";
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

const MAX_BYTES = 10 * 1024 * 1024;
const CACHE_MS = 10 * 60 * 1000;

export type ImageSize = "square" | "portrait" | "landscape";

/** Aspect ratios per size, in the wording both APIs understand. */
const ASPECT: Record<ImageSize, { ratio: string; pixels: string; hint: string }> = {
  square: { ratio: "1:1", pixels: "1024x1024", hint: "a square 1:1 image" },
  portrait: { ratio: "3:4", pixels: "1024x1536", hint: "a tall portrait 3:4 image" },
  landscape: { ratio: "4:3", pixels: "1536x1024", hint: "a wide landscape 4:3 image" },
};

export class ImageError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "ImageError";
    this.status = status;
  }
}

export type ImageResult = {
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  /** How long the provider took, in milliseconds. */
  waitedMs: number;
};

export function imageKey(): string | undefined {
  return process.env.OPENAI_API_KEY?.trim() || undefined;
}

export function imageConfigured(): boolean {
  return Boolean(imageKey());
}

/** Which gateway the key belongs to. */
export function imageBaseUrl(): string {
  const explicit = process.env.OPENAI_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const key = imageKey() ?? "";
  return key.startsWith("sk-or-") ? OPENROUTER_BASE : OPENAI_BASE;
}

export function imageProviderName(): string {
  const base = imageBaseUrl();
  if (base === OPENROUTER_BASE) return "openrouter";
  if (base === OPENAI_BASE) return "openai";
  try {
    return new URL(base).hostname;
  } catch {
    return "openai-compatible";
  }
}

function timeoutSignal(signal: AbortSignal | null | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function authHeaders(): Record<string, string> {
  const key = imageKey();
  if (!key) throw new ImageError("Image generation is not configured (OPENAI_API_KEY is missing).", 503);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  // OpenRouter likes attribution headers; other gateways ignore them.
  if (imageBaseUrl() === OPENROUTER_BASE) {
    headers["HTTP-Referer"] = "https://jarvis-personal-ai-app.vercel.app";
    headers["X-Title"] = "JARVIS";
  }
  return headers;
}

type ModelInfo = {
  id?: string;
  architecture?: { output_modalities?: string[]; input_modalities?: string[] };
  supported_parameters?: string[];
};

let modelCache: { at: number; base: string; models: string[] } | null = null;

/** Image-capable model ids this key can use, best first. */
export async function listImageModels(): Promise<{ base: string; models: string[] }> {
  const base = imageBaseUrl();
  if (modelCache && modelCache.base === base && Date.now() - modelCache.at < CACHE_MS) {
    return { base, models: modelCache.models };
  }

  const res = await fetch(`${base}/models`, {
    headers: authHeaders(),
    cache: "no-store",
    signal: timeoutSignal(undefined, 15_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ImageError(`Could not list models (${res.status}): ${text.slice(0, 160)}`, res.status);
  }

  const json = (await res.json().catch(() => ({}))) as { data?: ModelInfo[] };
  const models = (json.data ?? [])
    .filter((m) => {
      const outputs = m.architecture?.output_modalities ?? [];
      return Boolean(m.id) && (outputs.includes("image") || /image/i.test(m.id ?? ""));
    })
    .map((m) => m.id as string)
    // Current image models first: gemini/gpt-image families beat legacy dall-e.
    .sort((a, b) => score(b) - score(a));

  modelCache = { at: Date.now(), base, models };
  return { base, models };
}

function score(id: string): number {
  if (/dall-e/i.test(id)) return 0;
  if (/gpt-image/i.test(id)) return 3;
  if (/gemini.*image|nano-banana/i.test(id)) return 3;
  if (/flux|sd|stable|imagen/i.test(id)) return 2;
  return 1;
}

export async function resolveImageModel(): Promise<string> {
  const pinned = process.env.OPENAI_IMAGE_MODEL?.trim();
  if (pinned) return pinned;
  try {
    const { models } = await listImageModels();
    if (models.length > 0) return models[0];
  } catch {
    // Fall through to the OpenAI default; generation will report the real error.
  }
  return "gpt-image-1";
}

function mimeFromMagic(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  return "image/png";
}

async function bytesFromSource(source: string, signal?: AbortSignal | null): Promise<Uint8Array> {
  const value = source.trim();
  if (!value) throw new ImageError("The image provider returned an empty picture.", 502);

  // data URL: strip the header, decode base64.
  const comma = value.indexOf(",");
  if (value.startsWith("data:") && comma > 0) {
    return new Uint8Array(Buffer.from(value.slice(comma + 1), "base64"));
  }
  if (/^https?:\/\//i.test(value)) {
    const res = await fetch(value, { cache: "no-store", signal: timeoutSignal(signal, 30_000) });
    if (!res.ok) throw new ImageError(`Could not download the generated image (${res.status}).`, 502);
    return new Uint8Array(await res.arrayBuffer());
  }
  // Bare base64.
  return new Uint8Array(Buffer.from(value, "base64"));
}

function guard(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) throw new ImageError("The image provider returned an empty picture.", 502);
  if (bytes.length > MAX_BYTES) throw new ImageError("The generated image is too large to send in chat.", 502);
  return bytes;
}

function friendly(status: number, body: string): string {
  const text = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
  if (status === 401) return "The image API key was rejected. Check OPENAI_API_KEY.";
  if (status === 402) return `The image provider wants credit for this request: ${text}`;
  if (status === 403) return `The image provider denied this request${text ? `: ${text}` : "."}`;
  if (status === 404) return `That image model is not available on this key${text ? `: ${text}` : "."}`;
  if (status === 429) return `The image provider is rate-limiting this key right now. Try again shortly.`;
  return `Image generation failed (${status})${text ? `: ${text}` : "."}`;
}

/** OpenAI's own image models use `/images/generations`; everything else chats. */
function usesImagesEndpoint(model: string): boolean {
  const override = process.env.OPENAI_IMAGE_ENDPOINT?.trim().toLowerCase();
  if (override === "images") return true;
  if (override === "chat") return false;
  return /^(gpt-image|dall-e)/i.test(model) && imageBaseUrl() === OPENAI_BASE;
}

async function generateViaImagesEndpoint(
  model: string,
  prompt: string,
  size: ImageSize,
  opts: { signal?: AbortSignal | null; timeoutMs: number },
): Promise<ImageResult> {
  const started = Date.now();
  const res = await fetch(`${imageBaseUrl()}/images/generations`, {
    method: "POST",
    headers: authHeaders(),
    cache: "no-store",
    body: JSON.stringify({
      model,
      prompt,
      n: 1,
      size: ASPECT[size].pixels,
      ...(/^gpt-image/i.test(model) ? { quality: "medium" } : { response_format: "b64_json" }),
    }),
    signal: timeoutSignal(opts.signal, opts.timeoutMs),
  });

  const text = await res.text();
  if (!res.ok) throw new ImageError(friendly(res.status, text), res.status);

  let data: { data?: { b64_json?: string; url?: string }[] } = {};
  try {
    data = JSON.parse(text) as { data?: { b64_json?: string; url?: string }[] };
  } catch {
    // handled below
  }
  const first = data.data?.[0];
  const source = first?.b64_json ?? first?.url;
  if (!source) throw new ImageError("The image provider returned no picture. Try a different prompt.", 502);

  const bytes = guard(await bytesFromSource(source, opts.signal));
  return { bytes, mimeType: mimeFromMagic(bytes), model, waitedMs: Date.now() - started };
}

async function generateViaChat(
  model: string,
  prompt: string,
  size: ImageSize,
  opts: { signal?: AbortSignal | null; timeoutMs: number },
): Promise<ImageResult> {
  const started = Date.now();
  const body: Record<string, unknown> = {
    model,
    messages: [
      {
        role: "user",
        content: `${prompt}\n\nRender this as ${ASPECT[size].hint}.`,
      },
    ],
    // Needed by OpenRouter (and Gemini-through-a-gateway) to return a picture.
    modalities: ["image", "text"],
  };
  if (/gemini|nano-banana/i.test(model)) {
    body.image_config = { aspect_ratio: ASPECT[size].ratio };
  }

  const res = await fetch(`${imageBaseUrl()}/chat/completions`, {
    method: "POST",
    headers: authHeaders(),
    cache: "no-store",
    body: JSON.stringify(body),
    signal: timeoutSignal(opts.signal, opts.timeoutMs),
  });

  const text = await res.text();
  if (!res.ok) throw new ImageError(friendly(res.status, text), res.status);

  type ChatReply = {
    choices?: {
      message?: {
        images?: { image_url?: { url?: string } | string }[];
        content?: string | { type?: string; image_url?: { url?: string } | string }[];
      };
    }[];
    error?: { message?: string };
  };
  let data: ChatReply = {};
  try {
    data = JSON.parse(text) as ChatReply;
  } catch {
    // handled below
  }

  const message = data.choices?.[0]?.message;
  const parts = Array.isArray(message?.content) ? message.content : [];
  const candidates: string[] = [];
  for (const image of message?.images ?? []) {
    const url = typeof image.image_url === "string" ? image.image_url : image.image_url?.url;
    if (url) candidates.push(url);
  }
  for (const part of parts) {
    const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
    if (url) candidates.push(url);
  }

  const source = candidates[0];
  if (!source) {
    const said = typeof message?.content === "string" ? message.content : "";
    throw new ImageError(
      said
        ? `The model replied with text instead of a picture: ${said.slice(0, 200)}`
        : `${model} returned no image. Check that the model supports image output.`,
      502,
    );
  }

  const bytes = guard(await bytesFromSource(source, opts.signal));
  return { bytes, mimeType: mimeFromMagic(bytes), model, waitedMs: Date.now() - started };
}

/**
 * Generates one picture. Throws `ImageError` with a readable message on any
 * failure — callers only ever need to surface `.message`.
 */
export async function generateImage(
  prompt: string,
  opts: { signal?: AbortSignal | null; size?: ImageSize; timeoutMs?: number } = {},
): Promise<ImageResult> {
  const trimmed = prompt.trim().slice(0, 1200);
  if (!trimmed) throw new ImageError("An image prompt is required.", 400);
  if (!imageConfigured()) {
    throw new ImageError("Image generation is not configured (OPENAI_API_KEY is missing).", 503);
  }

  const size = opts.size ?? "square";
  const timeoutMs = Math.min(opts.timeoutMs ?? 90_000, 120_000);
  const model = await resolveImageModel();

  try {
    return usesImagesEndpoint(model)
      ? await generateViaImagesEndpoint(model, trimmed, size, { signal: opts.signal, timeoutMs })
      : await generateViaChat(model, trimmed, size, { signal: opts.signal, timeoutMs });
  } catch (error) {
    if (opts.signal?.aborted) throw new ImageError("Image generation was cancelled.", 499);
    if (error instanceof ImageError) throw error;
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new ImageError(`Could not reach the image provider (${detail}).`, 502);
  }
}
