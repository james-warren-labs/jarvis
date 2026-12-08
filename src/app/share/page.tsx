"use client";

import { useEffect } from "react";

/**
 * PWA share target. Android/iOS share sheets post here as
 * /share?title=...&text=...&url=..., and we hand the payload to the console at
 * /?shared=... which sends it to JARVIS automatically.
 */
export default function SharePage() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const text = [params.get("title"), params.get("text"), params.get("url")]
      .map((part) => (part ?? "").trim())
      .filter(Boolean)
      .join("\n");
    const target = text ? `/?shared=${encodeURIComponent(text.slice(0, 4000))}` : "/";
    window.location.replace(target);
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-[#02060d] px-6 text-center">
      <div>
        <p className="font-hud text-sm tracking-[0.28em] text-cyan-200 uppercase">J.A.R.V.I.S</p>
        <p className="mt-3 text-sm text-cyan-100/70">Handing this to JARVIS…</p>
      </div>
    </main>
  );
}
