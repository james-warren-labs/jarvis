/**
 * Stable Horde (AI Horde) text-to-image client.
 *
 * The Horde is a crowdsourced queue, so generation is asynchronous:
 *   1. POST /generate/async   -> { id }
 *   2. GET  /generate/check/{id}   (poll) -> { done, queue_position, wait_time, faulted }
 *   3. GET  /generate/status/{id}  -> { generations: [{ img, model, seed }] }
 *
 * `img` is normally an S3 URL (we ask for `r2: true`), but older workers can
 * still return raw base64, so both are handled. Anonymous keys are allowed and
 * free, they just queue at the lowest priority — so we cap the wait and tell
 * the user what happened instead of hanging the request.
 */

export class ImageError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "ImageError";
    this.status = status;
  }
}

export type ImageSize = "square" | "portrait" | "landscape";

export type ImageResult = {
  bytes: Uint8Array;
  mimeType: string;
  model?: string;
  seed?: string;
  worker?: string;
  /** True when no HORDE_API_KEY is set and the anonymous key was used. */
  anonymous: boolean;
  /** How long the queue took, in seconds. */
  waitedMs: number;
};

const BASE = (process.env.HORDE_API_BASE?.trim() || "https://stablehorde.net/api/v2").replace(/\/$/, "");
const ANONYMOUS_KEY = "0000000000";
const CLIENT_AGENT = "JARVIS:1.0.0:github.com/james-warren-labs/jarvis";
const MAX_BYTES = 10 * 1024 * 1024;

const SIZES: Record<ImageSize, { width: number; height: number }> = {
  square: { width: 512, height: 512 },
  landscape: { width: 768, height: 512 },
  portrait: { width: 512, height: 768 },
};

export function hordeKey(): string {
  return process.env.HORDE_API_KEY?.trim() || ANONYMOUS_KEY;
}

/** True when a real (registered) key is configured; the Horde works without one. */
export function imageConfigured(): boolean {
  return Boolean(process.env.HORDE_API_KEY?.trim());
}

type CheckReply = {
  done?: boolean;
  faulted?: boolean;
  is_possible?: boolean;
  queue_position?: number;
  wait_time?: number;
  processing?: number;
  finished?: number;
  message?: string;
};

type Generation = {
  img?: string;
  model?: string;
  seed?: string;
  censored?: boolean;
  worker_name?: string;
};

type StatusReply = {
  done?: boolean;
  faulted?: boolean;
  generations?: Generation[];
  message?: string;
};

function friendly(status: number, body: string): string {
  const snippet = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  if (status === 401) return "The Stable Horde rejected the API key. Check HORDE_API_KEY.";
  if (status === 402) {
    return "The Stable Horde says this account has too few kudos for that request. Try again later or raise kudos.";
  }
  if (status === 403) return "The Stable Horde blocked this IP or key. Try again later.";
  if (status === 429) return "The Stable Horde is rate-limiting this key. Wait a few seconds and retry.";
  return `Stable Horde request failed (${status})${snippet ? `: ${snippet}` : "."}`;
}

function detectMime(bytes: Uint8Array): string {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) return "image/webp";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  return "image/webp";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ImageError("Image generation was cancelled.", 499));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ImageError("Image generation was cancelled.", 499));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function hordeFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      apikey: hordeKey(),
      "Client-Agent": CLIENT_AGENT,
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
    cache: "no-store",
    signal: init.signal ?? undefined,
  });
}

async function submit(prompt: string, size: ImageSize, signal?: AbortSignal): Promise<string> {
  const { width, height } = SIZES[size];
  const res = await hordeFetch("/generate/async", {
    method: "POST",
    signal: signal ?? null,
    body: JSON.stringify({
      prompt,
      params: {
        width,
        height,
        steps: 24,
        cfg_scale: 7,
        sampler_name: "k_euler_a",
        n: 1,
        karras: true,
      },
      nsfw: false,
      censor_nsfw: true,
      r2: true,
      trusted_workers: false,
      slow_workers: true,
      replacement_filter: true,
    }),
  });

  const text = await res.text();
  if (!res.ok) throw new ImageError(friendly(res.status, text), res.status);

  let json: { id?: string } | null = null;
  try {
    json = JSON.parse(text) as { id?: string };
  } catch {
    json = null;
  }
  if (!json?.id) throw new ImageError("The Stable Horde did not return a job id.", 502);
  return json.id;
}

async function poll(id: string, deadline: number, signal?: AbortSignal): Promise<void> {
  let lastPosition: number | undefined;
  let lastWait: number | undefined;

  while (Date.now() < deadline) {
    await sleep(2500, signal);
    const res = await hordeFetch(`/generate/check/${encodeURIComponent(id)}`, {
      signal: signal ?? null,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ImageError(friendly(res.status, text), res.status);
    }
    const check = (await res.json()) as CheckReply;
    if (check.faulted) {
      throw new ImageError(check.message || "The Stable Horde worker failed on this job. Try again.", 502);
    }
    if (check.done) return;
    if (check.is_possible === false) {
      throw new ImageError(
        "No worker can take this request right now (the Horde queue is empty for these parameters). Try a simpler prompt.",
        503,
      );
    }
    lastPosition = check.queue_position;
    lastWait = check.wait_time;
  }

  // Give the queue slot back so we do not hold it while the user retries.
  await hordeFetch(`/generate/status/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  const detail =
    typeof lastPosition === "number" && typeof lastWait === "number"
      ? ` It was still queued at position ${lastPosition} (~${lastWait}s to go).`
      : "";
  throw new ImageError(
    `The Stable Horde did not finish in time.${detail} Try again in a minute, or ask for a simpler prompt.`,
    504,
  );
}

async function fetchImage(gen: Generation, signal?: AbortSignal): Promise<Uint8Array> {
  const img = (gen.img ?? "").trim();
  if (!img) throw new ImageError("The Stable Horde returned an empty image.", 502);

  if (img.startsWith("http")) {
    const res = await fetch(img, { signal, cache: "no-store" });
    if (!res.ok) throw new ImageError(`Could not download the generated image (${res.status}).`, 502);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) throw new ImageError("The generated image was empty.", 502);
    if (bytes.length > MAX_BYTES) throw new ImageError("The generated image is too large to send in chat.", 502);
    return bytes;
  }

  // Legacy/base64 response, sometimes prefixed with a data: URL.
  const base64 = img.includes(",") && img.startsWith("data:") ? img.slice(img.indexOf(",") + 1) : img;
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  if (bytes.length === 0) throw new ImageError("The Stable Horde returned an unreadable image.", 502);
  return bytes;
}

export async function generateImage(
  prompt: string,
  opts: { signal?: AbortSignal; size?: ImageSize; timeoutMs?: number } = {},
): Promise<ImageResult> {
  const trimmed = prompt.trim().slice(0, 1200);
  if (!trimmed) throw new ImageError("An image prompt is required.", 400);

  const started = Date.now();
  const deadline = started + (opts.timeoutMs ?? 150_000);
  const size = opts.size && SIZES[opts.size] ? opts.size : "square";

  const id = await submit(trimmed, size, opts.signal);
  await poll(id, deadline, opts.signal);

  const res = await hordeFetch(`/generate/status/${encodeURIComponent(id)}`, {
    signal: opts.signal ?? null,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ImageError(friendly(res.status, text), res.status);
  }
  const status = (await res.json()) as StatusReply;
  if (status.faulted) {
    throw new ImageError(status.message || "The Stable Horde job faulted. Try again.", 502);
  }

  const generation = (status.generations ?? []).find((g) => g.img && !g.censored);
  if (!generation) {
    const censored = (status.generations ?? []).some((g) => g.censored);
    throw new ImageError(
      censored
        ? "The Stable Horde censored this image (it looked unsafe). Try rephrasing the prompt."
        : "The Stable Horde finished without returning an image. Try again.",
      502,
    );
  }

  const bytes = await fetchImage(generation, opts.signal);
  return {
    bytes,
    mimeType: detectMime(bytes),
    model: generation.model,
    seed: generation.seed,
    worker: generation.worker_name,
    anonymous: !imageConfigured(),
    waitedMs: Date.now() - started,
  };
}
