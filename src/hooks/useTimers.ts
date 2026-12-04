"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TimerItem } from "@/lib/types";
import { uid } from "@/lib/util";

const KEY = "jarvis.timers.v1";

/** Countdown timers persisted in localStorage. Calls onFire when one completes. */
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
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TimerItem[];
        if (Array.isArray(parsed)) {
          timersRef.current = parsed;
          setTimers(parsed);
        }
      }
    } catch {
      // ignore
    }

    setNow(Date.now());
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const due = timersRef.current.filter((x) => x.endsAt <= t);
      if (due.length > 0) {
        commit(timersRef.current.filter((x) => x.endsAt > t));
        due.forEach((d) => onFireRef.current(d));
      }
    }, 500);
    return () => clearInterval(id);
  }, [commit]);

  const addTimer = useCallback(
    (seconds: number, label: string) => {
      const item: TimerItem = {
        id: uid(),
        label: label || "Timer",
        seconds,
        endsAt: Date.now() + seconds * 1000,
      };
      commit([...timersRef.current, item]);
      return item;
    },
    [commit],
  );

  const cancelTimer = useCallback(
    (id: string) => commit(timersRef.current.filter((t) => t.id !== id)),
    [commit],
  );

  return { timers, now, addTimer, cancelTimer };
}
