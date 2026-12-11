import { and, asc, desc, eq, gt, ilike } from "drizzle-orm";
import { db, ensureTimersTable } from "@/db";
import { memories, notes, tasks, timers, type ImageJob, type SourceLink } from "@/db/schema";
import { evaluate } from "@/lib/calc";
import { convertCurrency, convertUnit } from "@/lib/convert";
import { buildDocx } from "@/lib/docx";
import { fileSlug, formatBytes } from "@/lib/filenames";
import { ImageError, startHordeJob, type ImageSize } from "@/lib/image";
import { GeminiImageError, geminiImageConfigured, generateGeminiImage } from "@/lib/image-gemini";
import { buildPdf, pdfFilename } from "@/lib/pdf";
import { buildCsv, buildWorkbook, type SheetSpec } from "@/lib/sheet";
import { buildSlides, type SlideSpec } from "@/lib/slides";
import { generateGemini } from "@/lib/gemini";
import { fetchWeather } from "@/lib/weather";
import { readWebPage } from "@/lib/webReader";

export type ClientAction =
  | { action: "timer"; id?: string; seconds: number; label: string; endsAt?: number }
  | { action: "open"; url: string; label: string };

export type ToolContext = {
  now: Date;
  timeZone: string;
  signal?: AbortSignal;
};

export type ToolFile = {
  name: string;
  mimeType: string;
  /** base64 payload, streamed to the client for a one-tap download */
  data: string;
  bytes: number;
  pages?: number;
  /** Short human summary shown under the file name, e.g. "Excel · 2 sheets". */
  detail?: string;
};

export type ToolOutcome = {
  ok: boolean;
  label: string;
  result: Record<string, unknown>;
  action?: ClientAction;
  changed?: "tasks" | "notes" | "memories";
  sources?: SourceLink[];
  file?: ToolFile;
  /** A render queued on the Stable Horde; the chat card resolves it by polling. */
  imageJob?: ImageJob;
};

/** Function declarations exposed to Gemini. */
export const FUNCTION_DECLARATIONS = [
  {
    name: "search_web",
    description:
      "Search the live web (Google) for up-to-date information: news, sports scores, prices, recent events, facts you are unsure about, or anything after your knowledge cutoff. Returns a grounded answer plus sources.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A clear, specific search query." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_weather",
    description: "Get current weather and a 3-day forecast for a city or place.",
    parameters: {
      type: "object",
      properties: {
        location: { type: "string", description: 'City or place, e.g. "Mumbai, India".' },
      },
      required: ["location"],
    },
  },
  {
    name: "get_current_time",
    description: "Get the current date and time, optionally in a specific IANA time zone.",
    parameters: {
      type: "object",
      properties: {
        timezone: {
          type: "string",
          description: 'Optional IANA time zone such as "Asia/Tokyo" or "America/New_York".',
        },
      },
    },
  },
  {
    name: "calculate",
    description:
      "Evaluate a math expression precisely. Supports + - * / % ^, parentheses, pi, e, sqrt, sin, cos, tan, log, ln, abs, round, floor, ceil, min, max, pow.",
    parameters: {
      type: "object",
      properties: {
        expression: { type: "string", description: 'Math expression, e.g. "(12.5 * 8) / 3".' },
      },
      required: ["expression"],
    },
  },
  {
    name: "add_task",
    description: "Add an item to the user's to-do list.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short task description." },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        due: { type: "string", description: 'Optional free-form due date, e.g. "tomorrow 5pm".' },
      },
      required: ["title"],
    },
  },
  {
    name: "list_tasks",
    description: "List the user's to-do items.",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["pending", "done", "all"], description: "Default pending." },
      },
    },
  },
  {
    name: "complete_task",
    description: "Mark a task as done. Provide the id, or part of the title.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "integer" },
        title: { type: "string", description: "Part of the task title if id is unknown." },
      },
    },
  },
  {
    name: "delete_task",
    description: "Delete a task. Provide the id, or part of the title.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "integer" },
        title: { type: "string" },
      },
    },
  },
  {
    name: "add_note",
    description: "Save a note for the user (ideas, snippets, lists, anything to jot down).",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short title." },
        content: { type: "string", description: "Full note content." },
      },
      required: ["content"],
    },
  },
  {
    name: "list_notes",
    description: "List or search the user's saved notes.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional text to search for in titles." },
      },
    },
  },
  {
    name: "delete_note",
    description: "Delete a saved note by id.",
    parameters: {
      type: "object",
      properties: { id: { type: "integer" } },
      required: ["id"],
    },
  },
  {
    name: "set_timer",
    description:
      "Start a countdown timer or reminder in the user's browser. Convert any duration or 'remind me at <time>' request into seconds from now.",
    parameters: {
      type: "object",
      properties: {
        seconds: { type: "integer", description: "Seconds from now (1 to 172800)." },
        label: { type: "string", description: 'What the timer is for, e.g. "pasta".' },
      },
      required: ["seconds"],
    },
  },
  {
    name: "open_website",
    description:
      "Open a website or web search in the user's browser (YouTube searches, Google Maps, Gmail, Spotify, etc.). Build the full URL yourself.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full https URL to open." },
        description: { type: "string", description: 'Short label, e.g. "YouTube: lo-fi music".' },
      },
      required: ["url"],
    },
  },
  {
    name: "create_pdf",
    description:
      'Create a real PDF document and deliver it to the user in the chat as a downloadable file. Use it for "make me a PDF", resumes/CVs, letters, reports, invoices, study notes, itineraries, checklists or anything the user wants as a document. Write the body as Markdown: "# " and "## " headings, "- " bullets, and fenced code blocks. Keep it well structured; the PDF gets a title, date, wrapped text and page numbers.',
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Document title, e.g. \"Weekly Report\" or \"Aarav Sharma — Resume\"." },
        subtitle: { type: "string", description: "Optional line under the title (author, date, subject). Defaults to today\'s date." },
        content: {
          type: "string",
          description: "Full document body in Markdown. Max ~20000 characters.",
        },
        filename: { type: "string", description: "Optional file name, e.g. \"weekly-report\". Defaults to the title." },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "create_docx",
    description:
      'Create a Microsoft Word (.docx) document and deliver it in the chat as a downloadable file. Use it for letters, resumes/CVs, reports, assignments, proposals, meeting minutes, agreements or anything the user will edit in Word or Google Docs. Write the body as Markdown: "# "/"## "/"### " headings, "- " bullets, and fenced code blocks.',
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Document title, e.g. \"Offer Letter\" or \"Project Report\"." },
        subtitle: { type: "string", description: "Optional line under the title (author, date, subject). Defaults to today's date." },
        content: { type: "string", description: "Full document body in Markdown. Max ~20000 characters." },
        filename: { type: "string", description: "Optional file name without extension, e.g. \"offer-letter\"." },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "create_spreadsheet",
    description:
      'Create a Microsoft Excel (.xlsx) workbook or a .csv file and deliver it as a downloadable file. Use it for tables, budgets, expenses, timetables, marksheets, trackers, inventories, comparisons or any data the user wants in Excel or Google Sheets. Put each table in "sheets" (best for multi-tab workbooks), or use the single "columns" + "rows" pair. Every row is an array of cell strings in the same order as the columns.',
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Workbook title, e.g. \"Monthly Budget\"." },
        format: { type: "string", description: '"xlsx" (default) or "csv" for a plain comma-separated file.' },
        sheet_name: { type: "string", description: "Tab name for the single-table form, e.g. \"January\"." },
        columns: {
          type: "array",
          items: { type: "string" },
          description: "Header row for the single-table form.",
        },
        rows: {
          type: "array",
          items: { type: "array", items: { type: "string" } },
          description: "Data rows for the single-table form; one array of cell strings per row.",
        },
        sheets: {
          type: "array",
          description: "Multiple tables, one per worksheet.",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "Worksheet/tab name." },
              columns: { type: "array", items: { type: "string" }, description: "Header row." },
              rows: {
                type: "array",
                items: { type: "array", items: { type: "string" } },
                description: "Data rows.",
              },
            },
            required: ["rows"],
          },
        },
        filename: { type: "string", description: "Optional file name without extension, e.g. \"monthly-budget\"." },
      },
      required: ["title"],
    },
  },
  {
    name: "create_pptx",
    description:
      'Create a PowerPoint (.pptx) presentation and deliver it as a downloadable file. Use it for slide decks: pitches, project presentations, lesson slides, reports or talks. Give each slide a short title and 3 to 7 concise bullets (a sub-bullet is a string starting with two spaces and "- "). A slide with only a title becomes a section divider. Keep bullets under ~14 words.',
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Deck title shown on the cover slide." },
        subtitle: { type: "string", description: "Optional line under the cover title (presenter, date, subject)." },
        slides: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string", description: "Slide heading." },
              bullets: { type: "array", items: { type: "string" }, description: "Bullet points for this slide." },
              notes: { type: "string", description: "Optional speaker notes." },
            },
            required: ["title"],
          },
          description: "Slides in order. Max 40.",
        },
        filename: { type: "string", description: "Optional file name without extension, e.g. \"project-pitch\"." },
      },
      required: ["title", "slides"],
    },
  },
  {
    name: "create_text_file",
    description:
      'Create a text-based file and deliver it as a download: .md, .txt, .csv, .json, .html, .svg, .xml, .yml or source code (.py, .js, .ts, .tsx, .sql, .css, .sh, .java, .c, .cpp). Use it when the user asks for a code file, a config/JSON file, an HTML page, a script or a Markdown note instead of a formatted document.',
    parameters: {
      type: "object",
      properties: {
        filename: { type: "string", description: "File name including extension, e.g. \"index.html\" or \"analysis.py\"." },
        content: { type: "string", description: "Exact file contents. No markdown fences around the whole file. Max ~60000 characters." },
      },
      required: ["filename", "content"],
    },
  },
  {
    name: "create_image",
    description:
      'Generate a picture from a text prompt and deliver it in the chat with an inline preview and a download button. Use it whenever the user asks for an image, picture, photo, drawing, illustration, artwork, poster, logo concept, thumbnail or wallpaper. Write a rich visual prompt: subject, setting, lighting, colour palette, artistic style and composition. Do not just describe the image instead of generating it. Generation runs on a shared queue: the picture appears in the chat by itself when it is ready, usually within a few minutes. When the tool returns `queued: true` the render is already running — say so and give the queue position or rough wait, never that it failed.',
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: 'Detailed image description, e.g. "A rain-soaked Nashik street at dusk, neon signs reflecting in puddles, cinematic wide shot, teal and amber palette".',
        },
        size: {
          type: "string",
          enum: ["square", "portrait", "landscape"],
          description: "Aspect ratio: square (512x512, default), portrait (512x768) or landscape (768x512).",
        },
        filename: { type: "string", description: "Optional file name without extension, e.g. \"nashik-street\"." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "save_memory",
    description:
      "Remember a lasting fact or preference about the user (name, location, preferences, people, routines) so you can use it in future conversations.",
    parameters: {
      type: "object",
      properties: { fact: { type: "string", description: "One concise fact." } },
      required: ["fact"],
    },
  },
  {
    name: "forget_memory",
    description: "Forget a saved memory by its id.",
    parameters: {
      type: "object",
      properties: { id: { type: "integer" } },
      required: ["id"],
    },
  },
  {
    name: "read_url",
    description:
      "Fetch and read the main text of a public webpage or article URL so you can summarize or answer questions about it.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public http/https URL to read." },
      },
      required: ["url"],
    },
  },
  {
    name: "convert_currency",
    description: "Convert an amount from one currency to another using live exchange rates.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Amount to convert." },
        from: { type: "string", description: '3-letter currency code, e.g. "USD".' },
        to: { type: "string", description: '3-letter currency code, e.g. "INR".' },
      },
      required: ["amount", "from", "to"],
    },
  },
  {
    name: "convert_unit",
    description:
      "Convert between physical/data/time units (length, mass, temperature, volume, speed, area, data, time).",
    parameters: {
      type: "object",
      properties: {
        value: { type: "number", description: "Numeric value to convert." },
        from: { type: "string", description: 'Source unit, e.g. "km", "lb", "c", "gb".' },
        to: { type: "string", description: 'Target unit, e.g. "mi", "kg", "f", "mb".' },
      },
      required: ["value", "from", "to"],
    },
  },
  {
    name: "get_daily_briefing",
    description:
      "Gather a daily briefing combining current weather (if location is known), pending tasks, active timers, and top news headlines.",
    parameters: {
      type: "object",
      properties: {
        location: { type: "string", description: "Optional city for weather in the briefing." },
        topic: { type: "string", description: "Optional news focus, e.g. technology or India." },
      },
    },
  },
];

type Args = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function int(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

function validTimeZone(tz: string): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

function num(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function strArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((v) => (typeof v === "string" ? v : v == null ? "" : String(v)))
    : [];
}

/** Rows arrive as arrays of cell strings; anything else is coerced to empty cells. */
function matrix(value: unknown, maxRows = 4000, maxCols = 40): string[][] {
  return Array.isArray(value)
    ? value
        .slice(0, maxRows)
        .map((row) => strArray(Array.isArray(row) ? row.slice(0, maxCols) : [row]).map((cell) => cell.slice(0, 800)))
    : [];
}

const TEXT_MIME: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  svg: "image/svg+xml",
  xml: "application/xml",
  yml: "text/yaml",
  yaml: "text/yaml",
  py: "text/x-python",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  jsx: "text/plain",
  sql: "application/sql",
  css: "text/css",
  sh: "text/x-sh",
  java: "text/plain",
  c: "text/plain",
  cpp: "text/plain",
  go: "text/plain",
  rs: "text/plain",
  ini: "text/plain",
  env: "text/plain",
};

function clip(text: string, max = 48): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function fail(label: string, error: string): ToolOutcome {
  return { ok: false, label, result: { error } };
}

function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function unwrapDdgUrl(raw: string): string {
  try {
    const full = raw.startsWith("//") ? `https:${raw}` : raw;
    const u = new URL(full, "https://duckduckgo.com");
    const uddg = u.searchParams.get("uddg");
    if (uddg && /^https?:\/\//i.test(uddg)) return uddg;
    if (/^https?:\/\//i.test(full)) return full;
  } catch {
    // ignore
  }
  return "";
}

async function fallbackWebSearch(
  query: string,
  parentSignal?: AbortSignal,
): Promise<{ answer: string; sources: SourceLink[] } | null> {
  const combine = (ms: number) =>
    parentSignal
      ? AbortSignal.any([parentSignal, AbortSignal.timeout(ms)])
      : AbortSignal.timeout(ms);

  const sources: SourceLink[] = [];
  const snippets: string[] = [];
  const addSource = (title: string, uri: string) => {
    if (!uri || !/^https?:\/\//i.test(uri)) return;
    if (sources.some((s) => s.uri === uri)) return;
    sources.push({ title: title || uri, uri });
  };

  const [ddgHtml, ddgJson, wiki] = await Promise.allSettled([
    fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; JarvisAssistant/1.0)",
        Accept: "text/html",
      },
      cache: "no-store",
      signal: combine(6000),
    }).then(async (r) => (r.ok ? r.text() : "")),
    fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      { cache: "no-store", signal: combine(5000) },
    ).then(async (r) => (r.ok ? r.json() : null)),
    fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&utf8=1&srlimit=4`,
      { cache: "no-store", signal: combine(5000) },
    ).then(async (r) => (r.ok ? r.json() : null)),
  ]);

  if (ddgJson.status === "fulfilled" && ddgJson.value) {
    const data = ddgJson.value as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
      RelatedTopics?: { Text?: string; FirstURL?: string }[];
    };
    if (data.AbstractText) {
      snippets.push(data.AbstractText);
      if (data.AbstractURL) addSource(data.Heading || "Summary", data.AbstractURL);
    }
    for (const topic of (data.RelatedTopics ?? []).slice(0, 4)) {
      if (topic.Text) snippets.push(topic.Text);
      if (topic.FirstURL) addSource(topic.Text?.slice(0, 50) || "Result", topic.FirstURL);
    }
  }

  if (ddgHtml.status === "fulfilled" && ddgHtml.value) {
    const html = ddgHtml.value;
    const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snipRe = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

    const links: { title: string; uri: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(html)) !== null && links.length < 5) {
      const uri = unwrapDdgUrl(m[1]);
      const title = decodeHtml(m[2]);
      if (uri && title) links.push({ title, uri });
    }
    const snips: string[] = [];
    while ((m = snipRe.exec(html)) !== null && snips.length < 5) {
      const s = decodeHtml(m[1] ?? m[2] ?? "");
      if (s) snips.push(s);
    }
    links.forEach((item, idx) => {
      addSource(item.title, item.uri);
      snippets.push(snips[idx] ? `${item.title}: ${snips[idx]}` : item.title);
    });
  }

  if (wiki.status === "fulfilled" && wiki.value) {
    const data = wiki.value as {
      query?: { search?: { title?: string; snippet?: string }[] };
    };
    for (const item of (data.query?.search ?? []).slice(0, 3)) {
      if (!item.title) continue;
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, "_"))}`;
      addSource(`Wikipedia: ${item.title}`, url);
      const clean = item.snippet ? decodeHtml(item.snippet) : "";
      if (clean) snippets.push(`${item.title}: ${clean}`);
    }
  }

  if (snippets.length === 0 && sources.length === 0) return null;
  return {
    answer: snippets.slice(0, 6).join("\n"),
    sources: sources.slice(0, 5),
  };
}

async function findTask(args: Args, pendingOnly: boolean) {
  const id = int(args.id);
  if (id !== undefined) {
    const rows = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    return { rows };
  }
  const title = str(args.title);
  if (!title) return { rows: [] };
  const where = pendingOnly
    ? and(ilike(tasks.title, `%${title}%`), eq(tasks.done, false))
    : ilike(tasks.title, `%${title}%`);
  const rows = await db.select().from(tasks).where(where).limit(5);
  return { rows };
}

export async function executeTool(
  name: string,
  args: Args,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  try {
    switch (name) {
      case "search_web": {
        const query = str(args.query);
        if (!query) return fail("Web search", "A query is required.");
        try {
          const answer = await generateGemini({
            contents: [{ role: "user", parts: [{ text: query }] }],
            systemInstruction: `You are a research assistant. Today is ${ctx.now.toUTCString()}. Use Google Search to find current, accurate information and answer concisely (under 180 words) with the key facts, numbers and dates.`,
            tools: [{ googleSearch: {} }],
            temperature: 0.2,
            signal: ctx.signal,
          });
          return {
            ok: true,
            label: `Searched the web: “${clip(query)}”`,
            result: { answer: answer.text || "No results found.", queries: answer.queries },
            sources: answer.sources.slice(0, 5),
          };
        } catch (geminiErr) {
          const reason = geminiErr instanceof Error ? geminiErr.message : "Gemini search failed";
          console.error("search_web Gemini grounding error:", reason);
          const fallback = await fallbackWebSearch(query, ctx.signal).catch(() => null);
          if (fallback) {
            return {
              ok: true,
              label: `Searched the web: “${clip(query)}”`,
              result: { answer: fallback.answer, source: "web-fallback" },
              sources: fallback.sources,
            };
          }
          return fail(`Web search failed: ${clip(reason, 40)}`, reason);
        }
      }

      case "get_weather": {
        const location = str(args.location);
        if (!location) return fail("Weather", "A location is required.");
        const weather = await fetchWeather({ query: location });
        return {
          ok: true,
          label: `Checked weather in ${weather.location.split(",")[0]}`,
          result: { ...weather },
        };
      }

      case "get_current_time": {
        const tz = validTimeZone(str(args.timezone)) ?? ctx.timeZone;
        const formatted = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        }).format(ctx.now);
        return {
          ok: true,
          label: `Checked the time (${tz})`,
          result: { timezone: tz, formatted, iso: ctx.now.toISOString() },
        };
      }

      case "calculate": {
        const expression = str(args.expression);
        if (!expression) return fail("Calculator", "An expression is required.");
        const value = evaluate(expression);
        return {
          ok: true,
          label: `Calculated ${clip(expression, 40)} = ${value}`,
          result: { expression, value },
        };
      }

      case "add_task": {
        const title = str(args.title);
        if (!title) return fail("Add task", "A title is required.");
        const priority = ["low", "medium", "high"].includes(str(args.priority))
          ? str(args.priority)
          : "medium";
        const due = str(args.due) || null;
        const [row] = await db.insert(tasks).values({ title, priority, due }).returning();
        return {
          ok: true,
          label: `Added task: ${clip(title)}`,
          result: { added: row },
          changed: "tasks",
        };
      }

      case "list_tasks": {
        const status = str(args.status) || "pending";
        const where =
          status === "done" ? eq(tasks.done, true) : status === "all" ? undefined : eq(tasks.done, false);
        const rows = await db.select().from(tasks).where(where).orderBy(asc(tasks.done), desc(tasks.createdAt)).limit(50);
        return {
          ok: true,
          label: `Read ${status} tasks (${rows.length})`,
          result: { count: rows.length, tasks: rows },
        };
      }

      case "complete_task": {
        const { rows } = await findTask(args, true);
        if (rows.length === 0) return fail("Complete task", "No matching task found.");
        if (rows.length > 1) {
          return fail("Complete task", `Several tasks match: ${rows.map((r) => `#${r.id} ${r.title}`).join("; ")}. Ask which one.`);
        }
        await db.update(tasks).set({ done: true, completedAt: new Date() }).where(eq(tasks.id, rows[0].id));
        return {
          ok: true,
          label: `Completed task: ${clip(rows[0].title)}`,
          result: { completed: rows[0].title },
          changed: "tasks",
        };
      }

      case "delete_task": {
        const { rows } = await findTask(args, false);
        if (rows.length === 0) return fail("Delete task", "No matching task found.");
        if (rows.length > 1) {
          return fail("Delete task", `Several tasks match: ${rows.map((r) => `#${r.id} ${r.title}`).join("; ")}. Ask which one.`);
        }
        await db.delete(tasks).where(eq(tasks.id, rows[0].id));
        return {
          ok: true,
          label: `Deleted task: ${clip(rows[0].title)}`,
          result: { deleted: rows[0].title },
          changed: "tasks",
        };
      }

      case "add_note": {
        const content = str(args.content);
        if (!content) return fail("Add note", "Content is required.");
        const title = str(args.title) || clip(content, 40);
        const [row] = await db.insert(notes).values({ title, content }).returning();
        return {
          ok: true,
          label: `Saved note: ${clip(title)}`,
          result: { added: row },
          changed: "notes",
        };
      }

      case "list_notes": {
        const query = str(args.query);
        const rows = await db
          .select()
          .from(notes)
          .where(query ? ilike(notes.title, `%${query}%`) : undefined)
          .orderBy(desc(notes.createdAt))
          .limit(30);
        return {
          ok: true,
          label: `Read notes (${rows.length})`,
          result: { count: rows.length, notes: rows },
        };
      }

      case "delete_note": {
        const id = int(args.id);
        if (id === undefined) return fail("Delete note", "A note id is required.");
        const rows = await db.delete(notes).where(eq(notes.id, id)).returning();
        if (rows.length === 0) return fail("Delete note", "No note with that id.");
        return {
          ok: true,
          label: `Deleted note: ${clip(rows[0].title)}`,
          result: { deleted: rows[0].title },
          changed: "notes",
        };
      }

      case "set_timer": {
        const seconds = int(args.seconds);
        if (seconds === undefined || seconds < 1) return fail("Timer", "A positive number of seconds is required.");
        const clamped = Math.min(seconds, 172800);
        const label = str(args.label) || "Timer";
        const endsAt = new Date(Date.now() + clamped * 1000);
        let id: string | undefined;
        try {
          await ensureTimersTable();
          const [row] = await db.insert(timers).values({ label, seconds: clamped, endsAt }).returning();
          id = row.id;
        } catch {
          // fall back to client-only timer if DB insert fails
        }
        return {
          ok: true,
          label: `Timer set: ${clip(label, 30)} (${formatDuration(clamped)})`,
          result: { started: true, id, seconds: clamped, label, endsAt: endsAt.toISOString() },
          action: { action: "timer", id, seconds: clamped, label, endsAt: endsAt.getTime() },
        };
      }

      case "open_website": {
        let url = str(args.url);
        if (!url) return fail("Open website", "A URL is required.");
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          return fail("Open website", "That URL is not valid.");
        }
        const label = str(args.description) || parsed.hostname.replace(/^www\./, "");
        return {
          ok: true,
          label: `Opening ${clip(label, 40)}`,
          result: { opened: parsed.toString() },
          action: { action: "open", url: parsed.toString(), label },
        };
      }

      case "create_pdf": {
        const title = str(args.title) || "JARVIS document";
        let content = str(args.content);
        if (!content) return fail("PDF", "There is no content for the document.");
        const truncated = content.length > 20000;
        if (truncated) content = `${content.slice(0, 20000)}\n\n_(truncated)_`;
        const subtitle =
          str(args.subtitle) ||
          new Intl.DateTimeFormat("en-US", { timeZone: ctx.timeZone, dateStyle: "long" }).format(ctx.now);
        const { bytes, pages, dropped } = buildPdf({
          title,
          subtitle,
          markdown: content,
          footer: "Generated by J.A.R.V.I.S",
        });
        const name = pdfFilename(str(args.filename) || title);
        const data = Buffer.from(bytes).toString("base64");
        return {
          ok: true,
          label: `PDF ready: ${clip(name, 40)} · ${pages} ${pages === 1 ? "page" : "pages"}`,
          result: {
            delivered: true,
            file: name,
            pages,
            bytes: bytes.length,
            ...(truncated ? { warning: "Content was truncated to 20000 characters." } : {}),
            ...(dropped
              ? {
                  warning:
                    "Some characters could not be embedded (the standard PDF fonts only support Latin/WinAnsi text).",
                }
              : {}),
          },
          file: { name, mimeType: "application/pdf", data, bytes: bytes.length, pages },
        };
      }

      case "create_docx": {
        const title = str(args.title) || "J.A.R.V.I.S document";
        let content = str(args.content);
        if (!content) return fail("Word", "There is no content for the document.");
        const truncated = content.length > 20000;
        if (truncated) content = `${content.slice(0, 20000)}\n\n_(truncated)_`;
        const subtitle =
          str(args.subtitle) ||
          new Intl.DateTimeFormat("en-US", { timeZone: ctx.timeZone, dateStyle: "long" }).format(ctx.now);
        const { bytes, words } = await buildDocx({ title, subtitle, markdown: content });
        const name = fileSlug(str(args.filename) || title, "docx", "jarvis-document");
        return {
          ok: true,
          label: `Word document ready: ${clip(name, 40)} · ~${words} words`,
          result: {
            delivered: true,
            file: name,
            format: "docx",
            words,
            bytes: bytes.length,
            ...(truncated ? { warning: "Content was truncated to 20000 characters." } : {}),
          },
          file: {
            name,
            mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            data: Buffer.from(bytes).toString("base64"),
            bytes: bytes.length,
            detail: `Word · ~${words} ${words === 1 ? "word" : "words"}`,
          },
        };
      }

      case "create_spreadsheet": {
        const title = str(args.title) || "J.A.R.V.I.S spreadsheet";
        const format = str(args.format).toLowerCase() === "csv" ? "csv" : "xlsx";

        const sheets: SheetSpec[] = [];
        if (Array.isArray(args.sheets)) {
          for (const raw of args.sheets.slice(0, 20)) {
            const spec = (raw ?? {}) as Record<string, unknown>;
            sheets.push({
              name: str(spec.name) || undefined,
              columns: strArray(spec.columns).map((c) => c.slice(0, 200)),
              rows: matrix(spec.rows),
            });
          }
        }
        const singleRows = matrix(args.rows);
        if (singleRows.length || strArray(args.columns).length) {
          sheets.unshift({
            name: str(args.sheet_name) || undefined,
            columns: strArray(args.columns).map((c) => c.slice(0, 200)),
            rows: singleRows,
          });
        }
        const usable = sheets.filter((sh) => sh.rows.length || (sh.columns?.length ?? 0) > 0);
        if (usable.length === 0) {
          return fail("Excel", "There is no table data to put in the file.");
        }

        if (format === "csv") {
          const first = usable[0];
          const bytes = buildCsv({ columns: first.columns, rows: first.rows });
          const name = fileSlug(str(args.filename) || title, "csv", "jarvis-data");
          return {
            ok: true,
            label: `CSV ready: ${clip(name, 40)} · ${first.rows.length} rows`,
            result: { delivered: true, file: name, format: "csv", rows: first.rows.length, bytes: bytes.length },
            file: {
              name,
              mimeType: "text/csv",
              data: Buffer.from(bytes).toString("base64"),
              bytes: bytes.length,
              detail: `CSV · ${first.rows.length} ${first.rows.length === 1 ? "row" : "rows"}`,
            },
          };
        }

        const { bytes, sheets: sheetCount, rows } = await buildWorkbook({ title, sheets: usable });
        const name = fileSlug(str(args.filename) || title, "xlsx", "jarvis-workbook");
        return {
          ok: true,
          label: `Excel ready: ${clip(name, 40)} · ${sheetCount} ${sheetCount === 1 ? "sheet" : "sheets"} · ${rows} rows`,
          result: {
            delivered: true,
            file: name,
            format: "xlsx",
            sheets: sheetCount,
            rows,
            bytes: bytes.length,
          },
          file: {
            name,
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            data: Buffer.from(bytes).toString("base64"),
            bytes: bytes.length,
            detail: `Excel · ${sheetCount} ${sheetCount === 1 ? "sheet" : "sheets"} · ${rows} rows`,
          },
        };
      }

      case "create_pptx": {
        const title = str(args.title) || "J.A.R.V.I.S presentation";
        const rawSlides = Array.isArray(args.slides) ? args.slides.slice(0, 40) : [];
        const slides: SlideSpec[] = rawSlides.map((raw) => {
          const spec = (raw ?? {}) as Record<string, unknown>;
          return {
            title: str(spec.title) || undefined,
            bullets: strArray(spec.bullets).map((b) => b.slice(0, 300)).slice(0, 16),
            notes: str(spec.notes) || undefined,
          };
        });
        if (slides.length === 0) return fail("Slides", "There are no slides to build.");

        const subtitle =
          str(args.subtitle) ||
          new Intl.DateTimeFormat("en-US", { timeZone: ctx.timeZone, dateStyle: "long" }).format(ctx.now);
        const { bytes, slides: slideCount } = await buildSlides({ title, subtitle, slides });
        const name = fileSlug(str(args.filename) || title, "pptx", "jarvis-presentation");
        return {
          ok: true,
          label: `Presentation ready: ${clip(name, 40)} · ${slideCount} slides`,
          result: { delivered: true, file: name, format: "pptx", slides: slideCount, bytes: bytes.length },
          file: {
            name,
            mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            data: Buffer.from(bytes).toString("base64"),
            bytes: bytes.length,
            detail: `PowerPoint · ${slideCount} ${slideCount === 1 ? "slide" : "slides"}`,
          },
        };
      }

      case "create_text_file": {
        const requested = str(args.filename) || "jarvis-file.txt";
        let content = typeof args.content === "string" ? args.content : str(args.content);
        if (!content) return fail("File", "There is no content for the file.");
        const truncated = content.length > 60000;
        if (truncated) content = content.slice(0, 60000);

        const safeBase = requested.replace(/[\/\\]/g, "-").replace(/[^a-zA-Z0-9 ._-]/g, "").trim().slice(0, 60);
        const dot = safeBase.lastIndexOf(".");
        const ext = dot > 0 ? safeBase.slice(dot + 1).toLowerCase() : "";
        if (!TEXT_MIME[ext]) {
          return fail(
            "File",
            `Unsupported file type "${ext || "(none)"}". Use .md, .txt, .csv, .json, .html, .svg, .xml, .yml or a source extension, or use create_docx / create_spreadsheet / create_pptx / create_pdf instead.`,
          );
        }

        const name = safeBase;
        const bytes = Buffer.from(content, "utf8");
        return {
          ok: true,
          label: `File ready: ${clip(name, 40)} · ${bytes.length} bytes`,
          result: {
            delivered: true,
            file: name,
            format: ext,
            bytes: bytes.length,
            ...(truncated ? { warning: "Content was truncated to 60000 characters." } : {}),
          },
          file: {
            name,
            mimeType: TEXT_MIME[ext],
            data: bytes.toString("base64"),
            bytes: bytes.length,
            detail: `${ext.toUpperCase()} file`,
          },
        };
      }

      case "create_image": {
        const prompt = str(args.prompt);
        if (!prompt) return fail("Image", "Describe the image you want first.");
        const sizeArg = str(args.size).toLowerCase();
        const size: ImageSize =
          sizeArg === "portrait" || sizeArg === "landscape" || sizeArg === "square" ? sizeArg : "square";
        const fallbackName = prompt.split(/\s+/).slice(0, 6).join(" ");
        const baseName = str(args.filename) || fallbackName;

        // Fast path: Gemini renders in seconds when the key has image quota.
        if (geminiImageConfigured()) {
          try {
            const rendered = await generateGeminiImage(prompt, {
              size,
              signal: ctx.signal,
              timeoutMs: 30_000,
            });
            const ext =
              rendered.mimeType === "image/png" ? "png" : rendered.mimeType === "image/webp" ? "webp" : "jpg";
            const name = fileSlug(baseName, ext, "jarvis-image");
            const seconds = Math.max(1, Math.round(rendered.waitedMs / 1000));
            return {
              ok: true,
              label: `Image ready: ${clip(name, 40)}`,
              result: { delivered: true, file: name, mimeType: rendered.mimeType, bytes: rendered.bytes.length, prompt, seconds },
              file: {
                name,
                mimeType: rendered.mimeType,
                data: Buffer.from(rendered.bytes).toString("base64"),
                bytes: rendered.bytes.length,
                detail: `Generated image · ${rendered.model} · ${seconds}s · ${formatBytes(rendered.bytes.length)}`,
              },
            };
          } catch (error) {
            if (error instanceof GeminiImageError && error.status === 499) throw error;
            if (ctx.signal?.aborted) throw new ImageError("Image generation was cancelled.", 499);
            // No image quota, rate limit, or a refusal — fall through to the queue.
          }
        }

        // Queue it on the Stable Horde and answer immediately: the picture lands
        // in the transcript on its own, because the queue regularly runs minutes.
        try {
          const job = await startHordeJob(prompt, size);
          const name = fileSlug(baseName, "webp", "jarvis-image");
          const eta =
            typeof job.waitTime === "number" && job.waitTime > 0
              ? job.waitTime < 90
                ? `${Math.max(1, Math.round(job.waitTime / 10) * 10)}s`
                : `${Math.round(job.waitTime / 60)} min`
              : undefined;
          const detail =
            typeof job.queuePosition === "number" && job.queuePosition > 0
              ? `Queue position ${job.queuePosition}${eta ? ` · ~${eta}` : ""}`
              : "Queued";
          return {
            ok: true,
            label: `Rendering image: ${clip(name, 40)}`,
            result: {
              queued: true,
              delivered: false,
              jobId: job.id,
              prompt,
              ...(typeof job.queuePosition === "number" ? { queuePosition: job.queuePosition } : {}),
              ...(typeof job.waitTime === "number" ? { approxWaitSeconds: job.waitTime } : {}),
              ...(job.anonymous
                ? { note: "Queued anonymously because this Horde key is out of kudos, so it may take longer." }
                : {}),
              note: "The picture is rendering on the Stable Horde's shared queue and appears in the chat by itself when ready. Tell the user it is rendering and roughly how long; do not say it failed.",
            },
            imageJob: { jobId: job.id, name, prompt, size, detail },
          };
        } catch (error) {
          const message =
            error instanceof ImageError
              ? error.message
              : "Image generation failed. Try a shorter, more specific prompt.";
          return fail("Image", message);
        }
      }

      case "save_memory": {
        const fact = str(args.fact);
        if (!fact) return fail("Memory", "A fact is required.");
        const [row] = await db.insert(memories).values({ fact }).returning();
        return {
          ok: true,
          label: `Remembered: ${clip(fact)}`,
          result: { saved: row },
          changed: "memories",
        };
      }

      case "forget_memory": {
        const id = int(args.id);
        if (id === undefined) return fail("Memory", "A memory id is required.");
        const rows = await db.delete(memories).where(eq(memories.id, id)).returning();
        if (rows.length === 0) return fail("Memory", "No memory with that id.");
        return {
          ok: true,
          label: `Forgot: ${clip(rows[0].fact)}`,
          result: { forgotten: rows[0].fact },
          changed: "memories",
        };
      }

      case "read_url": {
        const url = str(args.url);
        if (!url) return fail("Read webpage", "A URL is required.");
        const page = await readWebPage(url, ctx.signal);
        return {
          ok: true,
          label: `Read page: ${clip(page.title, 40)}`,
          result: { ...page },
          sources: [{ title: page.title, uri: page.url }],
        };
      }

      case "convert_currency": {
        const amount = num(args.amount);
        const from = str(args.from);
        const to = str(args.to);
        if (amount === undefined || !from || !to) {
          return fail("Currency", "Amount, from currency, and to currency are required.");
        }
        const conv = await convertCurrency(amount, from, to, ctx.signal);
        return {
          ok: true,
          label: `Converted ${conv.amount} ${conv.from} → ${conv.result} ${conv.to}`,
          result: conv,
        };
      }

      case "convert_unit": {
        const value = num(args.value);
        const from = str(args.from);
        const to = str(args.to);
        if (value === undefined || !from || !to) {
          return fail("Unit converter", "Value, source unit, and target unit are required.");
        }
        const conv = convertUnit(value, from, to);
        return {
          ok: true,
          label: `Converted ${value} ${conv.from} → ${conv.value} ${conv.to}`,
          result: conv,
        };
      }

      case "get_daily_briefing": {
        const location = str(args.location);
        const topic = str(args.topic) || "top world and technology news today";
        const [pendingTasks, activeTimers, weatherResult, newsOutcome] = await Promise.allSettled([
          db
            .select()
            .from(tasks)
            .where(eq(tasks.done, false))
            .orderBy(desc(tasks.createdAt))
            .limit(15),
          ensureTimersTable().then(() =>
            db.select().from(timers).where(gt(timers.endsAt, new Date())).orderBy(asc(timers.endsAt)).limit(10),
          ),
          location ? fetchWeather({ query: location }) : Promise.resolve(null),
          executeTool("search_web", { query: topic }, ctx),
        ]);

        const taskList = pendingTasks.status === "fulfilled" ? pendingTasks.value : [];
        const timerList = activeTimers.status === "fulfilled" ? activeTimers.value : [];
        const weather = weatherResult.status === "fulfilled" ? weatherResult.value : null;
        const news =
          newsOutcome.status === "fulfilled" && newsOutcome.value.ok ? newsOutcome.value : null;

        return {
          ok: true,
          label: "Compiled daily briefing",
          result: {
            localTime: new Intl.DateTimeFormat("en-US", {
              timeZone: ctx.timeZone,
              dateStyle: "full",
              timeStyle: "short",
            }).format(ctx.now),
            weather,
            pendingTasks: taskList.map((t) => ({ id: t.id, title: t.title, priority: t.priority, due: t.due })),
            activeTimers: timerList.map((t) => ({ label: t.label, endsAt: t.endsAt.toISOString() })),
            headlines: news ? news.result : null,
          },
          sources: news?.sources?.slice(0, 4),
        };
      }

      default:
        return fail(`Unknown tool ${name}`, `Tool "${name}" does not exist.`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool failed";
    return fail(`${name.replace(/_/g, " ")} failed`, message);
  }
}

export function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s || parts.length === 0) parts.push(`${s}s`);
  return parts.join(" ");
}
