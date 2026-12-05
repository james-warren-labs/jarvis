const BLOCKED_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1?\])$/i;

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

export async function readWebPage(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<{ url: string; title: string; content: string; truncated: boolean }> {
  let target = rawUrl.trim();
  if (!/^https?:\/\//i.test(target)) target = `https://${target}`;

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    throw new Error("That URL is not valid.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http and https URLs are supported.");
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOST_RE.test(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Private or local network URLs cannot be accessed.");
  }

  const combined = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    : AbortSignal.timeout(10_000);

  const res = await fetch(parsed.toString(), {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; JarvisAssistant/1.0)",
      Accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.8",
    },
    redirect: "follow",
    cache: "no-store",
    signal: combined,
  });

  if (!res.ok) {
    throw new Error(`Page returned HTTP ${res.status}.`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (
    contentType &&
    !/text\/|application\/(json|xml|xhtml\+xml)/i.test(contentType)
  ) {
    throw new Error(`Unsupported content type (${contentType.split(";")[0]}).`);
  }

  const raw = await res.text();

  if (contentType.includes("text/plain") || contentType.includes("application/json")) {
    const clean = raw.trim();
    const limit = 12_000;
    return {
      url: res.url || parsed.toString(),
      title: parsed.hostname,
      content: clean.slice(0, limit),
      truncated: clean.length > limit,
    };
  }

  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : parsed.hostname;

  const cleaned = decodeEntities(
    raw
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<(nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|p|div|li|h[1-6]|tr|section|article)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );

  const limit = 12_000;
  return {
    url: res.url || parsed.toString(),
    title: title || parsed.hostname,
    content: cleaned.slice(0, limit),
    truncated: cleaned.length > limit,
  };
}
