"use client";

/**
 * Opens a passive microphone analyser stream to drive live orb energy (0..1).
 * Safely no-ops if permissions or AudioContext are unavailable.
 */
export async function startMicLevelMonitor(onLevel: (level: number) => void): Promise<() => void> {
  if (
    typeof window === "undefined" ||
    !navigator.mediaDevices?.getUserMedia ||
    (!window.AudioContext &&
      !(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
  ) {
    return () => {};
  }

  let closed = false;
  let raf = 0;
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;

  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (closed) {
      stream.getTracks().forEach((t) => t.stop());
      return () => {};
    }

    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return () => {};
    ctx = new Ctor();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    let smoothed = 0;

    const tick = () => {
      if (closed) return;
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) sum += data[i];
      const avg = sum / data.length / 255;
      const normalized = Math.min(1, avg * 3.2);
      smoothed = smoothed * 0.65 + normalized * 0.35;
      onLevel(smoothed);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  } catch {
    onLevel(0);
  }

  return () => {
    closed = true;
    if (raf) cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
    onLevel(0);
  };
}
