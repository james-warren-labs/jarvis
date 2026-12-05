"use client";

import type { CSSProperties } from "react";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

type Props = {
  state: OrbState;
  onClick: () => void;
  label: string;
  audioLevel?: number;
};

const TICKS = Array.from({ length: 72 }, (_, i) => i);

export function Orb({ state, onClick, label, audioLevel = 0 }: Props) {
  const energy = state === "listening" ? Math.min(1, Math.max(0, audioLevel)) : 0;
  const style = {
    "--orb-energy": energy,
    transform: energy > 0 ? `scale(${(1 + energy * 0.08).toFixed(3)})` : undefined,
  } as CSSProperties;

  return (
    <button
      type="button"
      className="orb"
      data-state={state}
      onClick={onClick}
      aria-label={label}
      title={label}
      style={style}
    >
      <span
        className="orb-glow"
        style={
          energy > 0
            ? {
                opacity: 0.45 + energy * 0.5,
                transform: `scale(${(1 + energy * 0.16).toFixed(3)})`,
              }
            : undefined
        }
      />
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <radialGradient id="orbCore" cx="50%" cy="45%" r="60%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.55" />
            <stop offset="60%" stopColor="currentColor" stopOpacity="0.14" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
          </radialGradient>
        </defs>

        <g className="orb-ring orb-ring-1">
          <circle cx="100" cy="100" r="97" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1" strokeDasharray="1 5" />
          {TICKS.map((i) => (
            <line
              key={i}
              x1="100"
              y1="1.5"
              x2="100"
              y2={i % 6 === 0 ? 8 : 4.5}
              stroke="currentColor"
              strokeOpacity={i % 6 === 0 ? 0.8 : 0.35}
              strokeWidth={i % 6 === 0 ? 1.4 : 0.8}
              transform={`rotate(${i * 5} 100 100)`}
            />
          ))}
        </g>

        <g className="orb-ring orb-ring-2">
          <circle cx="100" cy="100" r="84" fill="none" stroke="currentColor" strokeOpacity="0.75" strokeWidth="2" strokeDasharray="52 14 10 14" strokeLinecap="round" />
        </g>

        <g className="orb-ring orb-ring-3">
          <circle cx="100" cy="100" r="71" fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.4" strokeDasharray="120 26" strokeLinecap="round" />
        </g>

        <g className="orb-core">
          <circle cx="100" cy="100" r="58" fill="url(#orbCore)" stroke="currentColor" strokeOpacity="0.9" strokeWidth="1.5" />
          <circle cx="100" cy="100" r="46" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
          <circle cx="100" cy="100" r="34" fill="rgb(2 10 18 / 0.55)" stroke="currentColor" strokeOpacity="0.6" strokeWidth="1" />
        </g>
      </svg>

      <span className="orb-bars" aria-hidden="true">
        <span className="orb-bar" />
        <span className="orb-bar" />
        <span className="orb-bar" />
        <span className="orb-bar" />
        <span className="orb-bar" />
      </span>
    </button>
  );
}
