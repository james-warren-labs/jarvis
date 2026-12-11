import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  conversations,
  memories,
  messages,
  type ImageJob,
  type MessageMeta,
  type SourceLink,
  type ToolChip,
} from "@/db/schema";
import {
  GeminiError,
  getApiKey,
  streamGemini,
  type GeminiContent,
  type GeminiPart,
} from "@/lib/gemini";
import { buildSystemPrompt } from "@/lib/prompt";
import { executeTool, FUNCTION_DECLARATIONS } from "@/lib/tools";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

type ChatBody = {
  message?: string;
  conversationId?: string | null;
  image?: { mimeType?: string; data?: string } | null;
  attachment?: {
    name?: string;
    mimeType?: string;
    data?: string;
    text?: string;
  } | null;
  context?: {
    timeZone?: string;
    lang?: string;
    address?: string;
    viaVoice?: boolean;
  };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ROUNDS = 6;
const HISTORY_LIMIT = 30;

function safeTimeZone(tz: string | undefined): string {
  if (tz) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    } catch {
      // fall through
    }
  }
  return "UTC";
}

export async function POST(req: Request) {
  let body: ChatBody;
  try {
    body = (await req.json()) as ChatBody;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const text = (body.message ?? "").trim().slice(0, 8000);
  const image =
    body.image?.data && body.image.mimeType?.startsWith("image/")
      ? { mimeType: body.image.mimeType, data: body.image.data }
      : null;

  const att = body.attachment;
  const attName = (att?.name ?? "file").slice(0, 120);
  const binaryAttachment =
    att?.data &&
    att?.mimeType &&
    (att.mimeType === "application/pdf" || att.mimeType.startsWith("audio/"))
      ? { mimeType: att.mimeType, data: att.data }
      : null;
  const textAttachment =
    att?.text && att.text.trim().length > 0 ? att.text.slice(0, 30000) : null;

  if (!text && !image && !binaryAttachment && !textAttachment) {
    return Response.json({ error: "Say something first." }, { status: 400 });
  }

  if (!getApiKey()) {
    return Response.json(
      {
        error:
          "GEMINI_API_KEY is not configured. Add it to your environment variables and restart the app.",
      },
      { status: 500 },
    );
  }

  const ctx = body.context ?? {};
  const timeZone = safeTimeZone(ctx.timeZone);
  const viaVoice = Boolean(ctx.viaVoice);

  // ---- Conversation + history -------------------------------------------------
  let conversationId: string;
  let history: GeminiContent[] = [];

  try {
    const existing =
      body.conversationId && UUID_RE.test(body.conversationId)
        ? (
            await db
              .select({ id: conversations.id })
              .from(conversations)
              .where(eq(conversations.id, body.conversationId))
              .limit(1)
          )[0]
        : undefined;

    if (existing) {
      conversationId = existing.id;
      const rows = await db
        .select({ role: messages.role, content: messages.content })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt), desc(messages.id))
        .limit(HISTORY_LIMIT);
      history = rows
        .reverse()
        .filter((r) => r.content.trim().length > 0)
        .map((r) => ({
          role: r.role === "assistant" ? ("model" as const) : ("user" as const),
          parts: [{ text: r.content }],
        }));
      while (history.length && history[0].role !== "user") history.shift();
    } else {
      const title = text
        ? text.length > 60
          ? `${text.slice(0, 59)}…`
          : text
        : image
          ? "Image question"
          : `File: ${attName.slice(0, 50)}`;
      const [created] = await db.insert(conversations).values({ title }).returning();
      conversationId = created.id;
    }

    await db.insert(messages).values({
      conversationId,
      role: "user",
      content: text || (image ? "(image)" : `(attached: ${attName})`),
      meta: {
        viaVoice,
        hadImage: Boolean(image),
        hadAttachment: Boolean(binaryAttachment || textAttachment),
      },
    });
  } catch (error) {
    console.error("chat: database error", error);
    return Response.json({ error: "Database error while saving your message." }, { status: 500 });
  }

  const memoryRows = await db
    .select({ id: memories.id, fact: memories.fact })
    .from(memories)
    .orderBy(desc(memories.createdAt))
    .limit(60)
    .catch(() => []);

  const now = new Date();
  const systemInstruction = buildSystemPrompt({
    now,
    timeZone,
    lang: ctx.lang || "en-US",
    address: (ctx.address || "sir").slice(0, 30),
    viaVoice,
    memories: memoryRows,
  });

  const userParts: GeminiPart[] = [];
  if (image) userParts.push({ inlineData: image });
  if (binaryAttachment) userParts.push({ inlineData: binaryAttachment });
  const defaultPrompt = image
    ? "Describe this image and tell me what's important about it."
    : binaryAttachment?.mimeType.startsWith("audio/")
      ? "Transcribe this voice recording cleanly and respond to or summarize what was said."
      : "Summarize this file and highlight the key points.";
  const promptBody = textAttachment
    ? `[Attached file: ${attName}]\n${textAttachment}\n\n${text || "Summarize this file and highlight the key points."}`
    : text || defaultPrompt;
  userParts.push({ text: promptBody });
  const contents: GeminiContent[] = [...history, { role: "user", parts: userParts }];

  // ---- Streaming response -----------------------------------------------------
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // client disconnected
        }
      };

      let fullText = "";
      const chips: ToolChip[] = [];
      const sources: SourceLink[] = [];
      const imageJobs: ImageJob[] = [];

      send({ type: "meta", conversationId });

      // Long tools (a Horde image takes 30-90s) must never leave the stream
      // silent: proxies and some browsers drop a response body that sends
      // nothing for a minute, which looks exactly like "it just stopped".
      const keepalive = setInterval(() => send({ type: "keepalive" }), 10_000);

      try {
        for (let round = 0; round < MAX_ROUNDS; round += 1) {
          let parts: GeminiPart[] = [];
          let blockReason: string | undefined;
          let finishReason: string | undefined;
          let startedText = false;

          for await (const ev of streamGemini({
            contents,
            systemInstruction,
            tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
            signal: req.signal,
          })) {
            if (ev.kind === "text") {
              let delta = ev.text;
              if (!startedText) {
                startedText = true;
                if (fullText && !/\s$/.test(fullText) && !/^\s/.test(delta)) delta = ` ${delta}`;
              }
              fullText += delta;
              send({ type: "text", text: delta });
            } else {
              parts = ev.parts;
              blockReason = ev.blockReason;
              finishReason = ev.finishReason;
            }
          }

          const calls = parts.filter((p) => p.functionCall);
          if (calls.length === 0) {
            if (!fullText.trim()) {
              const blocked =
                blockReason || (finishReason && !["STOP", "MAX_TOKENS"].includes(finishReason));
              const message = blocked
                ? "Gemini declined to answer that request."
                : "I'm afraid I came up empty on that one. Could you rephrase?";
              if (blocked) {
                send({ type: "error", message });
              } else {
                fullText = message;
                send({ type: "text", text: message });
              }
            }
            break;
          }

          contents.push({ role: "model", parts });

          const responseParts: GeminiPart[] = [];
          for (const part of calls) {
            const call = part.functionCall!;
            const outcome = await executeTool(call.name, call.args ?? {}, {
              now: new Date(),
              timeZone,
              signal: req.signal,
            });

            const chip: ToolChip = { name: call.name, label: outcome.label, ok: outcome.ok };
            chips.push(chip);
            send({ type: "tool", ...chip });

            if (outcome.file) send({ type: "file", ...outcome.file });
            if (outcome.imageJob) {
              imageJobs.push(outcome.imageJob);
              send({ type: "imageJob", job: outcome.imageJob });
            }
            if (outcome.action) send({ type: "action", ...outcome.action });
            if (outcome.changed) send({ type: "changed", scope: outcome.changed });
            if (outcome.sources?.length) {
              for (const s of outcome.sources) {
                if (!sources.some((x) => x.uri === s.uri)) sources.push(s);
              }
              send({ type: "sources", sources });
            }

            responseParts.push({
              functionResponse: {
                name: call.name,
                response: outcome.result,
                ...(call.id ? { id: call.id } : {}),
              },
            });
          }
          contents.push({ role: "user", parts: responseParts });
        }
      } catch (error) {
        if (!req.signal.aborted) {
          const message =
            error instanceof GeminiError
              ? error.message
              : error instanceof Error
                ? error.message
                : "Something went wrong.";
          console.error("chat: stream error", error);
          send({ type: "error", message });
        }
      } finally {
        clearInterval(keepalive);
        try {
          if (fullText.trim() || chips.length || imageJobs.length) {
            const meta: MessageMeta = {
              ...(chips.length ? { tools: chips } : {}),
              ...(sources.length ? { sources } : {}),
              // Kept in the database so the render card can resume after a reload.
              ...(imageJobs.length ? { imageJobs } : {}),
            };
            await db.insert(messages).values({
              conversationId,
              role: "assistant",
              content: fullText.trim() || "(done)",
              meta,
            });
          }
          await db
            .update(conversations)
            .set({ updatedAt: new Date() })
            .where(eq(conversations.id, conversationId));
        } catch (error) {
          console.error("chat: failed to persist reply", error);
        }
        send({ type: "done" });
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
