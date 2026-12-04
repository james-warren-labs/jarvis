"use client";

import { useRef, useState } from "react";
import { ArrowUp, ImagePlus, Mic, MicOff, Square, X } from "lucide-react";

type Props = {
  busy: boolean;
  micActive: boolean;
  micSupported: boolean;
  image: string | null;
  onSend: (text: string) => void;
  onStop: () => void;
  onMic: () => void;
  onPickImage: (file: File) => void;
  onClearImage: () => void;
};

export function Composer({
  busy,
  micActive,
  micSupported,
  image,
  onSend,
  onStop,
  onMic,
  onPickImage,
  onClearImage,
}: Props) {
  const [text, setText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const canSend = !busy && (text.trim().length > 0 || Boolean(image));

  const submit = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText("");
    if (areaRef.current) areaRef.current.style.height = "auto";
  };

  return (
    <div className="px-3 pb-3 sm:px-5 sm:pb-4">
      {image && (
        <div className="mb-2 flex">
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="Attachment preview" className="h-16 w-16 rounded-lg border border-cyan-400/30 object-cover" />
            <button
              type="button"
              onClick={onClearImage}
              className="absolute -right-2 -top-2 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-cyan-100 ring-1 ring-cyan-400/40"
              aria-label="Remove image"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      <div className="hud-panel flex items-end gap-1.5 rounded-2xl p-1.5">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onPickImage(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-cyan-200/70 transition hover:bg-cyan-400/10 hover:text-cyan-100 disabled:opacity-40"
          aria-label="Attach an image"
          title="Attach an image for JARVIS to analyse"
        >
          <ImagePlus className="h-5 w-5" />
        </button>

        <textarea
          ref={areaRef}
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(e.target.scrollHeight, 132)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="Ask JARVIS anything…"
          className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-2 py-2.5 text-[0.95rem] text-cyan-50 outline-none placeholder:text-cyan-200/35"
          aria-label="Message"
        />

        <button
          type="button"
          onClick={onMic}
          disabled={!micSupported}
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl transition disabled:opacity-40 ${
            micActive
              ? "bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-300/50"
              : "text-cyan-200/70 hover:bg-cyan-400/10 hover:text-cyan-100"
          }`}
          aria-label={micActive ? "Stop listening" : "Start listening"}
          title={micSupported ? (micActive ? "Stop listening" : "Talk to JARVIS") : "Voice input isn't supported in this browser"}
        >
          {micActive ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>

        {busy ? (
          <button
            type="button"
            onClick={onStop}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/40 transition hover:bg-amber-400/30"
            aria-label="Stop"
            title="Stop"
          >
            <Square className="h-4 w-4 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={!canSend}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-cyan-400 text-slate-950 transition hover:bg-cyan-300 disabled:bg-cyan-400/20 disabled:text-cyan-200/40"
            aria-label="Send"
            title="Send"
          >
            <ArrowUp className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );
}
