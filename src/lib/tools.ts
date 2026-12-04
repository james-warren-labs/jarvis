import { and, asc, desc, eq, ilike } from "drizzle-orm";
import { db } from "@/db";
import { memories, notes, tasks, type SourceLink } from "@/db/schema";
import { evaluate } from "@/lib/calc";
import { generateGemini } from "@/lib/gemini";
import { fetchWeather } from "@/lib/weather";

export type ClientAction =
  | { action: "timer"; seconds: number; label: string }
  | { action: "open"; url: string; label: string };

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

function clip(text: string, max = 48): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function fail(label: string, error: string): ToolOutcome {
  return { ok: false, label, result: { error } };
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
        return {
          ok: true,
          label: `Timer set: ${clip(label, 30)} (${formatDuration(clamped)})`,
          result: { started: true, seconds: clamped, label },
          action: { action: "timer", seconds: clamped, label },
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
