"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Brain,
  ExternalLink,
  Ear,
  History as HistoryIcon,
  ListTodo,
  Lock as LockIcon,
  Mic,
  Newspaper,
  PanelRight,
  Settings as SettingsIcon,
  StickyNote,
  Timer,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useSettings } from "@/hooks/useSettings";
import { useTimers } from "@/hooks/useTimers";
import { MODEL_LABEL } from "@/lib/brand";
import { Recognizer, recognitionSupported } from "@/lib/recognizer";
import { Speaker, SpeechChunker, chime, speechSupported } from "@/lib/speech";
import type {
  ChatEvent,
  ChatMessage,
  DataScope,
  ImageJob,
  ListenMode,
  TimerItem,
  ToolChip,
  SourceLink,
} from "@/lib/types";
import { prepareImage, uid, type PreparedImage } from "@/lib/util";
import { BootScreen } from "./BootScreen";
import { ChatLog } from "./ChatLog";
import { Composer, type ComposerAttachment } from "./Composer";
import { History } from "./History";
import { HudWidgets } from "./HudWidgets";
import { LockScreen } from "./LockScreen";
import { Orb, type OrbState } from "./Orb";
import { MemoryPanel, NotesPanel, TasksPanel, TimersPanel } from "./Panels";
import { SettingsPanel } from "./SettingsPanel";

type Session = "off" | "once" | "live" | "wake";
type Tab = "tasks" | "notes" | "timers" | "memory" | "settings";
type Notice = { kind: "error" | "info"; text: string; href?: string };

type ApiMessage = {
  id: number;
  role: string;
  content: string;
  meta: {
    tools?: ToolChip[];
    sources?: SourceLink[];
    imageJobs?: ImageJob[];
    viaVoice?: boolean;
  } | null;
};

const WAKE_RE = /\b(?:(?:hey|hi|ok|okay)\s+)?(?:jarvis|jervis|jarvas|jarves|jar vis)\b[\s,.!?:;-]*/i;

const TABS: { id: Tab; label: string; icon: typeof ListTodo }[] = [
  { id: "tasks", label: "Tasks", icon: ListTodo },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "timers", label: "Timers", icon: Timer },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

const MODES: { id: ListenMode; label: string; hint: string; icon: typeof Mic }[] = [
  { id: "tap", label: "Tap", hint: "Tap the orb, speak once, and I'll answer", icon: Mic },
  { id: "live", label: "Live", hint: "Continuous back-and-forth conversation", icon: AudioLines },
  { id: "wake", label: "Wake word", hint: 'Always listening: say "Hey Jarvis"', icon: Ear },
];

const SCOPE_TAB: Record<DataScope, Tab> = { tasks: "tasks", notes: "notes", memories: "memory" };

export default function Jarvis() {
  const { settings, update } = useSettings();
  const settingsRef = useRef(settings);

  const [booted, setBooted] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [session, setSessionState] = useState<Session>("off");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [apiStatus, setApiStatus] = useState<{
    geminiConfigured: boolean;
    model: string;
    label: string;
  } | null>(null);
  const [statusChecked, setStatusChecked] = useState(false);
  const [support, setSupport] = useState({ stt: true, tts: true });
  const [tab, setTab] = useState<Tab>("tasks");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [image, setImage] = useState<PreparedImage | null>(null);
  const [attachment, setAttachment] = useState<ComposerAttachment | null>(null);
  const [tokens, setTokens] = useState({ tasks: 0, notes: 0, memories: 0, history: 0 });
  const [locked, setLocked] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void> } | null>(null);

  const speakerRef = useRef<Speaker | null>(null);
  const recognizerRef = useRef<Recognizer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const levelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const sessionRef = useRef<Session>("off");
  const awakeUntilRef = useRef(0);
  const conversationIdRef = useRef<string | null>(null);
  const imageRef = useRef<PreparedImage | null>(null);
  const attachmentRef = useRef<ComposerAttachment | null>(null);
  const voiceFinalRef = useRef<(text: string) => void>(() => {});

  useEffect(() => {
    settingsRef.current = settings;
    if (recognizerRef.current) recognizerRef.current.lang = settings.lang;
  }, [settings]);

  useEffect(() => {
    imageRef.current = image;
  }, [image]);

  useEffect(() => {
    attachmentRef.current = attachment;
  }, [attachment]);

  const setSession = useCallback((next: Session) => {
    sessionRef.current = next;
    setSessionState(next);
  }, []);

  const bump = useCallback((key: "tasks" | "notes" | "memories" | "history") => {
    setTokens((t) => ({ ...t, [key]: t[key] + 1 }));
  }, []);

  const resumeListening = useCallback(() => {
    const mode = sessionRef.current;
    if (mode === "live" || mode === "wake") {
      if (mode === "wake") awakeUntilRef.current = Date.now() + 20000;
      recognizerRef.current?.resume();
    }
  }, []);

  // ---- Timers --------------------------------------------------------------
  const handleTimerFire = useCallback((timer: TimerItem) => {
    chime("alarm");
    const s = settingsRef.current;
    const generic = timer.label.trim().toLowerCase() === "timer";
    setNotice({ kind: "info", text: generic ? "Your timer is complete." : `Time's up: ${timer.label}` });
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        new Notification("JARVIS", { body: generic ? "Your timer is complete." : `Time's up: ${timer.label}` });
      } catch {
        // notifications unavailable
      }
    }
    if (s.voiceMode !== "off" && speechSupported()) {
      setTimeout(() => {
        recognizerRef.current?.pause();
        speakerRef.current?.enqueue(
          generic ? `${s.address}, your timer is complete.` : `${s.address}, time is up: ${timer.label}.`,
        );
      }, 1900);
    }
  }, []);

  const { timers, now, addTimer, cancelTimer } = useTimers(handleTimerFire);

  // ---- API status ----------------------------------------------------------
  // Runs once on mount, after unlocking and whenever the tab becomes visible.
  // A non-OK response (e.g. 401 while the passcode lock is active) means the
  // status is *unknown*, not that the Gemini key is missing.
  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as
        | { geminiConfigured?: unknown; model?: unknown; label?: unknown }
        | null;
      if (!res.ok || typeof json?.geminiConfigured !== "boolean") {
        setApiStatus(null);
        return;
      }
      setApiStatus({
        geminiConfigured: json.geminiConfigured,
        model: typeof json.model === "string" ? json.model : "",
        label: typeof json.label === "string" && json.label ? json.label : MODEL_LABEL,
      });
    } catch {
      setApiStatus(null);
    } finally {
      setStatusChecked(true);
    }
  }, []);

  // ---- Setup ---------------------------------------------------------------
  useEffect(() => {
    const supportTimer = setTimeout(() => {
      setSupport({ stt: recognitionSupported(), tts: speechSupported() });
    }, 0);

    const speaker = new Speaker(() => {
      const s = settingsRef.current;
      return {
        voiceURI: s.voiceURI,
        rate: s.rate,
        pitch: s.pitch,
        lang: s.lang,
        ttsEngine: s.ttsEngine,
      };
    });
    speaker.onStart = () => {
      setSpeaking(true);
      recognizerRef.current?.pause();
    };
    speaker.onIdle = () => {
      setSpeaking(false);
      resumeListening();
    };
    speakerRef.current = speaker;

    const recognizer = new Recognizer({
      onInterim: (text) => {
        setInterim(text);
        if (text) {
          setAudioLevel(Math.min(1, 0.35 + (text.length % 7) * 0.09));
          if (levelTimerRef.current) clearTimeout(levelTimerRef.current);
          levelTimerRef.current = setTimeout(() => setAudioLevel(0.12), 260);
        }
      },
      onFinal: (text) => voiceFinalRef.current(text),
      onListening: (active) => {
        setListening(active);
        setAudioLevel(active ? 0.12 : 0);
      },
      onStopped: (reason) => {
        setSession("off");
        setListening(false);
        setAudioLevel(0);
        setInterim("");
        if (reason) setNotice({ kind: "error", text: reason });
      },
    });
    recognizer.lang = settingsRef.current.lang;
    recognizerRef.current = recognizer;

    if (speechSupported()) window.speechSynthesis.getVoices();

    fetch("/api/auth", { cache: "no-store" })
      .then((r) => r.json())
      .then(
        (json: {
          protected?: boolean;
          authenticated?: boolean;
          enabled?: boolean;
          unlocked?: boolean;
        }) => {
          const enabled = json.protected ?? json.enabled ?? false;
          const unlocked = json.authenticated ?? json.unlocked ?? true;
          setAuthEnabled(enabled);
          if (enabled && !unlocked) setLocked(true);
        },
      )
      .catch(() => {});

    const statusTimer = setTimeout(() => void loadStatus(), 0);

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    return () => {
      clearTimeout(supportTimer);
      clearTimeout(statusTimer);
      if (levelTimerRef.current) clearTimeout(levelTimerRef.current);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      speaker.cancel();
      recognizer.stop();
      abortRef.current?.abort();
    };
  }, [loadStatus, resumeListening, setSession]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadStatus();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadStatus]);

  useEffect(() => {
    if (!notice || notice.kind === "error") return;
    const id = setTimeout(() => setNotice(null), notice.href ? 15000 : 7000);
    return () => clearTimeout(id);
  }, [notice]);

  // ---- Actions from tools --------------------------------------------------
  const openSite = useCallback((url: string, label: string) => {
    const win = window.open(url, "_blank");
    if (win) {
      try {
        win.opener = null;
      } catch {
        // cross-origin
      }
    } else {
      setNotice({ kind: "info", text: `Your browser blocked the pop-up. Open ${label}:`, href: url });
    }
  }, []);

  // ---- Sending a message ---------------------------------------------------
  const send = useCallback(
    async (rawText: string, opts: { viaVoice?: boolean } = {}) => {
      const text = rawText.trim();
      const attached = imageRef.current;
      const fileAtt = attachmentRef.current;
      if ((!text && !attached && !fileAtt) || busyRef.current) return;

      const s = settingsRef.current;
      const viaVoice = Boolean(opts.viaVoice);
      const shouldSpeak =
        (speechSupported() || s.ttsEngine === "neural") &&
        (s.voiceMode === "always" || (s.voiceMode === "auto" && viaVoice));

      if (!viaVoice && sessionRef.current === "once") {
        recognizerRef.current?.stop();
        setSession("off");
      }

      busyRef.current = true;
      setThinking(true);
      setNotice(null);
      setImage(null);
      setAttachment(null);

      const botId = uid();
      setMessages((prev) => [
        ...prev,
        {
          id: uid(),
          role: "user",
          content: text,
          image: attached?.dataUrl,
          attachment: fileAtt ? { name: fileAtt.name, kind: fileAtt.kind } : undefined,
          viaVoice,
        },
        { id: botId, role: "assistant", content: "", pending: true },
      ]);

      recognizerRef.current?.pause();
      const speaker = speakerRef.current;
      const chunker = new SpeechChunker();
      if (speaker) {
        if (shouldSpeak) speaker.begin();
        else speaker.cancel();
      }

      const controller = new AbortController();
      abortRef.current = controller;

      const patchBot = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((prev) => prev.map((m) => (m.id === botId ? fn(m) : m)));

      const handleEvent = (ev: ChatEvent) => {
        switch (ev.type) {
          case "meta":
            if (conversationIdRef.current !== ev.conversationId) {
              conversationIdRef.current = ev.conversationId;
              setConversationId(ev.conversationId);
            }
            bump("history");
            break;
          case "text":
            patchBot((m) => ({ ...m, content: m.content + ev.text }));
            if (shouldSpeak && speaker) {
              for (const piece of chunker.push(ev.text)) speaker.enqueue(piece);
            }
            break;
          case "tool":
            patchBot((m) => ({
              ...m,
              tools: [...(m.tools ?? []), { name: ev.name, label: ev.label, ok: ev.ok }],
            }));
            break;
          case "action":
            if (ev.action === "timer") {
              addTimer(ev.seconds, ev.label, ev.id, ev.endsAt);
              setTab("timers");
              if (typeof Notification !== "undefined" && Notification.permission === "default") {
                void Notification.requestPermission();
              }
            } else {
              openSite(ev.url, ev.label);
            }
            break;
          case "changed":
            bump(ev.scope);
            setTab(SCOPE_TAB[ev.scope]);
            break;
          case "sources":
            patchBot((m) => ({ ...m, sources: ev.sources }));
            break;
          case "file":
            patchBot((m) => ({
              ...m,
              files: [
                ...(m.files ?? []),
                {
                  name: ev.name,
                  mimeType: ev.mimeType,
                  data: ev.data,
                  bytes: ev.bytes,
                  pages: ev.pages,
                  detail: ev.detail,
                },
              ],
            }));
            break;
          case "imageJob":
            patchBot((m) => ({ ...m, imageJobs: [...(m.imageJobs ?? []), ev.job] }));
            break;
          case "keepalive":
            break;
          case "error":
            patchBot((m) => ({ ...m, error: ev.message }));
            if (shouldSpeak && speaker) speaker.enqueue("I'm afraid I've run into a problem.");
            break;
          case "done":
            break;
        }
      };

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            message: text,
            conversationId: conversationIdRef.current,
            image: attached ? { mimeType: attached.mimeType, data: attached.data } : null,
            attachment: fileAtt
              ? {
                  name: fileAtt.name,
                  mimeType: fileAtt.mimeType,
                  data: fileAtt.data,
                  text: fileAtt.text,
                }
              : null,
            context: {
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              lang: s.lang,
              address: s.address,
              viaVoice,
            },
          }),
        });

        if (!res.ok || !res.body) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || `Request failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl = buffer.indexOf("\n");
          while (nl !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (line) {
              try {
                handleEvent(JSON.parse(line) as ChatEvent);
              } catch {
                // ignore malformed line
              }
            }
            nl = buffer.indexOf("\n");
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          const message = error instanceof Error ? error.message : "Something went wrong.";
          patchBot((m) => ({ ...m, error: message }));
          if (shouldSpeak && speaker) speaker.enqueue("I'm afraid I've run into a problem.");
        }
      } finally {
        abortRef.current = null;
        busyRef.current = false;
        setThinking(false);

        if (controller.signal.aborted) {
          setMessages((prev) =>
            prev.filter((m) => !(m.id === botId && !m.content && !m.tools?.length && !m.error)).map((m) =>
              m.id === botId ? { ...m, pending: false } : m,
            ),
          );
          speaker?.cancel();
          setSpeaking(false);
          resumeListening();
        } else {
          patchBot((m) => ({ ...m, pending: false }));
          if (shouldSpeak && speaker) {
            for (const piece of chunker.flush()) speaker.enqueue(piece);
            speaker.end();
          } else {
            resumeListening();
          }
        }
        bump("history");
      }
    },
    [addTimer, bump, openSite, resumeListening, setSession],
  );

  // ---- Shared into JARVIS (PWA share target: /share -> /?shared=...) --------
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shared = params.get("shared");
    if (!shared) return;
    window.history.replaceState({}, "", window.location.pathname);
    void send(shared.slice(0, 4000));
  }, [send]);

  // ---- Voice session control ----------------------------------------------
  const startSession = useCallback(
    (mode: "once" | "live" | "wake") => {
      const recognizer = recognizerRef.current;
      if (!recognizer) return;
      if (!recognitionSupported()) {
        setNotice({
          kind: "error",
          text: "Voice input isn't supported in this browser. Try Chrome, Edge or Safari — or just type.",
        });
        return;
      }
      speakerRef.current?.cancel();
      setSpeaking(false);
      recognizer.lang = settingsRef.current.lang;
      awakeUntilRef.current = 0;
      setNotice(null);
      setSession(mode);
      recognizer.start(mode === "once");
      chime("start");
    },
    [setSession],
  );

  const stopSession = useCallback(() => {
    recognizerRef.current?.stop();
    setSession("off");
    setListening(false);
    setInterim("");
    chime("stop");
  }, [setSession]);

  const interrupt = useCallback(() => {
    abortRef.current?.abort();
    speakerRef.current?.cancel();
    setSpeaking(false);
    if (!busyRef.current) resumeListening();
  }, [resumeListening]);

  const acknowledge = useCallback(() => {
    const s = settingsRef.current;
    if (s.voiceMode !== "off" && speechSupported() && speakerRef.current) {
      recognizerRef.current?.pause();
      speakerRef.current.enqueue(`Yes, ${s.address}?`);
    } else {
      chime("start");
    }
  }, []);

  useEffect(() => {
    voiceFinalRef.current = (raw: string) => {
      let text = raw.trim();
      if (!text) return;
      const mode = sessionRef.current;

      if (mode === "once") setSession("off");

      if (mode === "wake") {
        const awake = Date.now() < awakeUntilRef.current;
        if (WAKE_RE.test(text)) {
          text = text.replace(WAKE_RE, " ").replace(/^[\s,.!?:;-]+/, "").trim();
          if (!text) {
            awakeUntilRef.current = Date.now() + 15000;
            acknowledge();
            return;
          }
        } else if (!awake) {
          return; // ordinary chatter, not for JARVIS
        }
      }

      void send(text, { viaVoice: true });
    };
  }, [acknowledge, send, setSession]);

  const onOrbClick = useCallback(() => {
    if (speaking || thinking) {
      interrupt();
      return;
    }
    if (sessionRef.current !== "off") {
      stopSession();
      return;
    }
    const mode = settingsRef.current.listenMode;
    startSession(mode === "tap" ? "once" : mode);
  }, [interrupt, speaking, startSession, stopSession, thinking]);

  const selectMode = useCallback(
    (mode: ListenMode) => {
      update({ listenMode: mode });
      if (sessionRef.current !== "off") {
        recognizerRef.current?.stop();
        setSession("off");
        setListening(false);
        setInterim("");
      }
      if (mode !== "tap") startSession(mode);
    },
    [setSession, startSession, update],
  );

  // ---- Misc handlers -------------------------------------------------------
  const boot = useCallback(() => {
    setBooted(true);
    chime("boot");
    const s = settingsRef.current;
    const hour = new Date().getHours();
    const part = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
    if (s.voiceMode !== "off" && speechSupported()) {
      speakerRef.current?.enqueue(`Good ${part}, ${s.address}. All systems are online. How may I assist you?`);
    }
  }, []);

  const testVoice = useCallback(() => {
    const s = settingsRef.current;
    const speaker = speakerRef.current;
    if (!speaker || !speechSupported()) {
      setNotice({ kind: "error", text: "Spoken replies aren't supported in this browser." });
      return;
    }
    speaker.begin();
    speaker.enqueue(`At your service, ${s.address}. This is how I sound.`);
    speaker.end();
  }, []);

  const replay = useCallback((message: ChatMessage) => {
    const speaker = speakerRef.current;
    if (!speaker || !speechSupported()) return;
    const chunker = new SpeechChunker();
    speaker.begin();
    for (const piece of [...chunker.push(message.content), ...chunker.flush()]) speaker.enqueue(piece);
    speaker.end();
  }, []);

  const newChat = useCallback(() => {
    interrupt();
    setMessages([]);
    setConversationId(null);
    conversationIdRef.current = null;
    setImage(null);
    setAttachment(null);
    setHistoryOpen(false);
  }, [interrupt]);

  const loadConversation = useCallback(
    async (id: string) => {
      interrupt();
      try {
        const res = await fetch(`/api/conversations/${id}`, { cache: "no-store" });
        const json = (await res.json()) as { messages?: ApiMessage[]; error?: string };
        if (!res.ok || !json.messages) throw new Error(json.error || "Could not load that conversation.");
        setMessages(
          json.messages.map((m) => ({
            id: `db-${m.id}`,
            role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
            content: m.content,
            tools: m.meta?.tools,
            sources: m.meta?.sources,
            imageJobs: m.meta?.imageJobs,
            viaVoice: m.meta?.viaVoice,
          })),
        );
        setConversationId(id);
        conversationIdRef.current = id;
        setHistoryOpen(false);
      } catch (error) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not load that conversation." });
      }
    },
    [interrupt],
  );

  const deleteConversation = useCallback(
    async (id: string) => {
      await fetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => undefined);
      if (conversationIdRef.current === id) newChat();
    },
    [newChat],
  );

  const clearHistory = useCallback(async () => {
    if (!window.confirm("Delete all conversations? This cannot be undone.")) return;
    await fetch("/api/conversations", { method: "DELETE" }).catch(() => undefined);
    newChat();
    bump("history");
  }, [bump, newChat]);

  const lockNow = useCallback(async () => {
    interrupt();
    await fetch("/api/auth", { method: "DELETE" }).catch(() => undefined);
    setLocked(true);
  }, [interrupt]);

  const pickFile = useCallback(async (file: File) => {
    try {
      if (file.type.startsWith("image/")) {
        setImage(await prepareImage(file));
        return;
      }

      if (file.type === "application/pdf") {
        if (file.size > 3 * 1024 * 1024) {
          setNotice({ kind: "error", text: "PDF files must be 3 MB or smaller." });
          return;
        }
        const buf = await file.arrayBuffer();
        let binary = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
        setAttachment({
          name: file.name,
          kind: "pdf",
          mimeType: "application/pdf",
          data: btoa(binary),
        });
        return;
      }

      if (file.size > 200 * 1024) {
        setNotice({ kind: "error", text: "Text files must be 200 KB or smaller." });
        return;
      }
      const text = await file.text();
      setAttachment({
        name: file.name,
        kind: "text",
        mimeType: file.type || "text/plain",
        text: text.slice(0, 30000),
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not read that file.",
      });
    }
  }, []);

  const blobToBase64 = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || "");
        resolve(res.split(",")[1] || "");
      };
      reader.onerror = () => reject(new Error("Could not read recording."));
      reader.readAsDataURL(blob);
    });

  const saveVoiceMemo = useCallback(
    async (blob: Blob) => {
      try {
        const data = await blobToBase64(blob);
        const res = await fetch("/api/voice-memo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mimeType: blob.type || "audio/webm", data }),
        });
        const json = (await res.json()) as { note?: { title: string }; error?: string };
        if (!res.ok) throw new Error(json.error || "Failed to transcribe voice memo.");
        bump("notes");
        setTab("notes");
        setPanelOpen(true);
        setNotice({ kind: "info", text: `Saved voice memo to Notes: ${json.note?.title ?? "Memo"}` });
      } catch (error) {
        setNotice({
          kind: "error",
          text: error instanceof Error ? error.message : "Could not save voice memo.",
        });
      }
    },
    [bump],
  );

  const attachVoiceMemo = useCallback(async (blob: Blob) => {
    try {
      const data = await blobToBase64(blob);
      setAttachment({
        name: `voice-memo-${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.webm`,
        kind: "audio",
        mimeType: blob.type || "audio/webm",
        data,
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not attach voice memo.",
      });
    }
  }, []);

  const handleInstallApp = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  }, [installPrompt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHistoryOpen(false);
        setPanelOpen(false);
        if (busyRef.current || speakerRef.current?.active) interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interrupt]);

  // ---- Derived UI state ----------------------------------------------------
  const orbState: OrbState = speaking ? "speaking" : thinking ? "thinking" : listening ? "listening" : "idle";
  const busy = thinking || speaking;
  const compact = messages.length > 0;

  const statusLabel = speaking
    ? "Speaking"
    : thinking
      ? "Thinking"
      : listening
        ? session === "wake"
          ? 'Say "Hey Jarvis"'
          : "Listening"
        : session !== "off"
          ? "Standing by"
          : "Online";

  const orbHint = speaking || thinking
    ? "Tap to interrupt"
    : session !== "off"
      ? "Tap to stop listening"
      : settings.listenMode === "tap"
        ? "Tap to talk"
        : settings.listenMode === "live"
          ? "Tap to start live conversation"
          : 'Tap to enable the "Hey Jarvis" wake word';

  const voiceModeNext = { auto: "always", always: "off", off: "auto" } as const;
  const voiceModeLabel = { auto: "Voice: auto", always: "Voice: always", off: "Muted" }[settings.voiceMode];

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      {locked && (
        <LockScreen
          onUnlocked={() => {
            setLocked(false);
            void loadStatus();
          }}
        />
      )}
      {!locked && !booted && (
        <BootScreen onStart={boot} micSupported={support.stt} ttsSupported={support.tts} />
      )}

      {/* Header */}
      <header className="z-10 flex h-14 shrink-0 items-center gap-2 border-b border-cyan-400/15 bg-black/35 px-3 backdrop-blur sm:px-4">
        <button
          type="button"
          onClick={() => {
            setHistoryOpen((v) => !v);
            setPanelOpen(false);
          }}
          className="grid h-9 w-9 place-items-center rounded-lg text-cyan-200/80 transition hover:bg-cyan-400/10 lg:hidden"
          aria-label="Conversation history"
        >
          <HistoryIcon className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2.5">
          <div className="h-2.5 w-2.5 rounded-full bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
          <span className="font-hud text-sm font-semibold text-cyan-100 sm:text-base">J.A.R.V.I.S</span>
        </div>

        <span
          title={
            apiStatus?.geminiConfigured && apiStatus.model
              ? `Engine: ${apiStatus.model}`
              : undefined
          }
          className={`ml-2 hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] sm:inline-flex ${
            apiStatus && !apiStatus.geminiConfigured
              ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
              : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              apiStatus && !apiStatus.geminiConfigured ? "bg-amber-300" : "bg-emerald-300"
            }`}
          />
          {apiStatus
            ? apiStatus.geminiConfigured
              ? apiStatus.label
              : "Model unavailable"
            : statusChecked
              ? "Status unavailable"
              : "Connecting…"}
        </span>

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void send("Give me my daily briefing")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-cyan-400/20 px-2.5 text-xs text-cyan-100 transition hover:bg-cyan-400/10 disabled:opacity-40"
            title="Get your daily briefing (weather, tasks, timers & news)"
          >
            <Newspaper className="h-4 w-4 text-cyan-300" />
            <span className="hidden sm:inline">Briefing</span>
          </button>
          <button
            type="button"
            onClick={() => update({ voiceMode: voiceModeNext[settings.voiceMode] })}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-cyan-400/20 px-3 text-xs text-cyan-100 transition hover:bg-cyan-400/10"
            title="Cycle spoken replies: when I speak → always → muted"
          >
            {settings.voiceMode === "off" ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span className="hidden sm:inline">{voiceModeLabel}</span>
          </button>
          {authEnabled && (
            <button
              type="button"
              onClick={() => void lockNow()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-cyan-400/20 px-2.5 text-xs text-cyan-100 transition hover:bg-cyan-400/10"
              title="Lock the console and require the passcode again"
              aria-label="Lock console"
            >
              <LockIcon className="h-4 w-4 text-cyan-300" />
              <span className="hidden sm:inline">Lock</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPanelOpen((v) => !v);
              setHistoryOpen(false);
            }}
            className="grid h-9 w-9 place-items-center rounded-lg text-cyan-200/80 transition hover:bg-cyan-400/10 lg:hidden"
            aria-label="Tools panel"
          >
            <PanelRight className="h-5 w-5" />
          </button>
        </div>
      </header>

      {apiStatus && !apiStatus.geminiConfigured && (
        <div className="z-10 flex items-start gap-2 border-b border-amber-400/30 bg-amber-400/10 px-4 py-2 text-sm text-amber-100">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>GEMINI_API_KEY isn&apos;t set.</strong> Add it as an environment variable and restart the app, then
            JARVIS can answer.
          </p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`z-10 flex items-start gap-2 border-b px-4 py-2 text-sm ${
            notice.kind === "error"
              ? "border-red-400/30 bg-red-500/10 text-red-100"
              : "border-cyan-400/30 bg-cyan-400/10 text-cyan-50"
          }`}
        >
          {notice.kind === "error" && <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />}
          <p className="min-w-0 flex-1 break-words">
            {notice.text}{" "}
            {notice.href && (
              <a
                href={notice.href}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
              >
                {notice.href.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48)} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </p>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {(historyOpen || panelOpen) && (
          <button
            type="button"
            aria-label="Close panel"
            className="fixed inset-0 top-14 z-20 bg-black/60 lg:hidden"
            onClick={() => {
              setHistoryOpen(false);
              setPanelOpen(false);
            }}
          />
        )}

        {/* History */}
        <aside
          className={`fixed bottom-0 left-0 top-14 z-30 w-[85%] max-w-xs border-r border-cyan-400/15 bg-[#031019]/95 backdrop-blur transition-transform duration-300 lg:static lg:z-auto lg:w-64 lg:max-w-none lg:translate-x-0 lg:bg-black/20 ${
            historyOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <History
            token={tokens.history}
            currentId={conversationId}
            onSelect={(id) => void loadConversation(id)}
            onNew={newChat}
            onDelete={(id) => void deleteConversation(id)}
          />
        </aside>

        {/* Center */}
        <main className="flex min-w-0 flex-1 flex-col">
          <section className="flex shrink-0 flex-col items-center px-4 pt-3">
            <div className={`transition-all duration-500 ${compact ? "w-24 sm:w-28" : "w-44 sm:w-56"}`}>
              <Orb state={orbState} onClick={onOrbClick} label={orbHint} audioLevel={audioLevel} />
            </div>
            <p className="font-hud mt-2 text-[11px] uppercase text-cyan-300/80">{statusLabel}</p>
            <p className="mt-0.5 hidden text-[11px] text-cyan-200/40 sm:block">{orbHint}</p>
            <p className="mt-1 min-h-5 max-w-xl truncate text-center text-sm italic text-cyan-100/70" aria-live="polite">
              {interim ? `“${interim}”` : ""}
            </p>

            <div className="mb-2 mt-1 inline-flex rounded-full border border-cyan-400/20 bg-black/30 p-1">
              {MODES.map((m) => {
                const active = settings.listenMode === m.id;
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => selectMode(m.id)}
                    title={m.hint}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition ${
                      active ? "bg-cyan-400/20 text-cyan-50 ring-1 ring-cyan-300/40" : "text-cyan-200/60 hover:text-cyan-100"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {m.label}
                    {active && session !== "off" && m.id !== "tap" && (
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <ChatLog
            messages={messages}
            address={settings.address}
            disabled={busy}
            onSuggest={(text) => void send(text)}
            onReplay={replay}
          />

          <Composer
            busy={busy}
            micActive={session !== "off"}
            micSupported={support.stt}
            image={image?.dataUrl ?? null}
            attachment={attachment}
            onSend={(text) => void send(text)}
            onStop={interrupt}
            onMic={onOrbClick}
            onPickFile={(file) => void pickFile(file)}
            onClearImage={() => setImage(null)}
            onClearAttachment={() => setAttachment(null)}
            onSaveVoiceMemo={saveVoiceMemo}
            onAttachVoiceMemo={attachVoiceMemo}
          />
        </main>

        {/* Tools panel */}
        <aside
          className={`fixed bottom-0 right-0 top-14 z-30 flex w-[90%] max-w-sm flex-col overflow-y-auto border-l border-cyan-400/15 bg-[#031019]/95 backdrop-blur transition-transform duration-300 lg:static lg:z-auto lg:w-80 lg:max-w-none lg:translate-x-0 lg:bg-black/20 ${
            panelOpen ? "translate-x-0" : "translate-x-full"
          }`}
        >
          <HudWidgets />
          <div className="sticky top-0 z-10 flex shrink-0 border-b border-cyan-400/10 bg-[#031019]/90 px-1.5 backdrop-blur">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`relative flex flex-1 flex-col items-center gap-0.5 px-1 py-2.5 text-[10px] transition ${
                    active ? "text-cyan-100" : "text-cyan-200/45 hover:text-cyan-100"
                  }`}
                  aria-pressed={active}
                >
                  <Icon className="h-4 w-4" />
                  {t.label}
                  {t.id === "timers" && timers.length > 0 && (
                    <span className="absolute right-2 top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-cyan-400 px-1 text-[9px] font-bold text-slate-950">
                      {timers.length}
                    </span>
                  )}
                  {active && <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-cyan-300" />}
                </button>
              );
            })}
          </div>
          <div className="flex min-h-[340px] flex-1 flex-col">
            {tab === "tasks" && <TasksPanel token={tokens.tasks} />}
            {tab === "notes" && <NotesPanel token={tokens.notes} />}
            {tab === "timers" && (
              <TimersPanel timers={timers} now={now} onAdd={(s, l) => addTimer(s, l)} onCancel={cancelTimer} />
            )}
            {tab === "memory" && <MemoryPanel token={tokens.memories} />}
            {tab === "settings" && (
              <SettingsPanel
                settings={settings}
                update={update}
                onTestVoice={testVoice}
                onClearHistory={() => void clearHistory()}
                canInstallApp={Boolean(installPrompt)}
                onInstallApp={() => void handleInstallApp()}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
