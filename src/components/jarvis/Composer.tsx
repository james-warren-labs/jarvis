"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AudioLines,
  Camera,
  FileText,
  Mic,
  MicOff,
  Paperclip,
  Square,
  X,
} from "lucide-react";

export type ComposerAttachment = {
  name: string;
  kind: "pdf" | "text" | "audio";
  mimeType: string;
  data?: string;
  text?: string;
};

type Props = {
  busy: boolean;
  micActive: boolean;
  micSupported: boolean;
  image: string | null;
  attachment: ComposerAttachment | null;
  onSend: (text: string) => void;
  onStop: () => void;
  onMic: () => void;
  onPickFile: (file: File) => void;
  onClearImage: () => void;
  onClearAttachment: () => void;
  onSaveVoiceMemo: (blob: Blob) => Promise<void>;
  onAttachVoiceMemo: (blob: Blob) => Promise<void>;
};

export function Composer({
  busy,
  micActive,
  micSupported,
  image,
  attachment,
  onSend,
  onStop,
  onMic,
  onPickFile,
  onClearImage,
  onClearAttachment,
  onSaveVoiceMemo,
  onAttachVoiceMemo,
}: Props) {
  const [text, setText] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [savingMemo, setSavingMemo] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recActionRef = useRef<"note" | "chat">("note");

  const canSend = !busy && (text.trim().length > 0 || Boolean(image) || Boolean(attachment));

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  useEffect(() => {
    return () => {
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      recStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const submit = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText("");
    if (areaRef.current) areaRef.current.style.height = "auto";
  };

  const openCamera = async () => {
    setCameraError("");
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      camStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setCameraError("Camera access was denied or unavailable.");
    }
  };

  const closeCamera = () => {
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    setCameraOpen(false);
    setCameraError("");
  };

  const snapPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) {
          onPickFile(new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
        }
        closeCamera();
      },
      "image/jpeg",
      0.88,
    );
  };

  const startMemo = async () => {
    if (recording || savingMemo) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recStreamRef.current = stream;
      recChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recStreamRef.current = null;
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || "audio/webm" });
        setRecording(false);
        setRecSeconds(0);
        if (blob.size < 100) return;
        if (recActionRef.current === "note") {
          setSavingMemo(true);
          try {
            await onSaveVoiceMemo(blob);
          } finally {
            setSavingMemo(false);
          }
        } else {
          await onAttachVoiceMemo(blob);
        }
      };
      rec.start();
      setRecSeconds(0);
      setRecording(true);
    } catch {
      setRecording(false);
    }
  };

  const stopMemo = (action: "note" | "chat") => {
    recActionRef.current = action;
    recorderRef.current?.stop();
  };

  const recSupported =
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const camSupported =
    typeof window !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

  return (
    <div className="px-3 pb-3 sm:px-5 sm:pb-4">
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="hud-panel w-full max-w-md overflow-hidden rounded-2xl p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-hud text-xs uppercase tracking-wider text-cyan-200">
                Camera snapshot
              </span>
              <button
                type="button"
                onClick={closeCamera}
                className="rounded-lg p-1 text-cyan-200/70 hover:bg-cyan-400/10"
                aria-label="Close camera"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {cameraError ? (
              <p className="py-10 text-center text-sm text-rose-300">{cameraError}</p>
            ) : (
              <video
                ref={videoRef}
                playsInline
                muted
                className="aspect-video w-full rounded-xl bg-black object-cover"
              />
            )}
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeCamera}
                className="rounded-lg border border-cyan-400/25 px-3 py-1.5 text-xs text-cyan-200"
              >
                Cancel
              </button>
              {!cameraError && (
                <button
                  type="button"
                  onClick={snapPhoto}
                  className="rounded-lg bg-cyan-400 px-4 py-1.5 text-xs font-medium text-slate-950 hover:bg-cyan-300"
                >
                  Capture photo
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {(image || attachment) && (
        <div className="mb-2 flex flex-wrap gap-2">
          {image && (
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image}
                alt="Attachment preview"
                className="h-16 w-16 rounded-lg border border-cyan-400/30 object-cover"
              />
              <button
                type="button"
                onClick={onClearImage}
                className="absolute -right-2 -top-2 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-cyan-100 ring-1 ring-cyan-400/40"
                aria-label="Remove image"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {attachment && (
            <div className="relative flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-2 pr-7 text-xs text-cyan-100">
              {attachment.kind === "audio" ? (
                <AudioLines className="h-4 w-4 text-cyan-300" />
              ) : (
                <FileText className="h-4 w-4 text-cyan-300" />
              )}
              <span className="max-w-[200px] truncate">{attachment.name}</span>
              <button
                type="button"
                onClick={onClearAttachment}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-cyan-200/70 hover:text-cyan-50"
                aria-label="Remove attachment"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {recording && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
          <span className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
            Recording voice memo · {Math.floor(recSeconds / 60)}:
            {String(recSeconds % 60).padStart(2, "0")}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => stopMemo("note")}
              className="rounded-lg bg-cyan-400/20 px-2.5 py-1 text-cyan-100 ring-1 ring-cyan-400/40 hover:bg-cyan-400/30"
            >
              Save to Notes
            </button>
            <button
              type="button"
              onClick={() => stopMemo("chat")}
              className="rounded-lg bg-emerald-400/20 px-2.5 py-1 text-emerald-100 ring-1 ring-emerald-400/40 hover:bg-emerald-400/30"
            >
              Ask JARVIS
            </button>
          </div>
        </div>
      )}

      <div className="hud-panel flex items-end gap-1 rounded-2xl p-1.5">
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.py,.html,.css,.sql,.log,.yaml,.yml,.xml"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onPickFile(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="grid h-10 w-9 shrink-0 place-items-center rounded-xl text-cyan-200/70 transition hover:bg-cyan-400/10 hover:text-cyan-100 disabled:opacity-40"
          aria-label="Attach image, PDF, or text file"
          title="Attach image, PDF, or text/code file"
        >
          <Paperclip className="h-4.5 w-4.5" />
        </button>

        {camSupported && (
          <button
            type="button"
            onClick={() => void openCamera()}
            disabled={busy}
            className="hidden h-10 w-9 shrink-0 place-items-center rounded-xl text-cyan-200/70 transition hover:bg-cyan-400/10 hover:text-cyan-100 disabled:opacity-40 sm:grid"
            aria-label="Take a photo with camera"
            title="Camera snapshot"
          >
            <Camera className="h-4.5 w-4.5" />
          </button>
        )}

        {recSupported && (
          <button
            type="button"
            onClick={() => (recording ? stopMemo("note") : void startMemo())}
            disabled={busy || savingMemo}
            className={`grid h-10 w-9 shrink-0 place-items-center rounded-xl transition disabled:opacity-40 ${
              recording
                ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/50"
                : "text-cyan-200/70 hover:bg-cyan-400/10 hover:text-cyan-100"
            }`}
            aria-label={recording ? "Stop voice memo" : "Record voice memo"}
            title={savingMemo ? "Transcribing memo…" : "Record voice memo (save to Notes or ask JARVIS)"}
          >
            <AudioLines className="h-4.5 w-4.5" />
          </button>
        )}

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
          title={
            micSupported
              ? micActive
                ? "Stop listening"
                : "Talk to JARVIS"
              : "Voice input isn't supported in this browser"
          }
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
