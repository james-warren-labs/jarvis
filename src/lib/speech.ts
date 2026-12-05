/**
 * Browser speech helpers: text cleanup for TTS, a sentence chunker for streamed replies,
 * a queued Speaker built on speechSynthesis, voice picking, and small UI chimes.
 */

export function cleanForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/[*_~]{1,3}/g, "")
    .replace(/\|/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function lastBoundary(text: string): number {
  let cut = 0;
  const re = /[.!?…]+["')\]]*\s|\n/g;
  let match: RegExpExecArray | null = re.exec(text);
  while (match) {
    cut = match.index + match[0].length;
    match = re.exec(text);
  }
  return cut;
}

/** Turns a stream of text deltas into speakable sentence groups, skipping code blocks. */
export class SpeechChunker {
  private raw = "";
  private inCode = false;

  push(delta: string): string[] {
    this.raw += delta;
    return this.drain(false);
  }

  flush(): string[] {
    return this.drain(true);
  }

  private drain(final: boolean): string[] {
    const out: string[] = [];
    for (;;) {
      if (this.inCode) {
        const end = this.raw.indexOf("```");
        if (end === -1) {
          this.raw = final ? "" : this.raw.slice(-2);
          break;
        }
        this.raw = this.raw.slice(end + 3);
        this.inCode = false;
        continue;
      }

      const fence = this.raw.indexOf("```");
      if (fence !== -1) {
        const before = this.raw.slice(0, fence);
        if (before.trim()) out.push(before);
        this.raw = this.raw.slice(fence + 3);
        this.inCode = true;
        continue;
      }

      if (final) {
        if (this.raw.trim()) out.push(this.raw);
        this.raw = "";
        break;
      }

      const cut = lastBoundary(this.raw);
      if (cut > 0) {
        out.push(this.raw.slice(0, cut));
        this.raw = this.raw.slice(cut);
      }
      break;
    }
    return out;
  }
}

/** Splits text into utterance-sized pieces (Chrome cuts off very long utterances). */
function splitForUtterances(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [text];
  const pieces: string[] = [];
  for (const sentence of sentences) {
    let rest = sentence.trim();
    while (rest.length > max) {
      let at = rest.lastIndexOf(",", max);
      if (at < 60) at = rest.lastIndexOf(" ", max);
      if (at < 20) at = max;
      pieces.push(rest.slice(0, at + 1).trim());
      rest = rest.slice(at + 1).trim();
    }
    if (rest) pieces.push(rest);
  }
  return pieces;
}

export type SpeakerOptions = {
  voiceURI: string;
  rate: number;
  pitch: number;
  lang: string;
  ttsEngine?: "browser" | "neural";
};

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function pickVoice(voiceURI: string, lang: string): SpeechSynthesisVoice | undefined {
  if (!speechSupported()) return undefined;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return undefined;

  if (voiceURI) {
    const chosen = voices.find((v) => v.voiceURI === voiceURI);
    if (chosen) return chosen;
  }

  const norm = (l: string) => l.replace("_", "-").toLowerCase();
  const prefix = norm(lang).split("-")[0];
  const inLang = voices.filter((v) => norm(v.lang).startsWith(prefix));

  if (prefix === "en") {
    const prefs = [
      /google uk english male/i,
      /daniel/i,
      /microsoft (ryan|george|thomas|sonia)/i,
      /arthur|oliver|james/i,
    ];
    for (const pref of prefs) {
      const found = inLang.find((v) => pref.test(v.name));
      if (found) return found;
    }
    const exact = inLang.find((v) => norm(v.lang) === norm(lang));
    if (exact && norm(lang) !== "en-us") return exact;
    const gb = inLang.find((v) => norm(v.lang) === "en-gb");
    if (gb) return gb;
  }

  return (
    inLang.find((v) => norm(v.lang) === norm(lang)) ??
    inLang[0] ??
    voices.find((v) => v.default) ??
    voices[0]
  );
}

export class Speaker {
  onStart?: () => void;
  onIdle?: () => void;

  private queue: string[] = [];
  private busy = false;
  private streamDone = true;
  private generation = 0;
  private current: SpeechSynthesisUtterance | null = null;
  private currentAudio: HTMLAudioElement | null = null;
  private currentAbort: AbortController | null = null;

  constructor(private getOptions: () => SpeakerOptions) {}

  get active(): boolean {
    return this.busy || this.queue.length > 0 || !this.streamDone;
  }

  /** Call before enqueueing a streamed reply; call end() when the stream finishes. */
  begin() {
    this.cancel();
    this.streamDone = false;
  }

  end() {
    this.streamDone = true;
    this.checkIdle();
  }

  enqueue(text: string) {
    const opts = this.getOptions();
    if (!speechSupported() && opts.ttsEngine !== "neural") return;
    const clean = cleanForSpeech(text);
    if (!clean) return;
    if (opts.ttsEngine === "neural") {
      this.queue.push(clean);
    } else {
      this.queue.push(...splitForUtterances(clean));
    }
    this.pump();
  }

  cancel() {
    this.generation += 1;
    this.queue = [];
    this.busy = false;
    this.streamDone = true;
    this.current = null;
    this.currentAbort?.abort();
    this.currentAbort = null;
    if (this.currentAudio) {
      this.currentAudio.pause();
      if (this.currentAudio.src.startsWith("blob:")) URL.revokeObjectURL(this.currentAudio.src);
      this.currentAudio = null;
    }
    if (speechSupported()) window.speechSynthesis.cancel();
  }

  private pump() {
    if (this.busy) return;
    const next = this.queue.shift();
    if (!next) return;

    const opts = this.getOptions();
    const gen = this.generation;

    if (opts.ttsEngine === "neural") {
      this.busy = true;
      this.onStart?.();
      void this.speakNeural(next, opts, gen);
      return;
    }

    this.speakBrowser(next, opts, gen);
  }

  private async speakNeural(text: string, opts: SpeakerOptions, gen: number) {
    const ac = new AbortController();
    this.currentAbort = ac;
    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: ac.signal,
      });
      if (gen !== this.generation) return;
      if (!res.ok) throw new Error("Neural TTS failed");
      const blob = await res.blob();
      if (gen !== this.generation) return;

      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.playbackRate = Math.max(0.75, Math.min(1.5, opts.rate));
      this.currentAudio = audio;

      const done = () => {
        if (gen !== this.generation) return;
        URL.revokeObjectURL(url);
        this.currentAudio = null;
        this.currentAbort = null;
        this.busy = false;
        if (this.queue.length > 0) this.pump();
        else this.checkIdle();
      };
      audio.onended = done;
      audio.onerror = done;
      await audio.play();
    } catch {
      if (gen !== this.generation || ac.signal.aborted) return;
      this.currentAbort = null;
      this.busy = false;
      // Seamless fallback to browser speechSynthesis
      if (speechSupported()) {
        const parts = splitForUtterances(text);
        if (parts.length > 0) {
          this.queue.unshift(...parts.slice(1));
          this.speakBrowser(parts[0], opts, gen);
          return;
        }
      }
      if (this.queue.length > 0) this.pump();
      else this.checkIdle();
    }
  }

  private speakBrowser(next: string, opts: SpeakerOptions, gen: number) {
    if (!speechSupported()) {
      this.busy = false;
      this.checkIdle();
      return;
    }
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(next);
    const voice = pickVoice(opts.voiceURI, opts.lang);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = opts.lang;
    }
    utterance.rate = opts.rate;
    utterance.pitch = opts.pitch;

    const finish = () => {
      if (gen !== this.generation) return;
      this.busy = false;
      this.current = null;
      if (this.queue.length > 0) this.pump();
      else this.checkIdle();
    };
    utterance.onend = finish;
    utterance.onerror = finish;

    this.busy = true;
    this.current = utterance; // keep a reference so Chrome doesn't garbage-collect it mid-speech
    this.onStart?.();
    if (synth.paused) synth.resume();
    synth.speak(utterance);
  }

  private checkIdle() {
    if (!this.busy && this.queue.length === 0 && this.streamDone) this.onIdle?.();
  }
}

// ---- Tiny UI sounds --------------------------------------------------------

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === "suspended") void audioCtx.resume();
  return audioCtx;
}

function tone(freq: number, start: number, duration: number, volume = 0.06, type: OscillatorType = "sine") {
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t0 = ctx.currentTime + start;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

export function chime(kind: "start" | "stop" | "boot" | "alarm") {
  switch (kind) {
    case "start":
      tone(660, 0, 0.12);
      tone(990, 0.09, 0.16);
      break;
    case "stop":
      tone(740, 0, 0.1);
      tone(494, 0.08, 0.14);
      break;
    case "boot":
      tone(330, 0, 0.2);
      tone(495, 0.14, 0.2);
      tone(660, 0.28, 0.2);
      tone(990, 0.42, 0.4);
      break;
    case "alarm":
      for (let i = 0; i < 4; i += 1) {
        tone(880, i * 0.45, 0.18, 0.09, "square");
        tone(1175, i * 0.45 + 0.2, 0.18, 0.09, "square");
      }
      break;
  }
}
