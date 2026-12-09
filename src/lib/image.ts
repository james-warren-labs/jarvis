/**
 * DeepAI text-to-image client.
 *
 * DeepAI's REST contract: POST `https://api.deepai.org/api/text2img` with the
 * `api-key` header and the prompt in the body. It answers with a job object
 * whose `output_url` is a public link to the finished image, so we download it
 * once and hand the bytes to the chat as a base64 data URL. That keeps the image
 * working even if DeepAI later expires the file, and lets us render a preview
 * and a download from the same payload.
 */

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
  /** DeepAI's hosted copy of the image. */
  sourceUrl: string;
  jobId?: string;
};

type DeepAiReply = {
  id?: string;
  output_url?: string;
  output?: string | string[] | null;
  err?: string | null;
  status?: string;
};

const ENDPOINT = "https://api.deepai.org/api/text2img";
const MAX_BYTES = 8 * 1024 * 1024;

export function deepAiKey(): string {
  return process.env.DEEPAI_API_KEY?.trim() ?? "";
}

export function imageConfigured(): boolean {
  return Boolean(deepAiKey());
}

function guessMime(url: string): string {
  const lower = url.split("?")[0].toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

function friendly(status: number, body: string): string {
  if (status === 401 || status === 403) {
    return "DeepAI rejected the API key. Check DEEPAI_API_KEY in the environment.";
  }
  if (status === 402) {
    return "DeepAI says this account is out of credits. Top up on deepai.org or switch to the free tier.";
  }
  if (status === 429) {
    return "DeepAI is rate-limiting this key (too many requests). Try again in a minute.";
  }
  const snippet = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return `DeepAI request failed (${status})${snippet ? `: ${snippet}` : "."}`;
}

async function callDeepAi(prompt: string, signal?: AbortSignal): Promise<DeepAiReply> {
  const key = deepAiKey();
  const init = { signal, cache: "no-store" as RequestCache };

  // Current DeepAI docs post JSON; older deployments only accepted form data,
  // so fall back to multipart when the JSON body is refused.
  let res = await fetch(ENDPOINT, {
    ...init,
    method: "POST",
    headers: { "api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ text: prompt }),
  });

  if ([400, 415, 422].includes(res.status)) {
    const form = new FormData();
    form.append("text", prompt);
    res = await fetch(ENDPOINT, { ...init, method: "POST", headers: { "api-key": key }, body: form });
  }

  const raw = await res.text();
  let reply: DeepAiReply | null = null;
  try {
    reply = JSON.parse(raw) as DeepAiReply;
  } catch {
    reply = null;
  }

  if (!res.ok) throw new ImageError(friendly(res.status, raw), res.ok ? 502 : res.status);
  if (!reply) throw new ImageError("DeepAI returned an unexpected, non-JSON response.", 502);
  if (reply.err) throw new ImageError(`DeepAI: ${reply.err}`, 502);
  return reply;
}

export async function generateImage(
  prompt: string,
  opts: { signal?: AbortSignal } = {},
): Promise<ImageResult> {
  if (!imageConfigured()) {
    throw new ImageError(
      "Image generation is not configured: add DEEPAI_API_KEY to the environment (Vercel → Settings → Environment Variables) and redeploy.",
      501,
    );
  }
  const trimmed = prompt.trim().slice(0, 1000);
  if (!trimmed) throw new ImageError("An image prompt is required.", 400);

  const reply = await callDeepAi(trimmed, opts.signal);
  const url = reply.output_url ?? (Array.isArray(reply.output) ? reply.output[0] : reply.output ?? "");
  if (!url) throw new ImageError("DeepAI finished the job but returned no image URL.", 502);

  const res = await fetch(url, { signal: opts.signal, cache: "no-store" });
  if (!res.ok) throw new ImageError(`Could not download the generated image (${res.status}).`, 502);

  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0) throw new ImageError("DeepAI returned an empty image.", 502);
  if (bytes.length > MAX_BYTES) throw new ImageError("The generated image is too large to send in chat.", 502);

  const headerType = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  const mimeType = headerType.startsWith("image/") ? headerType : guessMime(url);

  return { bytes, mimeType, sourceUrl: url, jobId: reply.id };
}
