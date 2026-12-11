/**
 * Image generation through an OpenAI-compatible image API.
 *
 * Primary provider: **AI/ML API** (aimlapi.com) — `https://api.aimlapi.com/v1`.
 * Any other OpenAI-compatible gateway works too (OpenAI itself, OpenRouter, …)
 * by pointing `IMAGE_BASE_URL` at it.
 *
 * Two request shapes are supported because gateways differ:
 *  1. `POST /images/generations` — the usual route for dall-e, flux, stable
 *     diffusion and friends. Returns `data[0].b64_json` or a URL we download.
 *  2. `POST /chat/completions` with `modalities: ["image", "text"]` — how some
 *     gateways serve image models (e.g. Gemini image models). The picture comes
 *     back in `choices[0].message.images[]`.
 *
 * The model is discovered rather than guessed: `IMAGE_MODEL` pins one,
 * otherwise `/models` is asked for the first entry that declares image output
 * (or whose id is a known image family), and finally a built-in default is used.
 */

const AIMLAPI_BASE = "https://api.aimlapi.com/v1";
const OPENAI_BASE = "https://api.openai.com/v1";
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

const MAX_BYTES = 10 * 1024 * 1024;
const CACHE_MS = 10 * 60 * 1000;

export type ImageSize = "square" | "portrait" | "landscape";

/** Aspect ratios per size, in the wording these APIs understand. */
const ASPECT: Record<ImageSize, { ratio: string; pixels: string; hint: string }> = {
  square: { ratio: "1:1", pixels: "1024x1024", hint: "a square 1:1 image" },
  portrait: { ratio: "3:4", pixels: "1024x1536", hint: "a tall portrait 3:4 image" },
  landscape: { ratio: "4:3", pixels: "1536x1024", hint: "a wide landscape 4:3 image" },
};

/** Model ids that are pictures even when `/models` says nothing about them. */
const IMAGE_ID_RE =
  /(dall-?e|gpt-image|gpt-5-image|flux|stable-diffusion|sdxl|sd-?3|imagen|ideogram|recraft|playground|nano-banana|gemini[-.\d]*flash-image|qwen-image|seedream|kolors|hidream|wanx|z-image|midjourney|leonardo)/i;

/** Last resort when discovery returns nothing usable. */
const FALLBACK_MODELS = [
  "dall-e-3",
  "flux/schnell",
  "black-forest-labs/flux-schnell",
  "stable-diffusion-v3-medium",
  "gpt-image-1",
];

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
  /** Which request shape produced the picture. */
  via: "images" | "chat";
};

function firstSet(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function imageKey(): string | undefined {
  // OPENAI_* is kept so an existing OpenAI-only setup keeps working.
  return firstSet("IMAGE_API_KEY", "AIMLAPI_API_KEY", "OPENAI_API_KEY") || undefined;
}

export function imageConfigured(): boolean {
  return Boolean(imageKey());
}

export function imageBaseUrl(): string {
  const explicit = firstSet("IMAGE_BASE_URL", "AIMLAPI_BASE_URL", "OPENAI_BASE_URL");
  if (explicit) return explicit.replace(/\/+$/, "");
  const key = imageKey() ?? "";
  if (key.startsWith("sk-or-")) return OPENROUTER_BASE;
  if (!process.env.IMAGE_API_KEY && !process.env.AIMLAPI_API_KEY && process.env.OPENAI_API_KEY) {
    return OPENAI_BASE;
  }
  return AIMLAPI_BASE;
}

export function imageProviderName(): string {
  const base = imageBaseUrl();
  if (base === AIMLAPI_BASE) return "aimlapi";
  if (base === OPENAI_BASE) return "openai";
  if (base === OPENROUTER_BASE) return "openrouter";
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
  if (!key) throw new ImageError("Image generation is not configured (IMAGE_API_KEY is missing).", 503);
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
};

let modelCache: { at: number; base: string; models: string[]; all: string[] } | null = null;

function rank(id: string): number {
  let score = IMAGE_ID_RE.test(id) ? 3 : 0;
  if (/dall-?e/i.test(id)) score += 1; // most widely available on aggregators
  if (/gpt-image|gemini[-.\d]*flash-image|nano-banana/i.test(id)) score += 2;
  if (/flux/i.test(id)) score += 1;
  if (/:\s*free|:free/i.test(id)) score -= 1; // free tiers rarely do image output
  return score;
}

/** Every model id the key can see, plus the ones that look like pictures. */
export async function listImageModels(): Promise<{ base: string; models: string[]; all: string[] }> {
  const base = imageBaseUrl();
  if (modelCache && modelCache.base === base && Date.now() - modelCache.at < CACHE_MS) {
    return modelCache;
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
  const all = (json.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
  const models = (json.data ?? [])
    .filter((m) => {
      const outputs = m.architecture?.output_modalities ?? [];
      return Boolean(m.id) && (outputs.includes("image") || IMAGE_ID_RE.test(m.id ?? ""));
    })
    .map((m) => m.id as string)
    .sort((a, b) => rank(b) - rank(a));

  modelCache = { at: Date.now(), base, models, all };
  return modelCache;
}

export async function resolveImageModel(): Promise<string> {
  const pinned = firstSet("IMAGE_MODEL", "AIMLAPI_IMAGE_MODEL", "OPENAI_IMAGE_MODEL");
  if (pinned) return pinned;
  try {
    const { models } = await listImageModels();
    if (models.length > 0) return models[0];
  } catch {
    // Fall through to the defaults; generation will report the real error.
  }
  return FALLBACK_MODELS[0] ?? "dall-e-3";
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

  const comma = value.indexOf(",");
  if (value.startsWith("data:") && comma > 0) {
    return new Uint8Array(Buffer.from(value.slice(comma + 1), "base64"));
  }
  if (/^https?:\/\//i.test(value)) {
    const res = await fetch(value, { cache: "no-store", signal: timeoutSignal(signal, 30_000) });
    if (!res.ok) throw new ImageError(`Could not download the generated image (${res.status}).`, 502);
    return new Uint8Array(await res.arrayBuffer());
  }
  return new Uint8Array(Buffer.from(value, "base64"));
}

function guard(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) throw new ImageError("The image provider returned an empty picture.", 502);
  if (bytes.length > MAX_BYTES) throw new ImageError("The generated image is too large to send in chat.", 502);
  return bytes;
}

function friendly(status: number, body: string): string {
  const text = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
  if (status === 401) return "The image API key was rejected. Check IMAGE_API_KEY (AI/ML API key).";
  if (status === 402) return `The image provider wants credit for this request: ${text}`;
  if (status === 403) return `The image provider denied this request${text ? `: ${text}` : "."}`;
  if (status === 404) return `That image model is not available on this key${text ? `: ${text}` : "."}`;
  if (status === 429) return "The image provider is rate-limiting this key right now. Try again shortly.";
  return `Image generation failed (${status})${text ? `: ${text}` : "."}`;
}

/** Models that answer through `/chat/completions` instead of `/images/generations`. */
function prefersChat(model: string): boolean {
  if (!/gemini|nano-banana|gpt-5-image/i.test(model)) return false;
  // Gemini image models are served over chat by gateways; on OpenAI proper
  // there is no such endpoint, but those ids do not exist there either.
  return imageBaseUrl() !== OPENAI_BASE;
}

async function generateViaImagesEndpoint(
  model: string,
  prompt: string,
  size: ImageSize,
  opts: { signal?: AbortSignal | null; timeoutMs: number },
): Promise<ImageResult> {
  const started = Date.now();
  const body: Record<string, unknown> = {
    model,
    prompt,
    n: 1,
    size: ASPECT[size].pixels,
  };
  // Only the OpenAI image models understand these extras.
  if (/^dall-e/i.test(model)) body.response_format = "b64_json";
  if (/^gpt-image/i.test(model) && imageBaseUrl() === OPENAI_BASE) body.quality = "medium";

  const res = await fetch(`${imageBaseUrl()}/images/generations`, {
    method: "POST",
    headers: authHeaders(),
    cache: "no-store",
    body: JSON.stringify(body),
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
  return { bytes, mimeType: mimeFromMagic(bytes), model, waitedMs: Date.now() - started, via: "images" };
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
    messages: [{ role: "user", content: `${prompt}\n\nRender this as ${ASPECT[size].hint}.` }],
    modalities: ["image", "text"],
  };
  if (/gemini|nano-banana/i.test(model)) body.image_config = { aspect_ratio: ASPECT[size].ratio };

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
        images?: ({ image_url?: { url?: string } | string } | string)[];
        content?: string | ({ type?: string; image_url?: { url?: string } | string } | string)[];
      };
    }[];
  };
  let data: ChatReply = {};
  try {
    data = JSON.parse(text) as ChatReply;
  } catch {
    // handled below
  }

  const message = data.choices?.[0]?.message;
  const urlOf = (item: unknown): string | undefined => {
    if (typeof item === "string") return item.startsWith("http") || item.startsWith("data:") ? item : undefined;
    const value = (item as { image_url?: { url?: string } | string } | undefined)?.image_url;
    return typeof value === "string" ? value : value?.url;
  };

  const candidates: string[] = [];
  for (const image of message?.images ?? []) {
    const url = urlOf(image);
    if (url) candidates.push(url);
  }
  if (Array.isArray(message?.content)) {
    for (const part of message.content) {
      const url = urlOf(part);
      if (url) candidates.push(url);
    }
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
  return { bytes, mimeType: mimeFromMagic(bytes), model, waitedMs: Date.now() - started, via: "chat" };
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
    throw new ImageError("Image generation is not configured (IMAGE_API_KEY is missing).", 503);
  }

  const size = opts.size ?? "square";
  const timeoutMs = Math.min(opts.timeoutMs ?? 90_000, 120_000);
  const model = await resolveImageModel();
  const call = { signal: opts.signal, timeoutMs };

  const chatFirst = prefersChat(model);
  const attempts = chatFirst
    ? [
        () => generateViaChat(model, trimmed, size, call),
        () => generateViaImagesEndpoint(model, trimmed, size, call),
      ]
    : [
        () => generateViaImagesEndpoint(model, trimmed, size, call),
        () => generateViaChat(model, trimmed, size, call),
      ];

  try {
    try {
      return await attempts[0]();
    } catch (error) {
      if (opts.signal?.aborted) throw new ImageError("Image generation was cancelled.", 499);
      const status = error instanceof ImageError ? error.status : 0;
      // Wrong endpoint for this model: the other shape usually works.
      if (![400, 404, 405, 415, 422].includes(status)) throw error;
      return await attempts[1]();
    }
  } catch (error) {
    if (opts.signal?.aborted) throw new ImageError("Image generation was cancelled.", 499);
    if (error instanceof ImageError) throw error;
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new ImageError(`Could not reach the image provider (${detail}).`, 502);
  }
}
