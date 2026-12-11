"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeftRight,
  Brain,
  Calculator,
  Check,
  CloudSun,
  Clock,
  Copy,
  ExternalLink,
  FileCode,
  FileDown,
  FileJson,
  FileSpreadsheet,
  FileText,
  Presentation,
  Globe,
  Image as ImageIcon,
  ListTodo,
  Mic,
  Newspaper,
  StickyNote,
  Timer,
  TriangleAlert,
  Volume2,
  Wrench,
} from "lucide-react";
import { formatBytes } from "@/lib/filenames";
import type { ChatMessage, GeneratedFile, ImageJob, ToolChip } from "@/lib/types";

const SUGGESTIONS = [
  "Give me my daily briefing",
  "What's the weather in Tokyo right now?",
  "Convert 250 USD to INR",
  "Add a task: call the dentist tomorrow",
  "Set a timer for 10 minutes",
  "Give me the latest news about AI",
  "Draw a cyberpunk cat astronaut, neon lighting",
  "Make a 6-slide deck on renewable energy",
  "Open YouTube and search for lo-fi music",
  "Translate “good morning, how are you?” to Hindi, Spanish and French",
];

function toolIcon(name: string) {
  const cls = "h-3 w-3 shrink-0";
  switch (name) {
    case "search_web":
    case "read_url":
      return <Globe className={cls} />;
    case "get_weather":
      return <CloudSun className={cls} />;
    case "get_current_time":
      return <Clock className={cls} />;
    case "calculate":
      return <Calculator className={cls} />;
    case "convert_currency":
    case "convert_unit":
      return <ArrowLeftRight className={cls} />;
    case "get_daily_briefing":
      return <Newspaper className={cls} />;
    case "add_task":
    case "list_tasks":
    case "complete_task":
    case "delete_task":
      return <ListTodo className={cls} />;
    case "add_note":
    case "list_notes":
    case "delete_note":
      return <StickyNote className={cls} />;
    case "set_timer":
      return <Timer className={cls} />;
    case "open_website":
      return <ExternalLink className={cls} />;
    case "create_image":
      return <ImageIcon className={cls} />;
    case "create_docx":
    case "create_spreadsheet":
    case "create_pptx":
    case "create_text_file":
    case "create_pdf":
      return <FileDown className={cls} />;
    case "save_memory":
    case "forget_memory":
      return <Brain className={cls} />;
    default:
      return <Wrench className={cls} />;
  }
}

function ToolPill({ chip }: { chip: ToolChip }) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${
        chip.ok
          ? "border-cyan-400/25 bg-cyan-400/10 text-cyan-100/90"
          : "border-red-400/30 bg-red-400/10 text-red-200"
      }`}
    >
      {toolIcon(chip.name)}
      <span className="truncate">{chip.label}</span>
      {chip.ok ? <Check className="h-3 w-3 shrink-0 text-emerald-300" /> : <TriangleAlert className="h-3 w-3 shrink-0" />}
    </span>
  );
}

/** Label + icon for a generated file, derived from its MIME type. */
function fileKind(file: GeneratedFile): { label: string; Icon: typeof FileText } {
  const mime = file.mimeType;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (mime === "application/pdf") return { label: "PDF", Icon: FileText };
  if (mime.includes("wordprocessingml")) return { label: "Word", Icon: FileText };
  if (mime.includes("spreadsheetml") || mime === "text/csv") return { label: "Excel", Icon: FileSpreadsheet };
  if (mime.includes("presentationml")) return { label: "PowerPoint", Icon: Presentation };
  if (mime === "application/json" || ext === "json") return { label: "JSON", Icon: FileJson };
  if (mime.startsWith("image/")) return { label: "Image", Icon: ImageIcon };
  if (ext === "md" || ext === "markdown") return { label: "Markdown", Icon: FileText };
  if (["html", "htm", "xml", "svg"].includes(ext)) return { label: ext.toUpperCase(), Icon: FileCode };
  if (["py", "js", "mjs", "ts", "tsx", "jsx", "sql", "css", "sh", "java", "c", "cpp", "go", "rs"].includes(ext))
    return { label: `${ext.toUpperCase()} file`, Icon: FileCode };
  return { label: ext ? ext.toUpperCase() : "File", Icon: FileText };
}

/** A generated document the user can download straight from the chat. */
function FileCard({ file }: { file: GeneratedFile }) {
  const href = `data:${file.mimeType};base64,${file.data}`;
  const { label, Icon } = fileKind(file);
  const pages = file.pages ? ` · ${file.pages} ${file.pages === 1 ? "page" : "pages"}` : "";
  const isImage = file.mimeType.startsWith("image/");
  return (
    <div className="mt-2 space-y-2">
      {isImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={href}
          alt={file.name.replace(/\.[a-z0-9]+$/i, "").replace(/-/g, " ")}
          className="max-h-80 w-full rounded-xl border border-cyan-400/25 bg-black/40 object-contain"
        />
      )}
      <a
        href={href}
        download={file.name}
        className="flex items-center gap-3 rounded-xl border border-cyan-400/30 bg-cyan-400/5 px-3 py-2.5 transition hover:border-cyan-300/50 hover:bg-cyan-400/10"
        title={`Download ${file.name}`}
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-cyan-400/30 bg-cyan-400/10 text-cyan-200">
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-cyan-50">{file.name}</span>
          <span className="block truncate text-[11px] text-cyan-200/60">
            {file.detail ?? `${label}${pages}`} · {formatBytes(file.bytes)}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/15 px-3 py-1.5 text-xs font-medium text-cyan-100">
          <FileDown className="h-3.5 w-3.5" />
          Download
        </span>
      </a>
    </div>
  );
}

type JobState = {
  status: "queued" | "done" | "faulted" | "gone" | "error";
  queuePosition?: number;
  waitTime?: number;
  message?: string;
  file?: { name?: string; data: string; mimeType: string; bytes: number; model?: string };
};

function queueLine(job: ImageJob, state: JobState): string {
  if (typeof state.queuePosition === "number" && state.queuePosition > 0) {
    const wait =
      typeof state.waitTime === "number" && state.waitTime > 0
        ? state.waitTime < 90
          ? `~${Math.max(10, Math.round(state.waitTime / 10) * 10)}s`
          : `~${Math.round(state.waitTime / 60)} min`
        : undefined;
    return `Queue position ${state.queuePosition}${wait ? ` · ${wait}` : ""}`;
  }
  return job.detail ? `Rendering · ${job.detail}` : "Rendering on the shared queue";
}

/**
 * A picture that is still being rendered on the Stable Horde. Polls until it
 * lands, then renders exactly the same card a finished file would.
 */
function ImageJobCard({ job }: { job: ImageJob }) {
  const [state, setState] = useState<JobState>({ status: "queued" });
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);

  useEffect(() => {
    startedAt.current = Date.now();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const res = await fetch(`/api/image/${job.jobId}?name=${encodeURIComponent(job.name)}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as JobState;
        if (cancelled) return;
        if (data?.status) setState(data);
        if (["done", "faulted", "gone", "error"].includes(data?.status ?? "")) return;
      } catch {
        // Network hiccup: keep the card and try again.
      }
      if (!cancelled) timer = setTimeout(poll, 6000);
    };

    void poll();
    const clock = setInterval(
      () => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)),
      1000,
    );
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      clearInterval(clock);
    };
  }, [job.jobId, job.name]);

  if (state.status === "done" && state.file) {
    const file: GeneratedFile = {
      name: state.file.name || job.name,
      mimeType: state.file.mimeType,
      data: state.file.data,
      bytes: state.file.bytes,
      detail: `Generated image${state.file.model ? ` · ${state.file.model}` : ""} · ${Math.max(1, elapsed)}s`,
    };
    return <FileCard file={file} />;
  }

  if (state.status === "faulted" || state.status === "gone" || state.status === "error") {
    return (
      <div className="mt-2 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{state.message ?? "That render did not come back. Try asking again."}</span>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-xl border border-cyan-400/25 bg-cyan-400/5 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-cyan-400/30 bg-cyan-400/10 text-cyan-200">
          <span className="typing-dot" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-cyan-50">{job.name}</span>
          <span className="block truncate text-[11px] text-cyan-200/60">{queueLine(job, state)}</span>
        </span>
        <span className="shrink-0 font-hud text-[11px] tabular-nums text-cyan-300/70">
          {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`}
        </span>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-cyan-200/45">
        The picture appears here by itself when the queue reaches it — no need to resend.
      </p>
    </div>
  );
}

function hostname(uri: string, fallback: string): string {
  try {
    const host = new URL(uri).hostname.replace(/^www\./, "");
    return host.includes("vertexaisearch") ? fallback : host;
  } catch {
    return fallback;
  }
}

function Bubble({
  message,
  onReplay,
}: {
  message: ChatMessage;
  onReplay: (message: ChatMessage) => void;
}) {
  const [copied, setCopied] = useState(false);

  if (message.role === "user") {
    return (
      <div className="fade-up flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-md border border-cyan-400/30 bg-cyan-500/15 px-4 py-2.5 text-[0.95rem] text-cyan-50 shadow-[0_0_30px_rgba(34,211,238,0.06)] sm:max-w-[75%]">
          {message.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={message.image} alt="Attachment" className="mb-2 max-h-52 rounded-lg border border-cyan-400/20 object-cover" />
          )}
          {message.attachment && (
            <p className="mb-1.5 inline-flex items-center gap-1.5 rounded-md border border-cyan-400/25 bg-black/25 px-2 py-1 text-xs text-cyan-200">
              <FileText className="h-3.5 w-3.5" />
              {message.attachment.name}
            </p>
          )}
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
          {message.viaVoice && (
            <p className="mt-1 flex items-center gap-1 text-[10px] uppercase tracking-widest text-cyan-300/60">
              <Mic className="h-3 w-3" /> voice
            </p>
          )}
        </div>
      </div>
    );
  }

  const showDots = message.pending && !message.content;

  return (
    <div className="fade-up flex gap-3">
      <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-cyan-400/40 bg-cyan-400/10 font-hud text-[11px] font-bold text-cyan-200 shadow-[0_0_14px_rgba(34,211,238,0.3)]">
        J
      </div>
      <div className="min-w-0 max-w-[92%] sm:max-w-[80%]">
        {message.tools && message.tools.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {message.tools.map((chip, i) => (
              <ToolPill key={`${chip.name}-${i}`} chip={chip} />
            ))}
          </div>
        )}

        {(message.content || showDots) && (
          <div className="hud-panel rounded-2xl rounded-tl-md px-4 py-3">
            {showDots ? (
              <div className="flex items-center gap-1.5 py-1" aria-label="JARVIS is thinking">
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="typing-dot" />
              </div>
            ) : (
              <div className="md">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    a: ({ href, children }) => (
                      <a href={href} target="_blank" rel="noreferrer noopener">
                        {children}
                      </a>
                    ),
                  }}
                >
                  {message.content}
                </ReactMarkdown>
              </div>
            )}
          </div>
        )}

        {message.imageJobs && message.imageJobs.length > 0 && (
          <div className="space-y-1">
            {message.imageJobs.map((job) => (
              <ImageJobCard key={job.jobId} job={job} />
            ))}
          </div>
        )}

        {message.files && message.files.length > 0 && (
          <div className="space-y-1">
            {message.files.map((file) => (
              <FileCard key={`${file.name}-${file.bytes}`} file={file} />
            ))}
          </div>
        )}

        {message.error && (
          <div className="mt-2 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{message.error}</span>
          </div>
        )}

        {message.sources && message.sources.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {message.sources.map((s) => (
              <a
                key={s.uri}
                href={s.uri}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex max-w-[200px] items-center gap-1 rounded-full border border-cyan-400/20 bg-black/30 px-2.5 py-1 text-[11px] text-cyan-200/80 transition hover:border-cyan-300/60 hover:text-cyan-100"
                title={s.title}
              >
                <Globe className="h-3 w-3 shrink-0" />
                <span className="truncate">{hostname(s.uri, s.title)}</span>
              </a>
            ))}
          </div>
        )}

        {message.content && !message.pending && (
          <div className="mt-1.5 flex gap-1 text-cyan-200/50">
            <button
              type="button"
              onClick={() => onReplay(message)}
              className="rounded-md p-1.5 transition hover:bg-cyan-400/10 hover:text-cyan-100"
              aria-label="Read aloud"
              title="Read aloud"
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(message.content).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                });
              }}
              className="rounded-md p-1.5 transition hover:bg-cyan-400/10 hover:text-cyan-100"
              aria-label="Copy"
              title="Copy"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

type Props = {
  messages: ChatMessage[];
  address: string;
  disabled: boolean;
  onSuggest: (text: string) => void;
  onReplay: (message: ChatMessage) => void;
};

export function ChatLog({ messages, address, disabled, onSuggest, onReplay }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-start overflow-y-auto px-4 pb-4">
        <p className="mt-2 text-center text-sm text-cyan-100/70">
          At your service, {address}. Speak, type, or tap a suggestion.
        </p>
        <div className="mt-4 grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={disabled}
              onClick={() => onSuggest(s)}
              className="hud-panel rounded-xl px-3.5 py-2.5 text-left text-sm text-cyan-50/90 transition hover:border-cyan-300/50 hover:bg-cyan-400/10 disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
      }}
      className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-4 pt-1 sm:px-5"
    >
      {messages.map((m) => (
        <Bubble key={m.id} message={m} onReplay={onReplay} />
      ))}
    </div>
  );
}
