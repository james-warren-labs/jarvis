"use client";

import { useCallback, useEffect, useState } from "react";

/** Fetches `{ [field]: T[] }` from a JSON endpoint and refetches when `token` changes. */
export function useList<T>(url: string, field: string, token: number) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error("request failed");
      const json = (await res.json()) as Record<string, T[]>;
      setItems(json[field] ?? []);
    } catch {
      // keep whatever we had
    } finally {
      setLoading(false);
    }
  }, [url, field]);

  useEffect(() => {
    const id = setTimeout(() => {
      void reload();
    }, 0);
    return () => clearTimeout(id);
  }, [reload, token]);

  return { items, setItems, loading, reload };
}
