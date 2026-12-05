"use client";

import { useState, type FormEvent } from "react";
import { Lock, ShieldCheck } from "lucide-react";

type Props = {
  onUnlocked: () => void;
};

export function LockScreen({ onUnlocked }: Props) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(json.error || "Incorrect passcode.");
        return;
      }
      onUnlocked();
    } catch {
      setError("Could not reach server.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#02060d]/95 p-4 backdrop-blur-md">
      <form
        onSubmit={submit}
        className="hud-panel w-full max-w-sm rounded-2xl p-6 text-center shadow-2xl"
      >
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-cyan-400/30 bg-cyan-400/10 text-cyan-300">
          <Lock className="h-5 w-5" />
        </div>
        <h2 className="font-hud text-sm tracking-[0.26em] text-cyan-100 uppercase">
          J.A.R.V.I.S Access Lock
        </h2>
        <p className="mt-1.5 text-xs text-cyan-200/60">
          Enter your access passcode to unlock this console.
        </p>

        <input
          type="password"
          autoFocus
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          placeholder="Passcode"
          className="mt-5 w-full rounded-xl border border-cyan-400/20 bg-black/40 px-4 py-2.5 text-center text-sm tracking-widest text-cyan-50 outline-none placeholder:tracking-normal placeholder:text-cyan-200/30 focus:border-cyan-400/50"
        />

        {error && <p className="mt-2.5 text-xs text-rose-300">{error}</p>}

        <button
          type="submit"
          disabled={!passcode.trim() || submitting}
          className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/35 bg-cyan-400/15 px-4 py-2.5 text-sm font-medium text-cyan-100 hover:bg-cyan-400/25 disabled:opacity-45"
        >
          <ShieldCheck className="h-4 w-4" />
          {submitting ? "Verifying…" : "Unlock"}
        </button>
      </form>
    </div>
  );
}
