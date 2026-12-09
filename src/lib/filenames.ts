/**
 * Shared download-filename helper for every generated document type.
 *
 * Keeps the user-visible name readable (spaces become dashes, accents and
 * punctuation are dropped) and guarantees a single, correct extension.
 */
export function fileSlug(raw: string, ext: string, fallback: string): string {
  const cleanExt = ext.replace(/^\./, "").toLowerCase();
  const base = raw
    .replace(new RegExp(`\\.${cleanExt}$`, "i"), "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "");
  return `${base || fallback}.${cleanExt}`;
}

/** Human file size, e.g. 12.4 KB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
