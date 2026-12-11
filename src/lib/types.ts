import type { ImageJob, SourceLink, ToolChip } from "@/db/schema";

export type { ImageJob, SourceLink, ToolChip };

export type GeneratedFile = {
  name: string;
  mimeType: string;
  data: string;
  bytes: number;
  pages?: number;
  /** Short summary under the name, e.g. "Excel · 2 sheets · 18 rows". */
  detail?: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: ToolChip[];
  sources?: SourceLink[];
  /** Files JARVIS generated and delivered in this session (not persisted). */
  files?: GeneratedFile[];
  /** Pictures still being rendered on the Horde; the card resolves itself. */
  imageJobs?: ImageJob[];
  /** data URL of an image the user attached (session only) */
  image?: string;
  /** non-image attachment badge (session only) */
  attachment?: { name: string; kind: "pdf" | "text" | "audio" };
  viaVoice?: boolean;
  error?: string;
  pending?: boolean;
};

export type VoiceMode = "auto" | "always" | "off";
export type ListenMode = "tap" | "live" | "wake";
export type TtsEngine = "browser" | "neural";

export type Settings = {
  /** auto = speak only when you spoke, always = speak every reply, off = silent */
  voiceMode: VoiceMode;
  /** tap = one utterance per tap, live = continuous conversation, wake = say "Jarvis" */
  listenMode: ListenMode;
  /** browser = Web Speech API, neural = Gemini TTS with browser fallback */
  ttsEngine: TtsEngine;
  lang: string;
  voiceURI: string;
  rate: number;
  pitch: number;
  address: string;
};

export const DEFAULT_SETTINGS: Settings = {
  voiceMode: "auto",
  listenMode: "tap",
  ttsEngine: "browser",
  lang: "en-US",
  voiceURI: "",
  rate: 1,
  pitch: 0.95,
  address: "sir",
};

export type TaskItem = {
  id: number;
  title: string;
  done: boolean;
  priority: string;
  due: string | null;
  createdAt: string;
};

export type NoteItem = {
  id: number;
  title: string;
  content: string;
  createdAt: string;
};

export type MemoryItem = {
  id: number;
  fact: string;
  createdAt: string;
};

export type ConversationItem = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type TimerItem = {
  id: string;
  label: string;
  seconds: number;
  endsAt: number;
};

export type DataScope = "tasks" | "notes" | "memories";

/** Events streamed from /api/chat (newline-delimited JSON). */
export type ChatEvent =
  | { type: "meta"; conversationId: string }
  | { type: "text"; text: string }
  | ({ type: "tool" } & ToolChip)
  | { type: "action"; action: "timer"; id?: string; seconds: number; label: string; endsAt?: number }
  | { type: "action"; action: "open"; url: string; label: string }
  | {
      type: "file";
      name: string;
      mimeType: string;
      data: string;
      bytes: number;
      pages?: number;
      detail?: string;
    }
  | { type: "imageJob"; job: ImageJob }
  | { type: "keepalive" }
  | { type: "changed"; scope: DataScope }
  | { type: "sources"; sources: SourceLink[] }
  | { type: "error"; message: string }
  | { type: "done" };
