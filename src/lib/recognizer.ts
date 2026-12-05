/**
 * Thin wrapper around the Web Speech API's SpeechRecognition with
 * auto-restart, pause/resume (so JARVIS never hears itself) and "once" mode.
 */

interface RecResult {
  isFinal: boolean;
  length: number;
  [index: number]: { transcript: string };
}

interface RecEvent {
  resultIndex: number;
  results: { length: number; [index: number]: RecResult };
}

interface RecInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: RecEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecCtor = new () => RecInstance;

function getCtor(): RecCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function recognitionSupported(): boolean {
  return getCtor() !== null;
}

export type RecognizerHandlers = {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onListening: (listening: boolean) => void;
  /** Called when the recognizer stops by itself (error, or "once" mode finished). */
  onStopped: (reason?: string) => void;
};

export class Recognizer {
  lang = "en-US";

  private rec: RecInstance | null = null;
  private wantRunning = false;
  private paused = false;
  private once = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private handlers: RecognizerHandlers) {}

  get running(): boolean {
    return this.wantRunning;
  }

  start(once: boolean) {
    this.once = once;
    this.wantRunning = true;
    this.paused = false;
    this.clearTimer();
    this.spawn();
  }

  stop() {
    this.wantRunning = false;
    this.paused = false;
    this.clearTimer();
    this.handlers.onInterim("");
    try {
      this.rec?.abort();
    } catch {
      // ignore
    }
  }

  pause() {
    if (!this.wantRunning) return;
    this.paused = true;
    this.clearTimer();
    this.handlers.onInterim("");
    try {
      this.rec?.abort();
    } catch {
      // ignore
    }
  }

  resume() {
    if (!this.wantRunning || !this.paused) return;
    this.paused = false;
    this.schedule(400);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number) {
    this.clearTimer();
    this.timer = setTimeout(() => this.spawn(), ms);
  }

  private fatal(message: string) {
    this.wantRunning = false;
    this.clearTimer();
    this.handlers.onStopped(message);
  }

  private spawn() {
    if (!this.wantRunning || this.paused || this.rec) return;
    const Ctor = getCtor();
    if (!Ctor) {
      this.fatal("Voice input isn't supported in this browser. Try Chrome, Edge or Safari.");
      return;
    }

    const rec = new Ctor();
    rec.lang = this.lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => this.handlers.onListening(true);

    rec.onresult = (event) => {
      let interim = "";
      let final = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) final += result[0].transcript;
        else interim += result[0].transcript;
      }
      if (final.trim()) {
        // In "once" mode the session ends with the first final transcript.
        if (this.once) this.wantRunning = false;
        this.handlers.onInterim("");
        this.handlers.onFinal(final.trim());
      } else {
        this.handlers.onInterim(interim);
      }
    };

    rec.onerror = (event) => {
      switch (event.error) {
        case "no-speech":
        case "aborted":
          return;
        case "not-allowed":
        case "service-not-allowed":
          this.fatal("Microphone access was blocked. Allow the mic in your browser's address bar and try again.");
          return;
        case "audio-capture":
          this.fatal("No microphone was found on this device.");
          return;
        case "network":
          this.fatal("Speech recognition couldn't reach the speech service. Check your internet connection.");
          return;
        case "language-not-supported":
          this.fatal("That speech language isn't supported by your browser.");
          return;
        default:
          return;
      }
    };

    rec.onend = () => {
      if (this.rec === rec) this.rec = null;
      this.handlers.onListening(false);
      this.handlers.onInterim("");
      if (!this.wantRunning) return;
      if (this.once) {
        // One utterance only: if we weren't paused for a reply, the session is over.
        if (!this.paused) {
          this.wantRunning = false;
          this.handlers.onStopped();
        }
        return;
      }
      if (!this.paused) this.schedule(250);
    };

    this.rec = rec;
    try {
      rec.start();
    } catch {
      this.rec = null;
      if (this.wantRunning && !this.paused) this.schedule(600);
    }
  }
}
