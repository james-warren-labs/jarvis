/**
 * Tiny, dependency-free PDF writer.
 *
 * Vercel functions have no headless browser, and pulling in a full PDF toolkit
 * just to hand the user a document is overkill. This writes a plain PDF 1.4
 * file with the three standard Type1 fonts (Helvetica, Helvetica-Bold,
 * Courier), automatic word wrap, headings, bullets, code blocks, page numbers
 * and an xref table — enough for resumes, reports, letters and briefs.
 *
 * Text is encoded as WinAnsi (cp1252), which covers English and Western
 * European languages. Characters outside that set (Devanagari, CJK, emoji…)
 * cannot be represented with the built-in fonts, so they are dropped and
 * counted — callers should tell the user when that happens.
 */

type FontKey = "F1" | "F2" | "F3";

const PAGE_W = 595.28; // A4 portrait, points
const PAGE_H = 841.89;
const MARGIN = 56;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = MARGIN + 34;

const INK = "0.09 0.14 0.2";
const MUTED = "0.42 0.48 0.55";
const ACCENT = "0.05 0.42 0.52";
const RULE = "0.78 0.84 0.88";

const CP1252: Record<string, number> = {
  "€": 0x80,
  "‚": 0x82,
  "ƒ": 0x83,
  "„": 0x84,
  "…": 0x85,
  "†": 0x86,
  "‡": 0x87,
  "ˆ": 0x88,
  "‰": 0x89,
  "Š": 0x8a,
  "‹": 0x8b,
  "Œ": 0x8c,
  "Ž": 0x8e,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "–": 0x96,
  "—": 0x97,
  "˜": 0x98,
  "™": 0x99,
  "š": 0x9a,
  "›": 0x9b,
  "œ": 0x9c,
  "ž": 0x9e,
  "Ÿ": 0x9f,
};

/** Approximate Helvetica advance widths (units/1000) for printable ASCII. */
const HELVETICA_WIDTHS: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191,
  "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  "0": 556, "1": 556, "2": 556, "3": 556, "4": 556, "5": 556, "6": 556, "7": 556,
  "8": 556, "9": 556, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556,
  "@": 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500,
  K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611,
  U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222,
  k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278,
  u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  "{": 334, "|": 260, "}": 334, "~": 584,
};

function widthOf(char: string, size: number, font: FontKey): number {
  if (font === "F3") return size * 0.6; // Courier is monospaced
  const unit = HELVETICA_WIDTHS[char] ?? 556;
  return (unit / 1000) * size * (font === "F2" ? 1.02 : 1);
}

function measure(text: string, size: number, font: FontKey): number {
  let total = 0;
  for (const char of text) total += widthOf(char, size, font);
  return total;
}

/** Encode to WinAnsi bytes and report how many characters had to be dropped. */
export function encodeWinAnsi(text: string): { bytes: number[]; dropped: number } {
  const bytes: number[] = [];
  let dropped = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\n" || char === "\r") {
      bytes.push(32);
      continue;
    }
    if (code >= 32 && code <= 126) {
      bytes.push(code);
      continue;
    }
    const mapped = CP1252[char];
    if (mapped !== undefined) {
      bytes.push(mapped);
      continue;
    }
    if (code >= 160 && code <= 255) {
      bytes.push(code);
      continue;
    }
    if (code === 0x09) {
      bytes.push(32);
      continue;
    }
    dropped += 1;
  }
  return { bytes, dropped };
}

/** PDF literal string: escape delimiters and non-printable bytes as octal. */
function pdfString(bytes: number[]): string {
  let out = "(";
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b < 32 || b > 126) out += `\\${b.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(b);
  }
  return `${out})`;
}

export type Block =
  | { kind: "h1" | "h2" | "h3"; text: string }
  | { kind: "p"; text: string }
  | { kind: "bullet"; marker: string; text: string }
  | { kind: "code"; lines: string[] }
  | { kind: "rule" };

/** Alias so other generators can share the Markdown block model. */
export type PdfBlock = Block;

function inline(text: string): string {
  return text
    .replace(/!\[[^\]]*]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/`{1,3}([^`]+)`{1,3}/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*]+)\*/g, "$1$2")
    .replace(/(^|[\s(])_([^_]+)_/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

export function markdownToBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const text = inline(paragraph.join(" "));
    if (text) blocks.push({ kind: "p", text });
    paragraph = [];
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (code) {
      if (/^\s*```/.test(line)) {
        blocks.push({ kind: "code", lines: code });
        code = null;
      } else {
        code.push(raw.replace(/\t/g, "  "));
      }
      continue;
    }

    if (/^\s*```/.test(line)) {
      flushParagraph();
      code = [];
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\S]*$/.test(line) && line.replace(/[\s-*_]/g, "") === "") {
      flushParagraph();
      blocks.push({ kind: "rule" });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      const text = inline(heading[2]);
      if (text) blocks.push({ kind: level === 1 ? "h1" : level === 2 ? "h2" : "h3", text });
      continue;
    }

    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      const marker = /^\s*\d/.test(line) ? `${line.match(/^\s*(\d+)/)?.[1]}.` : "•";
      const text = inline(bullet[1]);
      if (text) blocks.push({ kind: "bullet", marker, text });
      continue;
    }

    paragraph.push(line.trim());
  }

  if (code) blocks.push({ kind: "code", lines: code });
  flushParagraph();
  return blocks;
}

/** Greedy word wrap that also hard-breaks over-long words. */
function wrap(text: string, maxWidth: number, size: number, font: FontKey): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  const pushWord = (word: string) => {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, size, font) <= maxWidth || !current) {
      if (measure(candidate, size, font) <= maxWidth) {
        current = candidate;
        return;
      }
      // word itself is too long: break it by characters
      let chunk = "";
      for (const char of word) {
        if (measure(chunk + char, size, font) > maxWidth && chunk) {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk += char;
        }
      }
      current = chunk;
      return;
    }
    lines.push(current);
    current = word;
    if (measure(current, size, font) > maxWidth) {
      let chunk = "";
      for (const char of current) {
        if (measure(chunk + char, size, font) > maxWidth && chunk) {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk += char;
        }
      }
      current = chunk;
    }
  };

  for (const word of words) pushWord(word);
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

export type PdfInput = {
  title: string;
  subtitle?: string;
  markdown: string;
  footer?: string;
};

export type PdfResult = {
  bytes: Uint8Array;
  pages: number;
  dropped: number;
};

export function buildPdf({ title, subtitle, markdown, footer }: PdfInput): PdfResult {
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = PAGE_H - MARGIN;
  let dropped = 0;

  const newPage = () => {
    if (ops.length) pages.push(ops);
    ops = [];
    y = PAGE_H - MARGIN;
  };

  const ensure = (needed: number) => {
    if (y - needed < BOTTOM) newPage();
  };

  const text = (content: string, x: number, size: number, font: FontKey, color = INK) => {
    const encoded = encodeWinAnsi(content);
    dropped += encoded.dropped;
    ops.push(
      `BT ${color} rg /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfString(encoded.bytes)} Tj ET`,
    );
  };

  const rule = (width = CONTENT_W) => {
    ops.push(`${RULE} rg ${MARGIN} ${y.toFixed(2)} ${width.toFixed(2)} 0.7 re f`);
  };

  // ---- Title block ---------------------------------------------------------
  const titleSize = 21;
  const titleLines = wrap(title, CONTENT_W, titleSize, "F2");
  for (const line of titleLines) {
    ensure(titleSize + 6);
    text(line, MARGIN, titleSize, "F2", ACCENT);
    y -= titleSize + 5;
  }

  if (subtitle) {
    for (const line of wrap(subtitle, CONTENT_W, 9.5, "F1")) {
      ensure(14);
      text(line, MARGIN, 9.5, "F1", MUTED);
      y -= 13;
    }
  }

  y -= 6;
  rule();
  y -= 20;

  // ---- Body ---------------------------------------------------------------
  for (const block of markdownToBlocks(markdown)) {
    switch (block.kind) {
      case "h1":
      case "h2": {
        const size = block.kind === "h1" ? 15 : 12.5;
        y -= block.kind === "h1" ? 8 : 5;
        for (const line of wrap(block.text, CONTENT_W, size, "F2")) {
          ensure(size + 8);
          text(line, MARGIN, size, "F2", ACCENT);
          y -= size + 3;
        }
        y -= 4;
        break;
      }
      case "h3": {
        y -= 3;
        for (const line of wrap(block.text, CONTENT_W, 10.8, "F2")) {
          ensure(19);
          text(line, MARGIN, 10.8, "F2", INK);
          y -= 14.5;
        }
        y -= 2;
        break;
      }
      case "p": {
        for (const line of wrap(block.text, CONTENT_W, 10.5, "F1")) {
          ensure(16.5);
          text(line, MARGIN, 10.5, "F1");
          y -= 15;
        }
        y -= 5;
        break;
      }
      case "bullet": {
        const indent = MARGIN + 14;
        const lines = wrap(block.text, CONTENT_W - 14, 10.5, "F1");
        lines.forEach((line, index) => {
          ensure(16.5);
          if (index === 0) text(block.marker, MARGIN + 1, 10.5, "F1", ACCENT);
          text(line, indent, 10.5, "F1");
          y -= 15;
        });
        y -= 2;
        break;
      }
      case "code": {
        y -= 3;
        for (const line of block.lines) {
          for (const piece of wrap(line || " ", CONTENT_W - 16, 9, "F3")) {
            ensure(13);
            ops.push(`${RULE} rg ${MARGIN} ${(y - 2.6).toFixed(2)} ${CONTENT_W.toFixed(2)} 11.5 re f`);
            text(piece, MARGIN + 8, 9, "F3");
            y -= 12.5;
          }
        }
        y -= 8;
        break;
      }
      case "rule": {
        y -= 4;
        ensure(10);
        rule();
        y -= 12;
        break;
      }
    }
  }

  if (ops.length) pages.push(ops);

  // ---- Footers -------------------------------------------------------------
  const total = Math.max(pages.length, 1);
  const footerText = footer?.trim();
  pages.forEach((pageOps, index) => {
    const label = `Page ${index + 1} of ${total}`;
    const encodedLabel = encodeWinAnsi(label);
    dropped += encodedLabel.dropped;
    pageOps.push(
      `BT ${MUTED} rg /F1 8 Tf 1 0 0 1 ${(PAGE_W - MARGIN - measure(label, 8, "F1")).toFixed(2)} ${(
        MARGIN - 18
      ).toFixed(2)} Tm ${pdfString(encodedLabel.bytes)} Tj ET`,
    );
    if (footerText) {
      const encodedFooter = encodeWinAnsi(footerText.slice(0, 90));
      dropped += encodedFooter.dropped;
      pageOps.push(
        `BT ${MUTED} rg /F1 8 Tf 1 0 0 1 ${MARGIN} ${(MARGIN - 18).toFixed(2)} Tm ${pdfString(
          encodedFooter.bytes,
        )} Tj ET`,
      );
    }
  });

  // ---- Serialise -----------------------------------------------------------
  const objects: string[] = [];
  const pageCount = pages.length;

  // 1 catalog, 2 pages tree, 3 F1, 4 F2, 5 F3, then page/content pairs.
  const kids = Array.from({ length: pageCount }, (_, i) => `${6 + i * 2} 0 R`).join(" ");

  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>`);

  pages.forEach((pageOps, index) => {
    const contentId = 7 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(
        2,
      )}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const stream = pageOps.join("\n");
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });

  let pdf = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(Buffer.from(pdf, "latin1"));
  return { bytes, pages: pageCount, dropped };
}

/** Slugify a user/model supplied name into `something.pdf`. */
export function pdfFilename(raw: string, fallback = "jarvis-document"): string {
  const base = raw
    .replace(/\.pdf$/i, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60)
    .toLowerCase();
  return `${base || fallback}.pdf`;
}
