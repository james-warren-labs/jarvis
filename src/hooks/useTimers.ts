"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TimerItem } from "@/lib/types";
import { uid } from "@/lib/util";

const KEY = "jarvis.timers.v1";

/** Countdown timers synced with PostgreSQL (/api/timers) and mirrored in localStorage. */
export function useTimers(onFire: (timer: TimerItem) => void) {
  const [timers, setTimers] = useState<TimerItem[]>([]);
  const [now, setNow] = useState(0);
  const timersRef = useRef<TimerItem[]>([]);
  const onFireRef = useRef(onFire);

  useEffect(() => {
    onFireRef.current = onFire;
  }, [onFire]);

  const commit = useCallback((next: TimerItem[]) => {
    timersRef.current = next;
    setTimers(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
  }, []);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as TimerItem[];
          if (Array.isArray(parsed)) {
            const active = parsed.filter((x) => x.endsAt > Date.now());
            commit(active);
          }
        }
      } catch {
        // ignore
      }

      fetch("/api/timers", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((json: { timers?: { id: string; label: string; seconds: number; endsAt: string }[] } | null) => {
          if (!json?.timers) return;
          const mapped: TimerItem[] = json.timers
            .map((t) => ({
              id: t.id,
              label: t.label,
              seconds: t.seconds,
              endsAt: new Date(t.endsAt).getTime(),
            }))
            .filter((t) => t.endsAt > Date.now());
          commit(mapped);
        })
        .catch(() => {
          // keep local timers if offline
        });

      setNow(Date.now());
    }, 0);

    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const due = timersRef.current.filter((x) => x.endsAt <= t);
      if (due.length > 0) {
        commit(timersRef.current.filter((x) => x.endsAt > t));
        due.forEach((d) => {
          onFireRef.current(d);
          void fetch(`/api/timers/${encodeURIComponent(d.id)}`, { method: "DELETE" }).catch(() => {});
        });
      }
    }, 500);

    return () => {
      clearTimeout(initTimer);
      clearInterval(id);
    };
  }, [commit]);

  const addTimer = useCallback(
    (seconds: number, label: string, existingId?: string, existingEndsAt?: number) => {
      const item: TimerItem = {
        id: existingId || uid(),
        label: label || "Timer",
        seconds,
        endsAt: existingEndsAt || Date.now() + seconds * 1000,
      };
      const filtered = timersRef.current.filter((x) => x.id !== item.id);
      commit([...filtered, item]);
      return item;
    },
    [commit],
  );

  const cancelTimer = useCallback(
    (id: string) => {
      commit(timersRef.current.filter((t) => t.id !== id));
      void fetch(`/api/timers/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    },
    [commit],
  );

  return { timers, now, addTimer, cancelTimer };
}
