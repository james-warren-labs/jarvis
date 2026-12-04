import type { SourceLink } from "@/db/schema";

/**
 * Minimal Gemini REST client (server-side only).
 * Reads GEMINI_API_KEY from the environment and never exposes it to the browser.
 */

export type GeminiPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
  inlineData?: { mimeType: string; data: string };
};

export type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };

export type GeminiTool =
  | { functionDeclarations: unknown[] }
  | { googleSearch: Record<string, never> };

export class GeminiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "GeminiError";
    this.status = status;
  }
}

// GEMINI_API_BASE_URL is optional (useful for proxies and local testing).
const BASE_URL = (
  process.env.GEMINI_API_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/models"
).replace(/\/+$/, "");

const DEFAULT_MODELS = [
  "gemini-2.5-flash",
  "gemini-flash-latest",
  "gemini-2.0-flash",
  "gemini-2.5-flash-lite",
];

let workingModel: string | undefined;

export function getApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key ? key : undefined;
}

export function primaryModel(): string {
  return process.env.GEMINI_MODEL?.trim() || workingModel || DEFAULT_MODELS[0];
}

function candidateModels(): string[] {
  const list = [process.env.GEMINI_MODEL?.trim(), workingModel, ...DEFAULT_MODELS].filter(
    (m): m is string => Boolean(m),
  );
  return [...new Set(list)];
}

function toGeminiError(status: number, bodyText: string): GeminiError {
  let message = bodyText.slice(0, 300);
  let apiStatus = "";
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string; status?: string } };
    if (parsed.error?.message) message = parsed.error.message;
    apiStatus = parsed.error?.status ?? "";
  } catch {
    // keep raw text
  }

  if (/api key not valid|API_KEY_INVALID|API key expired/i.test(message)) {
    return new GeminiError(
      "Gemini rejected the API key. Please check that GEMINI_API_KEY is correct.",
      401,
    );
  }
  if (status === 403 || apiStatus === "PERMISSION_DENIED") {
    return new GeminiError(
      "Gemini denied access for this API key (permission denied). Make sure the Generative Language API is enabled for the key.",
      403,
    );
  }
  if (status === 429 || apiStatus === "RESOURCE_EXHAUSTED") {
    return new GeminiError(
      "Gemini rate limit or quota reached. Give it a moment and try again.",
      429,
    );
  }
  if (status === 503 || apiStatus === "UNAVAILABLE") {
    return new GeminiError("Gemini is overloaded right now. Please try again shortly.", 503);
  }
  return new GeminiError(`Gemini error (${status}): ${message}`, status);
}

function withModelConfig(model: string, body: Record<string, unknown>): Record<string, unknown> {
  const generationConfig = { ...((body.generationConfig as Record<string, unknown>) ?? {}) };
  // Disable "thinking" on 2.5 Flash models for snappy, voice-friendly latency.
  if (/gemini-2\.5-flash/.test(model)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  return { ...body, generationConfig };
}

async function postGemini(
  action: "streamGenerateContent" | "generateContent",
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  const key = getApiKey();
  if (!key) {
    throw new GeminiError(
      "GEMINI_API_KEY is not configured. Add it to your environment variables and restart the app.",
      500,
    );
  }

  let lastError: GeminiError | null = null;

  for (const model of candidateModels()) {
    const suffix = action === "streamGenerateContent" ? "?alt=sse" : "";
    const url = `${BASE_URL}/${model}:${action}${suffix}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(withModelConfig(model, body)),
        signal,
        cache: "no-store",
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new GeminiError(
        `Could not reach Gemini: ${error instanceof Error ? error.message : "network error"}`,
        502,
      );
    }

    if (res.ok) {
      workingModel = model;
      return res;
    }

    const text = await res.text();
    console.error(`Gemini ${action} error on ${model} (${res.status}):`, text.slice(0, 400));
    lastError = toGeminiError(res.status, text);
    // Fall through to the next candidate model for model-level / tool-support errors.
    const retryable = [404, 429, 500, 503];
    if (body.tools) retryable.push(400);
    if (!retryable.includes(res.status)) throw lastError;
  }

  throw lastError ?? new GeminiError("No Gemini model is available.", 500);
}

type RequestOptions = {
  contents: GeminiContent[];
  systemInstruction?: string;
  tools?: GeminiTool[];
  temperature?: number;
  signal?: AbortSignal;
};

function buildBody(opts: RequestOptions): Record<string, unknown> {
  return {
    contents: opts.contents,
    ...(opts.systemInstruction
      ? { systemInstruction: { parts: [{ text: opts.systemInstruction }] } }
      : {}),
    ...(opts.tools?.length ? { tools: opts.tools } : {}),
    generationConfig: {
      temperature: opts.temperature ?? 0.7,
      maxOutputTokens: 4096,
    },
  };
}

export type StreamEvent =
  | { kind: "text"; text: string }
  | { kind: "done"; parts: GeminiPart[]; finishReason?: string; blockReason?: string };

type GeminiChunk = {
  promptFeedback?: { blockReason?: string };
  candidates?: {
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }[];
};

/** Streams a response, yielding text deltas and a final event with all raw parts. */
export async function* streamGemini(opts: RequestOptions): AsyncGenerator<StreamEvent> {
  const res = await postGemini("streamGenerateContent", buildBody(opts), opts.signal);
  if (!res.body) throw new GeminiError("Gemini returned an empty response.", 502);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const allParts: GeminiPart[] = [];
  let buffer = "";
  let finishReason: string | undefined;
  let blockReason: string | undefined;

  const consume = (rawEvent: string): string[] => {
    const data = rawEvent
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("");
    if (!data || data === "[DONE]") return [];

    let chunk: GeminiChunk;
    try {
      chunk = JSON.parse(data) as GeminiChunk;
    } catch {
      return [];
    }

    if (chunk.promptFeedback?.blockReason) blockReason = chunk.promptFeedback.blockReason;
    const candidate = chunk.candidates?.[0];
    if (candidate?.finishReason) finishReason = candidate.finishReason;

    const texts: string[] = [];
    for (const part of candidate?.content?.parts ?? []) {
      if (part.thought) continue;
      allParts.push(part);
      if (typeof part.text === "string" && part.text.length > 0 && !part.functionCall) {
        texts.push(part.text);
      }
    }
    return texts;
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let match = buffer.match(/\r?\n\r?\n/);
    while (match && match.index !== undefined) {
      const rawEvent = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      for (const text of consume(rawEvent)) yield { kind: "text", text };
      match = buffer.match(/\r?\n\r?\n/);
    }
  }

  if (buffer.trim()) {
    for (const text of consume(buffer)) yield { kind: "text", text };
  }

  yield { kind: "done", parts: allParts, finishReason, blockReason };
}

export type GroundedAnswer = {
  text: string;
  sources: SourceLink[];
  queries: string[];
};

/** Non-streaming call, used for Google Search grounded lookups. */
export async function generateGemini(opts: RequestOptions): Promise<GroundedAnswer> {
  const res = await postGemini("generateContent", buildBody(opts), opts.signal);
  const json = (await res.json()) as {
    candidates?: {
      content?: { parts?: GeminiPart[] };
      groundingMetadata?: {
        webSearchQueries?: string[];
        groundingChunks?: { web?: { uri?: string; title?: string } }[];
      };
    }[];
  };

  const candidate = json.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();

  const seen = new Set<string>();
  const sources: SourceLink[] = [];
  for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    let fallbackHost = "Source";
    try {
      fallbackHost = new URL(uri).hostname;
    } catch {
      // ignore invalid URL
    }
    sources.push({ title: chunk.web?.title || fallbackHost, uri });
  }

  return { text, sources, queries: candidate?.groundingMetadata?.webSearchQueries ?? [] };
}
