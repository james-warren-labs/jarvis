"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlarmClock,
  ArrowLeftRight,
  Brain,
  Calculator,
  Camera,
  Check,
  CloudSun,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  ListTodo,
  Mail,
  MessageSquare,
  Mic,
  Navigation,
  Newspaper,
  Phone,
  Settings,
  Share2,
  Smartphone,
  StickyNote,
  Timer,
  TriangleAlert,
  Volume2,
  Wrench,
} from "lucide-react";
import type { ChatMessage, DeviceAction, ToolChip } from "@/lib/types";

const SUGGESTIONS = [
  "Give me my daily briefing",
  "What's the weather in Tokyo right now?",
  "Convert 250 USD to INR",
  "Add a task: call the dentist tomorrow",
  "Set a timer for 10 minutes",
  "Give me the latest news about AI",
  "Open YouTube and search for lo-fi music",
  "Set an alarm for 6:30 am",
  "Navigate to the nearest petrol pump",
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
    case "device_action":
      return <Smartphone className={cls} />;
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

function deviceMeta(kind: DeviceAction["kind"]) {
  const cls = "h-4 w-4";
  switch (kind) {
    case "call":
      return { icon: <Phone className={cls} />, cta: "Dial" };
    case "sms":
      return { icon: <MessageSquare className={cls} />, cta: "Open SMS" };
    case "whatsapp":
      return { icon: <MessageSquare className={cls} />, cta: "Open WhatsApp" };
    case "email":
      return { icon: <Mail className={cls} />, cta: "Compose" };
    case "open_app":
      return { icon: <Smartphone className={cls} />, cta: "Open app" };
    case "alarm":
      return { icon: <AlarmClock className={cls} />, cta: "Set alarm" };
    case "navigate":
      return { icon: <Navigation className={cls} />, cta: "Navigate" };
    case "settings":
      return { icon: <Settings className={cls} />, cta: "Open settings" };
    case "camera":
      return { icon: <Camera className={cls} />, cta: "Open camera" };
    case "share":
      return { icon: <Share2 className={cls} />, cta: "Share" };
  }
}

/**
 * One-tap card that hands the action to the phone's OS. Browsers only honour
 * tel:/sms:/intent: schemes from a user gesture, hence the explicit button.
 */
function DeviceCard({ device }: { device: DeviceAction }) {
  const [done, setDone] = useState(false);
  const meta = deviceMeta(device.kind);

  const run = async () => {
    if (device.kind === "share") {
      const text = device.text ?? "";
      try {
        if (navigator.share) await navigator.share({ text });
        else await navigator.clipboard?.writeText(text);
        setDone(true);
      } catch {
        // user dismissed the share sheet
      }
      return;
    }
    if (!device.url) return;
    setDone(true);
    window.location.href = device.url;
  };

  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl border border-cyan-400/30 bg-cyan-400/5 px-3 py-2.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-cyan-400/30 bg-cyan-400/10 text-cyan-200">
        {meta.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-cyan-50">{device.title}</p>
        <p className="truncate text-[11px] text-cyan-200/60">
          {device.detail ?? "Tap to run on your phone"}
          {device.androidOnly ? " · Android" : ""}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void run()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/15 px-3 py-1.5 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/25"
      >
        {done ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <ExternalLink className="h-3.5 w-3.5" />}
        {done ? "Sent" : meta.cta}
      </button>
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

        {message.devices && message.devices.length > 0 && (
          <div className="space-y-1">
            {message.devices.map((device, i) => (
              <DeviceCard key={`${device.kind}-${i}`} device={device} />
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
