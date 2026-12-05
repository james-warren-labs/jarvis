"use client";

import { useState } from "react";
import { Download, MessageSquare, Plus, Search, Trash2 } from "lucide-react";
import { useList } from "@/hooks/useList";
import type { ConversationItem } from "@/lib/types";
import { timeAgo } from "@/lib/util";

type Props = {
  token: number;
  currentId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
};

export function History({ token, currentId, onSelect, onNew, onDelete }: Props) {
  const { items, setItems, loading } = useList<ConversationItem>(
    "/api/conversations",
    "conversations",
    token,
  );
  const [query, setQuery] = useState("");

  const filtered = query.trim()
    ? items.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()))
    : items;

  const exportMarkdown = async (c: ConversationItem) => {
    try {
      const res = await fetch(`/api/conversations/${c.id}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        messages?: { role: string; content: string; createdAt?: string }[];
      };
      const lines = [
        `# ${c.title}`,
        "",
        ...(json.messages ?? []).map(
          (m) => `### ${m.role === "assistant" ? "JARVIS" : "You"}\n\n${m.content}\n`,
        ),
      ];
      const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${c.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48) || "jarvis-chat"}.md`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignore export errors
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 p-3">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-400/10 py-2.5 text-sm font-medium text-cyan-100 transition hover:bg-cyan-400/20"
        >
          <Plus className="h-4 w-4" /> New conversation
        </button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cyan-300/45" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search history…"
            className="hud-input w-full rounded-lg py-1.5 pl-8 pr-2.5 text-xs"
          />
        </div>
      </div>
      <p className="px-4 pb-1 font-hud text-[10px] uppercase text-cyan-300/50">History</p>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
        {!loading && filtered.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-cyan-200/45">
            {query ? "No matching conversations." : "Your conversations will appear here."}
          </li>
        )}
        {filtered.map((c) => (
          <li key={c.id} className="group relative">
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              className={`flex w-full items-start gap-2 rounded-lg px-3 py-2 pr-14 text-left transition ${
                c.id === currentId
                  ? "bg-cyan-400/15 text-cyan-50 ring-1 ring-cyan-300/30"
                  : "text-cyan-100/75 hover:bg-cyan-400/8"
              }`}
            >
              <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300/60" />
              <span className="min-w-0">
                <span className="block truncate text-sm">{c.title}</span>
                <span className="block text-[11px] text-cyan-200/40">{timeAgo(c.updatedAt)}</span>
              </span>
            </button>
            <div className="absolute right-1.5 top-2 flex items-center gap-0.5 opacity-0 transition focus-within:opacity-100 group-hover:opacity-100">
              <button
                type="button"
                onClick={() => void exportMarkdown(c)}
                className="rounded-md p-1.5 text-cyan-200/50 transition hover:bg-cyan-400/10 hover:text-cyan-100"
                aria-label="Export conversation as Markdown"
                title="Export Markdown"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setItems((prev) => prev.filter((x) => x.id !== c.id));
                  onDelete(c.id);
                }}
                className="rounded-md p-1.5 text-cyan-200/40 transition hover:bg-red-400/10 hover:text-red-300"
                aria-label="Delete conversation"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
