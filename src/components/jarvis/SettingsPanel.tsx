"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Play, Trash2 } from "lucide-react";
import { speechSupported } from "@/lib/speech";
import type { Settings, TtsEngine, VoiceMode } from "@/lib/types";

const LANGUAGES: { code: string; label: string }[] = [
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "en-IN", label: "English (India)" },
  { code: "hi-IN", label: "हिन्दी (Hindi)" },
  { code: "bn-IN", label: "বাংলা (Bengali)" },
  { code: "ta-IN", label: "தமிழ் (Tamil)" },
  { code: "te-IN", label: "తెలుగు (Telugu)" },
  { code: "mr-IN", label: "मराठी (Marathi)" },
  { code: "gu-IN", label: "ગુજરાતી (Gujarati)" },
  { code: "ur-PK", label: "اردو (Urdu)" },
  { code: "es-ES", label: "Español" },
  { code: "fr-FR", label: "Français" },
  { code: "de-DE", label: "Deutsch" },
  { code: "it-IT", label: "Italiano" },
  { code: "pt-BR", label: "Português (Brasil)" },
  { code: "ru-RU", label: "Русский" },
  { code: "ar-SA", label: "العربية" },
  { code: "ja-JP", label: "日本語" },
  { code: "ko-KR", label: "한국어" },
  { code: "zh-CN", label: "中文 (普通话)" },
];

const VOICE_MODES: { id: VoiceMode; label: string; hint: string }[] = [
  { id: "auto", label: "When I speak", hint: "Talk back only when you used your voice" },
  { id: "always", label: "Always", hint: "Read every reply aloud" },
  { id: "off", label: "Muted", hint: "Text only" },
];

function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!speechSupported()) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  return voices;
}

type Props = {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onTestVoice: () => void;
  onClearHistory: () => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
};

const TTS_ENGINES: { id: TtsEngine; label: string; hint: string }[] = [
  { id: "browser", label: "Browser (Instant)", hint: "Zero-latency built-in speech synthesis" },
  { id: "neural", label: "Gemini Neural TTS", hint: "Studio voice via /api/tts with automatic browser fallback" },
];

export function SettingsPanel({
  settings,
  update,
  onTestVoice,
  onClearHistory,
  canInstallApp,
  onInstallApp,
}: Props) {
  const voices = useVoices();

  const visibleVoices = useMemo(() => {
    const prefix = settings.lang.split("-")[0].toLowerCase();
    const matching = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(prefix));
    return matching.length > 0 ? matching : voices;
  }, [voices, settings.lang]);

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-sm">
      <section>
        <h3 className="font-hud text-[10px] uppercase text-cyan-300/60">Voice replies</h3>
        <div className="mt-2 grid gap-1.5">
          {VOICE_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => update({ voiceMode: m.id })}
              className={`rounded-lg border px-3 py-2 text-left transition ${
                settings.voiceMode === m.id
                  ? "border-cyan-300/60 bg-cyan-400/15 text-cyan-50"
                  : "border-cyan-400/15 bg-black/20 text-cyan-100/70 hover:border-cyan-400/40"
              }`}
            >
              <span className="block font-medium">{m.label}</span>
              <span className="block text-xs text-cyan-200/50">{m.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="font-hud text-[10px] uppercase text-cyan-300/60">Speech engine</h3>
        <div className="mt-2 grid gap-1.5">
          {TTS_ENGINES.map((eng) => (
            <button
              key={eng.id}
              type="button"
              onClick={() => update({ ttsEngine: eng.id })}
              className={`rounded-lg border px-3 py-2 text-left transition ${
                (settings.ttsEngine ?? "browser") === eng.id
                  ? "border-cyan-300/60 bg-cyan-400/15 text-cyan-50"
                  : "border-cyan-400/15 bg-black/20 text-cyan-100/70 hover:border-cyan-400/40"
              }`}
            >
              <span className="block font-medium">{eng.label}</span>
              <span className="block text-xs text-cyan-200/50">{eng.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <label className="block font-hud text-[10px] uppercase text-cyan-300/60" htmlFor="lang">
          Language (listening &amp; speaking)
        </label>
        <select
          id="lang"
          value={settings.lang}
          onChange={(e) => update({ lang: e.target.value, voiceURI: "" })}
          className="hud-input w-full rounded-lg px-3 py-2"
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code} className="bg-slate-900">
              {l.label}
            </option>
          ))}
        </select>
      </section>

      <section className="space-y-2">
        <label className="block font-hud text-[10px] uppercase text-cyan-300/60" htmlFor="voice">
          Voice
        </label>
        <select
          id="voice"
          value={settings.voiceURI}
          onChange={(e) => update({ voiceURI: e.target.value })}
          className="hud-input w-full rounded-lg px-3 py-2"
        >
          <option value="" className="bg-slate-900">
            Auto (best JARVIS-style match)
          </option>
          {visibleVoices.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI} className="bg-slate-900">
              {v.name} ({v.lang})
            </option>
          ))}
        </select>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <label className="block text-xs text-cyan-200/70">
            Speed {settings.rate.toFixed(2)}×
            <input
              type="range"
              min={0.6}
              max={1.6}
              step={0.05}
              value={settings.rate}
              onChange={(e) => update({ rate: Number(e.target.value) })}
              className="mt-1 w-full accent-cyan-400"
            />
          </label>
          <label className="block text-xs text-cyan-200/70">
            Pitch {settings.pitch.toFixed(2)}
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={settings.pitch}
              onChange={(e) => update({ pitch: Number(e.target.value) })}
              className="mt-1 w-full accent-cyan-400"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={onTestVoice}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 py-2 text-cyan-100 transition hover:bg-cyan-400/20"
        >
          <Play className="h-4 w-4" /> Test voice
        </button>
      </section>

      <section className="space-y-2">
        <label className="block font-hud text-[10px] uppercase text-cyan-300/60" htmlFor="address">
          Address me as
        </label>
        <input
          id="address"
          value={settings.address}
          maxLength={24}
          onChange={(e) => update({ address: e.target.value })}
          onBlur={(e) => {
            if (!e.target.value.trim()) update({ address: "sir" });
          }}
          className="hud-input w-full rounded-lg px-3 py-2"
          placeholder="sir"
        />
      </section>

      <section className="space-y-2 border-t border-cyan-400/10 pt-4">
        {canInstallApp && onInstallApp && (
          <button
            type="button"
            onClick={onInstallApp}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-400/10 py-2 text-cyan-100 transition hover:bg-cyan-400/20"
          >
            <Download className="h-4 w-4" /> Install JARVIS App
          </button>
        )}
        <button
          type="button"
          onClick={onClearHistory}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-400/30 bg-red-400/5 py-2 text-red-200 transition hover:bg-red-400/15"
        >
          <Trash2 className="h-4 w-4" /> Clear all chat history
        </button>
        <p className="text-xs leading-relaxed text-cyan-200/45">
          Tip: voice input uses your browser&apos;s speech engine (Chrome, Edge or Safari work best). Your Gemini key stays on the server.
        </p>
      </section>
    </div>
  );
}
