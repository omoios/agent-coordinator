import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useSessions } from "../hooks/useSessions.js";

/**
 * ⌘K command palette — fuzzy match over current sessions. Mounted at
 * the layout level so it's always available behind the keyboard
 * shortcut.
 */
export function CommandPalette() {
  const { rows } = useSessions();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Global ⌘K / Ctrl+K to toggle.
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
        setQuery("");
        setCursor(0);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const matches = useMemo(() => {
    if (!query.trim()) return rows.slice(0, 12);
    const q = query.toLowerCase();
    return rows
      .map((r) => {
        const t = (r.title || "").toLowerCase();
        // Score: exact substring > sequential characters > nothing.
        if (t.includes(q)) return { row: r, score: 100 - t.indexOf(q) };
        let qi = 0;
        for (const c of t) {
          if (c === q[qi]) qi++;
          if (qi === q.length) return { row: r, score: 50 - (t.length - q.length) };
        }
        return null;
      })
      .filter((x): x is { row: typeof rows[number]; score: number } => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((x) => x.row);
  }, [query, rows]);

  function pick(index: number) {
    const row = matches[index];
    if (!row) return;
    setOpen(false);
    navigate({ to: "/sessions/$id", params: { id: row.id } });
  }

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/70 pt-32"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          placeholder="Search sessions…"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setCursor((c) => Math.min(c + 1, matches.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setCursor((c) => Math.max(c - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              pick(cursor);
            }
          }}
          className="w-full border-b border-zinc-800 bg-transparent px-4 py-3 text-sm outline-none placeholder:text-zinc-600"
        />
        <div className="max-h-72 overflow-y-auto py-1">
          {matches.length === 0 ? (
            <p className="px-4 py-3 text-sm text-zinc-500">No matches.</p>
          ) : (
            matches.map((row, i) => (
              <button
                key={row.id}
                onMouseEnter={() => setCursor(i)}
                onClick={() => pick(i)}
                className={`flex w-full items-center justify-between px-4 py-2 text-left text-sm ${
                  i === cursor ? "bg-zinc-800/80" : "hover:bg-zinc-900"
                }`}
              >
                <span className="truncate">{row.title || "untitled"}</span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {row.id.slice(0, 8)}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
