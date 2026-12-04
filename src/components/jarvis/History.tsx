"use client";

import { MessageSquare, Plus, Trash2 } from "lucide-react";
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
  const { items, setItems, loading } = useList<ConversationItem>("/api/conversations", "conversations", token);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-3">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-400/10 py-2.5 text-sm font-medium text-cyan-100 transition hover:bg-cyan-400/20"
        >
          <Plus className="h-4 w-4" /> New conversation
        </button>
      </div>
      <p className="px-4 pb-1 font-hud text-[10px] uppercase text-cyan-300/50">History</p>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
        {!loading && items.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-cyan-200/45">Your conversations will appear here.</li>
        )}
        {items.map((c) => (
          <li key={c.id} className="group relative">
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              className={`flex w-full items-start gap-2 rounded-lg px-3 py-2 pr-9 text-left transition ${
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
            <button
              type="button"
              onClick={() => {
                setItems((prev) => prev.filter((x) => x.id !== c.id));
                onDelete(c.id);
              }}
              className="absolute right-1.5 top-2 rounded-md p-1.5 text-cyan-200/40 opacity-0 transition hover:bg-red-400/10 hover:text-red-300 focus:opacity-100 group-hover:opacity-100"
              aria-label="Delete conversation"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
