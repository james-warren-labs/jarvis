import { and, asc, desc, eq, gt, ilike } from "drizzle-orm";
import { db, ensureTimersTable } from "@/db";
import { memories, notes, tasks, timers, type SourceLink } from "@/db/schema";
import { evaluate } from "@/lib/calc";
import { convertCurrency, convertUnit } from "@/lib/convert";
import { DEVICE_ACTION_KINDS, planDeviceAction, type DeviceAction } from "@/lib/device";
import { generateGemini } from "@/lib/gemini";
import { fetchWeather } from "@/lib/weather";
import { readWebPage } from "@/lib/webReader";

export type ClientAction =
  | { action: "timer"; id?: string; seconds: number; label: string; endsAt?: number }
  | { action: "open"; url: string; label: string }
  | { action: "device"; device: DeviceAction };

export type ToolContext = {
  now: Date;
  timeZone: string;
  signal?: AbortSignal;
};

export type ToolOutcome = {
  ok: boolean;
  label: string;
  result: Record<string, unknown>;
  action?: ClientAction;
  changed?: "tasks" | "notes" | "memories";
  sources?: SourceLink[];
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
    name: "device_action",
    description:
      "Control the user's phone (Android or iPhone) from the browser: dial a number, draft an SMS, open a WhatsApp chat, compose an email, launch an installed app, create a system alarm in the Clock app, start Google Maps navigation, open Android settings or the camera, or hand text to the share sheet. Use this whenever the user wants something done ON their phone rather than on the web. The phone only runs the action when the user taps the card, so tell them to tap it.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: DEVICE_ACTION_KINDS,
          description: "Which phone action to prepare.",
        },
        number: {
          type: "string",
          description: "Phone number with country code for call, sms or whatsapp, e.g. +919876543210.",
        },
        message: { type: "string", description: "SMS / WhatsApp / email body." },
        app: {
          type: "string",
          description: 'App to launch, e.g. "WhatsApp", "Instagram", "Settings", "PhonePe", or a package id like com.whatsapp.',
        },
        to: { type: "string", description: "Email recipient address." },
        subject: { type: "string", description: "Email subject." },
        text: { type: "string", description: "Text to share, or a place description." },
        destination: { type: "string", description: "Place or address for navigation." },
        hour: { type: "integer", description: "Alarm hour on a 24-hour clock (0-23)." },
        minutes: { type: "integer", description: "Alarm minutes (0-59)." },
        label: { type: "string", description: "Short caption: alarm reason, place name, app name." },
      },
      required: ["action"],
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

      case "device_action": {
        const plan = planDeviceAction({
          action: str(args.action),
          number: str(args.number),
          message: str(args.message),
          app: str(args.app),
          to: str(args.to),
          subject: str(args.subject),
          text: str(args.text),
          destination: str(args.destination),
          hour: int(args.hour),
          minutes: int(args.minutes),
          label: str(args.label),
        });
        if (!plan.device) return fail("Phone action", plan.error ?? "That phone action is not supported.");
        return {
          ok: true,
          label: `${plan.device.title}`,
          result: {
            ready: true,
            action: plan.device.kind,
            title: plan.device.title,
            note: "A tap-to-run card is now visible in the chat. It runs on the user's phone when they tap it.",
          },
          action: { action: "device", device: plan.device },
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
