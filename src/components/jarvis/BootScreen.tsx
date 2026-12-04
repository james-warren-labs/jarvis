"use client";

import { Power } from "lucide-react";
import { Orb } from "./Orb";

type Props = {
  onStart: () => void;
  micSupported: boolean;
  ttsSupported: boolean;
};

export function BootScreen({ onStart, micSupported, ttsSupported }: Props) {
  return (
    <div className="scanline fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#01040a]/95 px-6 text-center backdrop-blur-md">
      <div className="w-48 sm:w-60">
        <Orb state="idle" onClick={onStart} label="Initialize JARVIS" />
      </div>

      <h1 className="font-hud mt-8 text-3xl font-semibold text-cyan-200 sm:text-4xl">J.A.R.V.I.S</h1>
      <p className="font-hud mt-2 text-[11px] uppercase text-cyan-300/60">Just A Rather Very Intelligent System</p>

      <button
        type="button"
        onClick={onStart}
        className="group mt-8 inline-flex items-center gap-2.5 rounded-full border border-cyan-300/50 bg-cyan-400/10 px-7 py-3 font-hud text-sm uppercase text-cyan-100 shadow-[0_0_30px_rgba(34,211,238,0.25)] transition hover:bg-cyan-400/20 hover:shadow-[0_0_44px_rgba(34,211,238,0.45)]"
      >
        <Power className="h-4 w-4" />
        Initialize
      </button>

      <p className="mt-6 max-w-sm text-sm leading-relaxed text-cyan-100/60">
        Talk to me, type to me, or show me an image. I answer with my voice, search the web, manage your tasks, notes and timers, and remember what matters to you.
      </p>

      {(!micSupported || !ttsSupported) && (
        <p className="mt-3 max-w-sm text-xs text-amber-300/80">
          {!micSupported && "Voice input isn't supported in this browser (try Chrome, Edge or Safari). Typing still works. "}
          {!ttsSupported && "Spoken replies aren't supported in this browser."}
        </p>
      )}
    </div>
  );
}
