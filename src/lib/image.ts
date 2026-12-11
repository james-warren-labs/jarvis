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

import { setDefaultResultOrder } from "node:dns";

import { GeminiImageError, geminiImageConfigured, generateGeminiImage } from "./image-gemini";

// Some dual-stack hosts hang on the first IPv6 attempt inside AWS Lambda,
// which looks exactly like "the request never finished". Prefer IPv4.
try {
  setDefaultResultOrder("ipv4first");
} catch {
  // Older Node versions: ignore.
}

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

/** Canonical host first; stablehorde.net kept as a fallback for older setups. */
const BASES = [
  process.env.HORDE_API_BASE?.trim(),
  "https://aihorde.net/api/v2",
  "https://stablehorde.net/api/v2",
]
  .filter((b): b is string => Boolean(b))
  .map((b) => b.replace(/\/$/, ""));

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

/** Caller cancellation + a hard per-request timeout, combined. */
function withTimeout(signal: AbortSignal | null | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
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

/** Hosts that signal "wrong URL / wrong method" rather than a real rejection. */
const HOST_PROBLEM_STATUSES = new Set([301, 302, 307, 308, 404, 405, 421, 501, 502, 503]);

export async function hordeFetch(path: string, init: RequestInit = {}): Promise<Response> {
  let lastError: unknown = null;
  for (const base of BASES) {
    try {
      const res = await fetch(`${base}${path}`, {
        ...init,
        headers: {
          apikey: hordeKey(),
          "Client-Agent": CLIENT_AGENT,
          "Content-Type": "application/json",
          ...(init.headers as Record<string, string> | undefined),
        },
        cache: "no-store",
        // A hanging socket is the difference between a slow render and a dead turn.
        signal: withTimeout(init.signal as AbortSignal | null | undefined, 20_000),
      });
      // Only fall through to the next host when this one looks broken, so a real
      // 400/401 from the Horde is returned to the caller untouched.
      if (HOST_PROBLEM_STATUSES.has(res.status) && base !== BASES[BASES.length - 1]) {
        lastError = new Error(`${base} responded ${res.status}`);
        continue;
      }
      return res;
    } catch (error) {
      const caller = init.signal as AbortSignal | null | undefined;
      if (caller?.aborted) throw new ImageError("Image generation was cancelled.", 499);
      lastError = error;
    }
  }
  throw new ImageError(
    `Could not reach the Stable Horde (${lastError instanceof Error ? lastError.message : "network error"}).`,
    502,
  );
}

/** Cheap self-test used by /api/health/image — no key material is returned. */
type Ping = { base: string; ms: number; status?: number; body?: string; error?: string };

async function pingBase(base: string): Promise<Ping> {
  const started = Date.now();
  try {
    const res = await fetch(`${base}/status/heartbeat`, {
      headers: { "Client-Agent": CLIENT_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    return { base, ms: Date.now() - started, status: res.status, body: (await res.text()).slice(0, 160) };
  } catch (error) {
    return {
      base,
      ms: Date.now() - started,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }
}

export async function hordeDiagnostics(): Promise<Record<string, unknown>> {
  const started = Date.now();
  // Everything below is parallel and hard-capped, so this endpoint answers in
  // ~10s worst case — a health probe must never be the thing that hangs.
  // The control ping separates "this Lambda has no egress at all" from
  // "the Horde specifically is blocking us".
  const control = fetch("https://api.github.com/zen", {
    headers: { "Client-Agent": CLIENT_AGENT },
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  }).then(
    async (res) => ({ ms: 0, status: res.status, body: (await res.text()).slice(0, 60) }),
    (error: unknown) => ({ error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }),
  );
  const [pings, controlPing] = await Promise.all([Promise.all(BASES.map(pingBase)), control]);
  const alive = pings.find((p) => p.status === 200);

  const out: Record<string, unknown> = {
    bases: BASES,
    keyConfigured: imageConfigured(),
    keyLength: hordeKey().length,
    anonymous: !imageConfigured(),
    pings,
    controlPing,
    reachable: Boolean(alive),
    tookMs: Date.now() - started,
  };
  if (!alive) return out;

  const call = async (path: string, init: RequestInit = {}, ms = 6_000) => {
    const t0 = Date.now();
    try {
      const res = await fetch(`${alive.base}${path}`, {
        ...init,
        headers: {
          apikey: hordeKey(),
          "Client-Agent": CLIENT_AGENT,
          "Content-Type": "application/json",
          ...(init.headers as Record<string, string> | undefined),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(ms),
      });
      return { ms: Date.now() - t0, status: res.status, body: (await res.text()).slice(0, 300) };
    } catch (error) {
      return { ms: Date.now() - t0, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
    }
  };

  // `dry_run` validates the exact submit body without queueing a job.
  const [user, submitProbe] = await Promise.all([
    imageConfigured() ? call("/find_user") : Promise.resolve(undefined),
    call(
      "/generate/async",
      {
        method: "POST",
        body: JSON.stringify({
          prompt: "healthcheck",
          params: { width: 512, height: 512, steps: 20, cfg_scale: 7, sampler_name: "k_euler_a", n: 1 },
          nsfw: false,
          censor_nsfw: true,
          r2: true,
          dry_run: true,
        }),
      },
      6_000,
    ),
  ]);
  if (user) out.user = user;
  out.submitProbe = submitProbe;

  out.tookMs = Date.now() - started;
  return out;
}

async function submit(
  prompt: string,
  size: ImageSize,
  signal?: AbortSignal,
  extra: Record<string, unknown> = {},
  key?: string,
): Promise<string> {
  const { width, height } = SIZES[size];
  const res = await hordeFetch("/generate/async", {
    method: "POST",
    signal: signal ?? null,
    ...(key ? { headers: { apikey: key } } : {}),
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
      ...extra,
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
    const res = await fetch(img, { signal: withTimeout(signal, 30_000), cache: "no-store" });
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

/** Generates one image on the Stable Horde queue (slow: minutes, not seconds). */
export async function generateImageWithHorde(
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

/**
 * Probe hooks for /api/health/image. They call exactly the same private
 * helpers `generateImage()` uses, but as separate short requests, so a busy
 * Horde queue can never hang a health check the way a full render would.
 */
export async function probeSubmit(
  prompt: string,
  extra: Record<string, unknown> = {},
  anonymous = false,
): Promise<string> {
  return submit(prompt, "square", undefined, extra, anonymous ? ANON_KEY : undefined);
}

/**
 * Public entry point used by the `create_image` tool.
 *
 * Gemini first: it answers in seconds, which is what a chat turn can afford.
 * The Stable Horde stays as a fallback for the case where Gemini is not
 * configured or fails, but its queue is measured in minutes, so it only gets
 * whatever time is left.
 */
export async function generateImage(
  prompt: string,
  opts: { signal?: AbortSignal; size?: ImageSize; timeoutMs?: number } = {},
): Promise<ImageResult> {
  const trimmed = prompt.trim().slice(0, 1200);
  if (!trimmed) throw new ImageError("An image prompt is required.", 400);

  const started = Date.now();
  const budget = opts.timeoutMs ?? 110_000;
  const size = opts.size && SIZES[opts.size] ? opts.size : "square";
  let geminiError: string | undefined;

  if (geminiImageConfigured()) {
    try {
      const result = await generateGeminiImage(trimmed, {
        size,
        signal: opts.signal,
        timeoutMs: Math.min(budget, 80_000),
      });
      return {
        bytes: result.bytes,
        mimeType: result.mimeType,
        model: result.model,
        anonymous: false,
        waitedMs: Date.now() - started,
      };
    } catch (error) {
      if (error instanceof GeminiImageError && error.status === 499) throw error;
      if (opts.signal?.aborted) throw new ImageError("Image generation was cancelled.", 499);
      geminiError = error instanceof Error ? error.message : String(error);
    }
  }

  const remaining = budget - (Date.now() - started);
  if (remaining < 20_000) {
    throw new ImageError(geminiError ?? "Image generation failed.", 502);
  }

  try {
    return await generateImageWithHorde(trimmed, {
      signal: opts.signal,
      size,
      timeoutMs: Math.min(remaining, 60_000),
    });
  } catch (error) {
    if (error instanceof ImageError && error.status === 499) throw error;
    const hordeError = error instanceof Error ? error.message : String(error);
    throw new ImageError(
      geminiError ? `${geminiError} The Stable Horde backup also failed: ${hordeError}` : hordeError,
      502,
    );
  }
}

function extensionFor(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/gif") return "gif";
  return "jpg";
}

export type ImageJobState = {
  status: "queued" | "done" | "faulted" | "gone" | "error";
  /** Where the job sits in the Horde queue, and its own estimate. */
  queuePosition?: number;
  waitTime?: number;
  message?: string;
  /** Present only when status === "done". */
  file?: { name?: string; data: string; mimeType: string; bytes: number; model?: string };
};

const ANON_KEY = "0000000000";

/**
 * Queues a render and returns immediately. The chat keeps streaming while the
 * Horde works — the card in the transcript polls `readHordeJob()` from the
 * browser, because a crowd-sourced queue regularly takes minutes.
 *
 * If the account is out of kudos the job is re-submitted anonymously, which is
 * free but queues lower: better a slower picture than a dead feature.
 */
export async function startHordeJob(
  prompt: string,
  size: ImageSize = "square",
): Promise<{ id: string; anonymous: boolean; queuePosition?: number; waitTime?: number }> {
  const trimmed = prompt.trim().slice(0, 1200);
  if (!trimmed) throw new ImageError("An image prompt is required.", 400);

  let anonymous = false;
  let id: string;
  try {
    id = await submit(trimmed, size);
  } catch (error) {
    const outOfKudos = error instanceof ImageError && (error.status === 402 || error.status === 401);
    if (!outOfKudos || !imageConfigured()) throw error;
    anonymous = true;
    id = await submit(trimmed, size, undefined, {}, ANON_KEY);
  }

  let queuePosition: number | undefined;
  let waitTime: number | undefined;
  try {
    const check = await checkJob(id);
    queuePosition = check.queuePosition;
    waitTime = check.waitTime;
  } catch {
    // A failed first check must not lose the job we just queued.
  }
  return { id, anonymous, queuePosition, waitTime };
}

type CheckState = { done: boolean; faulted?: string; queuePosition?: number; waitTime?: number };

async function checkJob(id: string): Promise<CheckState> {
  const res = await hordeFetch(`/generate/check/${encodeURIComponent(id)}`);
  if (res.status === 404) throw new ImageError("That render is no longer in the queue.", 404);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ImageError(friendly(res.status, text), res.status);
  }
  const check = (await res.json()) as CheckReply;
  return {
    done: Boolean(check.done),
    faulted: check.faulted ? check.message || "The Stable Horde worker failed on this job." : undefined,
    queuePosition: check.queue_position,
    waitTime: check.wait_time,
  };
}

/** Polls one queued render; downloads the picture once the Horde says it is done. */
export async function readHordeJob(id: string, name?: string): Promise<ImageJobState> {
  let check: CheckState;
  try {
    check = await checkJob(id);
  } catch (error) {
    if (error instanceof ImageError && error.status === 404) {
      return { status: "gone", message: "That render expired in the queue. Ask for the picture again." };
    }
    return { status: "error", message: error instanceof Error ? error.message : "Could not check that render." };
  }

  if (check.faulted) return { status: "faulted", message: check.faulted };
  if (!check.done) {
    return { status: "queued", queuePosition: check.queuePosition, waitTime: check.waitTime };
  }

  const res = await hordeFetch(`/generate/status/${encodeURIComponent(id)}`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { status: "error", message: friendly(res.status, text) };
  }
  const status = (await res.json()) as StatusReply;
  if (status.faulted) {
    return { status: "faulted", message: status.message || "The Stable Horde job faulted. Try again." };
  }
  const generation = (status.generations ?? []).find((g) => g.img && !g.censored);
  if (!generation) {
    const censored = (status.generations ?? []).some((g) => g.censored);
    return {
      status: "faulted",
      message: censored
        ? "The Stable Horde censored this image (it looked unsafe). Try rephrasing the prompt."
        : "The Stable Horde finished without returning an image. Try again.",
    };
  }

  const bytes = await fetchImage(generation);
  const mimeType = detectMime(bytes);
  return {
    status: "done",
    file: {
      // Workers return webp/jpeg/png at will, so the name follows the bytes.
      name: name ? `${name.replace(/\.[a-z0-9]+$/i, "")}.${extensionFor(mimeType)}` : undefined,
      data: Buffer.from(bytes).toString("base64"),
      mimeType,
      bytes: bytes.length,
      model: generation.model,
    },
  };
}
