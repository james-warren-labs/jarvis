"use client";

import { useState } from "react";
import { BellOff, Check, Download, Plus, Trash2, X } from "lucide-react";
import { useList } from "@/hooks/useList";
import type { MemoryItem, NoteItem, TaskItem, TimerItem } from "@/lib/types";
import { formatCountdown, timeAgo } from "@/lib/util";

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-6 text-center text-sm text-cyan-200/45">{children}</p>;
}

const PRIORITY_STYLE: Record<string, string> = {
  high: "bg-red-400",
  medium: "bg-amber-300",
  low: "bg-emerald-300",
};

/* ------------------------------------------------------------------ Tasks */

export function TasksPanel({ token }: { token: number }) {
  const { items, setItems, loading, reload } = useList<TaskItem>("/api/tasks", "tasks", token);
  const [title, setTitle] = useState("");

  const add = async () => {
    const value = title.trim();
    if (!value) return;
    setTitle("");
    await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: value }),
    });
    void reload();
  };

  const toggle = async (task: TaskItem) => {
    setItems((prev) => prev.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t)));
    await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: !task.done }),
    });
    void reload();
  };

  const remove = async (task: TaskItem) => {
    setItems((prev) => prev.filter((t) => t.id !== task.id));
    await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
  };

  const pending = items.filter((t) => !t.done).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        className="flex gap-2 p-3"
      >
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a task…"
          className="hud-input min-w-0 flex-1 rounded-lg px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={!title.trim()}
          className="grid h-9 w-9 place-items-center rounded-lg bg-cyan-400 text-slate-950 transition hover:bg-cyan-300 disabled:opacity-40"
          aria-label="Add task"
        >
          <Plus className="h-4 w-4" />
        </button>
      </form>
      <p className="px-4 pb-1 font-hud text-[10px] uppercase text-cyan-300/50">
        {pending} pending · {items.length - pending} done
      </p>
      <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
        {!loading && items.length === 0 && <Empty>No tasks yet. Say “add a task to…”</Empty>}
        {items.map((task) => (
          <li
            key={task.id}
            className="group flex items-start gap-2.5 rounded-lg border border-cyan-400/10 bg-black/20 px-2.5 py-2"
          >
            <button
              type="button"
              onClick={() => void toggle(task)}
              className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border transition ${
                task.done
                  ? "border-emerald-300/60 bg-emerald-400/25 text-emerald-200"
                  : "border-cyan-300/40 text-transparent hover:border-cyan-200"
              }`}
              aria-label={task.done ? "Mark as pending" : "Mark as done"}
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <div className="min-w-0 flex-1">
              <p className={`break-words text-sm ${task.done ? "text-cyan-200/40 line-through" : "text-cyan-50"}`}>
                {task.title}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-cyan-200/45">
                <span className={`inline-block h-1.5 w-1.5 rounded-full ${PRIORITY_STYLE[task.priority] ?? "bg-amber-300"}`} />
                {task.priority}
                {task.due ? ` · due ${task.due}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void remove(task)}
              className="rounded-md p-1 text-cyan-200/40 opacity-60 transition hover:bg-red-400/10 hover:text-red-300 group-hover:opacity-100"
              aria-label="Delete task"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ Notes */

export function NotesPanel({ token }: { token: number }) {
  const { items, setItems, loading, reload } = useList<NoteItem>("/api/notes", "notes", token);
  const [content, setContent] = useState("");

  const add = async () => {
    const value = content.trim();
    if (!value) return;
    setContent("");
    await fetch("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: value }),
    });
    void reload();
  };

  const remove = async (note: NoteItem) => {
    setItems((prev) => prev.filter((n) => n.id !== note.id));
    await fetch(`/api/notes/${note.id}`, { method: "DELETE" });
  };

  const exportNotes = () => {
    if (items.length === 0) return;
    const md = items
      .map((n) => `## ${n.title}\n\n${n.content}\n\n_${new Date(n.createdAt).toLocaleString()}_\n`)
      .join("\n---\n\n");
    const blob = new Blob([`# JARVIS Notes\n\n${md}`], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "jarvis-notes.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        className="space-y-2 p-3"
      >
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={3}
          placeholder="Jot something down…"
          className="hud-input w-full resize-none rounded-lg px-3 py-2 text-sm"
        />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={!content.trim()}
            className="flex-1 rounded-lg bg-cyan-400 py-2 text-sm font-medium text-slate-950 transition hover:bg-cyan-300 disabled:opacity-40"
          >
            Save note
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={exportNotes}
              className="grid w-10 place-items-center rounded-lg border border-cyan-400/25 bg-cyan-400/10 text-cyan-100 transition hover:bg-cyan-400/20"
              aria-label="Export notes as Markdown"
              title="Export notes (.md)"
            >
              <Download className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>
      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {!loading && items.length === 0 && <Empty>No notes yet. Say “take a note…”</Empty>}
        {items.map((note) => (
          <li key={note.id} className="group rounded-lg border border-cyan-400/10 bg-black/20 p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="break-words text-sm font-medium text-cyan-100">{note.title}</p>
              <button
                type="button"
                onClick={() => void remove(note)}
                className="rounded-md p-1 text-cyan-200/40 opacity-60 transition hover:bg-red-400/10 hover:text-red-300 group-hover:opacity-100"
                aria-label="Delete note"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {note.content !== note.title && (
              <p className="mt-1 whitespace-pre-wrap break-words text-[13px] text-cyan-100/75">{note.content}</p>
            )}
            <p className="mt-1.5 text-[11px] text-cyan-200/40">{timeAgo(note.createdAt)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ----------------------------------------------------------------- Memory */

export function MemoryPanel({ token }: { token: number }) {
  const { items, setItems, loading, reload } = useList<MemoryItem>("/api/memories", "memories", token);
  const [fact, setFact] = useState("");

  const add = async () => {
    const value = fact.trim();
    if (!value) return;
    setFact("");
    await fetch("/api/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fact: value }),
    });
    void reload();
  };

  const remove = async (item: MemoryItem) => {
    setItems((prev) => prev.filter((m) => m.id !== item.id));
    await fetch(`/api/memories/${item.id}`, { method: "DELETE" });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="px-4 pt-3 text-[13px] leading-relaxed text-cyan-200/60">
        JARVIS remembers these facts in every conversation. Say “remember that my name is…” or add one here.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        className="flex gap-2 p-3"
      >
        <input
          value={fact}
          onChange={(e) => setFact(e.target.value)}
          placeholder="e.g. I live in Pune"
          className="hud-input min-w-0 flex-1 rounded-lg px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={!fact.trim()}
          className="grid h-9 w-9 place-items-center rounded-lg bg-cyan-400 text-slate-950 transition hover:bg-cyan-300 disabled:opacity-40"
          aria-label="Add memory"
        >
          <Plus className="h-4 w-4" />
        </button>
      </form>
      <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
        {!loading && items.length === 0 && <Empty>Nothing remembered yet.</Empty>}
        {items.map((item) => (
          <li
            key={item.id}
            className="group flex items-start gap-2 rounded-lg border border-cyan-400/10 bg-black/20 px-3 py-2"
          >
            <p className="min-w-0 flex-1 break-words text-sm text-cyan-50">{item.fact}</p>
            <button
              type="button"
              onClick={() => void remove(item)}
              className="rounded-md p-1 text-cyan-200/40 opacity-60 transition hover:bg-red-400/10 hover:text-red-300 group-hover:opacity-100"
              aria-label="Forget this"
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ----------------------------------------------------------------- Timers */

const QUICK = [
  { label: "1 min", seconds: 60 },
  { label: "5 min", seconds: 300 },
  { label: "10 min", seconds: 600 },
  { label: "25 min", seconds: 1500 },
];

export function TimersPanel({
  timers,
  now,
  onAdd,
  onCancel,
}: {
  timers: TimerItem[];
  now: number;
  onAdd: (seconds: number, label: string) => void;
  onCancel: (id: string) => void;
}) {
  const [minutes, setMinutes] = useState("");
  const [label, setLabel] = useState("");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 p-3">
        <div className="grid grid-cols-4 gap-1.5">
          {QUICK.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => onAdd(q.seconds, q.label)}
              className="rounded-lg border border-cyan-400/20 bg-cyan-400/5 py-2 text-xs text-cyan-100 transition hover:border-cyan-300/60 hover:bg-cyan-400/15"
            >
              {q.label}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const m = Number(minutes);
            if (!Number.isFinite(m) || m <= 0) return;
            onAdd(Math.round(m * 60), label.trim() || `${m} min`);
            setMinutes("");
            setLabel("");
          }}
          className="flex gap-2"
        >
          <input
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            inputMode="decimal"
            placeholder="Min"
            className="hud-input w-16 rounded-lg px-2 py-2 text-sm"
            aria-label="Minutes"
          />
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (optional)"
            className="hud-input min-w-0 flex-1 rounded-lg px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="grid h-9 w-9 place-items-center rounded-lg bg-cyan-400 text-slate-950 transition hover:bg-cyan-300"
            aria-label="Start timer"
          >
            <Plus className="h-4 w-4" />
          </button>
        </form>
        <p className="text-[12px] text-cyan-200/50">Or just say “remind me in 20 minutes to stretch”.</p>
      </div>

      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {timers.length === 0 && <Empty>No active timers.</Empty>}
        {timers.map((t) => {
          const remaining = t.endsAt - now;
          const pct = Math.min(100, Math.max(0, (1 - remaining / (t.seconds * 1000)) * 100));
          return (
            <li key={t.id} className="rounded-lg border border-cyan-400/15 bg-black/25 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-cyan-100">{t.label}</p>
                  <p className="font-hud text-xl tabular-nums text-cyan-300">{now ? formatCountdown(remaining) : "--:--"}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onCancel(t.id)}
                  className="rounded-md p-1.5 text-cyan-200/50 transition hover:bg-red-400/10 hover:text-red-300"
                  aria-label="Cancel timer"
                >
                  <BellOff className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-cyan-400/10">
                <div className="h-full rounded-full bg-cyan-400 transition-[width] duration-500" style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
