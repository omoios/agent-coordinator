import { useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import type { SessionRow } from "@agent-coordinator/sdk";
import { useClient } from "../hooks/useClient.js";
import { useSessions } from "../hooks/useSessions.js";

interface SessionGroup {
  label: string;
  rows: SessionRow[];
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function groupSessions(rows: SessionRow[]): SessionGroup[] {
  const now = Date.now();
  const groups: Record<string, SessionRow[]> = {
    Today: [],
    Yesterday: [],
    "Last 7 days": [],
    Older: [],
  };
  for (const r of rows) {
    const t = new Date(r.updatedAt).getTime();
    const age = now - t;
    if (age < DAY_MS) groups["Today"]!.push(r);
    else if (age < 2 * DAY_MS) groups["Yesterday"]!.push(r);
    else if (age < 7 * DAY_MS) groups["Last 7 days"]!.push(r);
    else groups["Older"]!.push(r);
  }
  return Object.entries(groups)
    .filter(([, v]) => v.length > 0)
    .map(([label, rows]) => ({ label, rows }));
}

export function Sidebar() {
  const { rows, loading, error } = useSessions();
  const location = useLocation();
  const groups = groupSessions(rows);
  const activeId = location.pathname.match(/^\/sessions\/([^/]+)/)?.[1];

  return (
    <aside className="flex w-64 shrink-0 flex-col gap-2 border-r border-zinc-900 bg-zinc-950 px-3 py-4">
      <div className="flex items-center justify-between px-1">
        <span className="text-sm font-semibold tracking-tight">
          agent-coordinator
        </span>
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <Link
            to="/runs"
            title="Run History"
            aria-label="Run History"
            className="hover:text-zinc-300"
          >
            ☷
          </Link>
          <Link
            to="/secrets"
            title="Secrets"
            aria-label="Secrets"
            className="hover:text-zinc-300"
          >
            ⊞
          </Link>
          <Link
            to="/environments"
            title="Environments"
            aria-label="Environments"
            className="hover:text-zinc-300"
          >
            ❏
          </Link>
          <Link
            to="/settings"
            title="Settings"
            aria-label="Settings"
            className="hover:text-zinc-300"
          >
            ⚙
          </Link>
        </div>
      </div>

      <Link
        to="/new"
        className="mt-1 flex items-center justify-center rounded border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-900"
      >
        + New session
      </Link>

      <div className="mt-2 flex-1 overflow-y-auto">
        {loading && rows.length === 0 && (
          <p className="px-1 text-xs text-zinc-500">Loading…</p>
        )}
        {error && <p className="px-1 text-xs text-red-400">{error}</p>}
        {groups.map((g) => (
          <div key={g.label} className="mt-3 first:mt-0">
            <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              {g.label}
            </p>
            <div className="flex flex-col gap-0.5">
              {g.rows.map((r) => (
                <SidebarRow
                  key={r.id}
                  row={r}
                  active={activeId === r.id}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-zinc-900 pt-2">
        <p className="px-1 text-[10px] text-zinc-600">
          ⌘K · open command palette
        </p>
      </div>
    </aside>
  );
}

function SidebarRow({ row, active }: { row: SessionRow; active: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(row.title);
  const client = useClient();
  const { refresh } = useSessions();
  const navigate = useNavigate();
  const location = useLocation();

  async function commitRename() {
    if (!client) return;
    const next = draft.trim();
    setRenaming(false);
    if (!next || next === row.title) return;
    try {
      await client.sessions.update(row.id, { title: next });
      await refresh();
    } catch {
      // Best-effort — the next refresh will reconcile if it failed.
      await refresh();
    }
  }

  async function doDelete() {
    if (!client) return;
    if (!confirm(`Delete session "${row.title}"?`)) return;
    try {
      await client.sessions.delete(row.id);
      // If the deleted session is currently open, navigate home.
      if (location.pathname.includes(row.id)) {
        navigate({ to: "/" });
      }
      await refresh();
    } catch {
      await refresh();
    }
  }

  if (renaming) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitRename}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitRename();
          else if (e.key === "Escape") {
            setDraft(row.title);
            setRenaming(false);
          }
        }}
        className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100 outline-none"
      />
    );
  }

  return (
    <div
      className="group relative"
      onMouseLeave={() => setMenuOpen(false)}
    >
      <Link
        to="/sessions/$id"
        params={{ id: row.id }}
        className={`flex items-center gap-1 truncate rounded px-2 py-1.5 text-sm ${
          active ? "bg-zinc-800 text-zinc-100" : "text-zinc-300 hover:bg-zinc-900/60"
        }`}
      >
        <span className="flex-1 truncate">{row.title || "untitled"}</span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          className="hidden text-zinc-500 hover:text-zinc-200 group-hover:inline"
          aria-label="Session menu"
        >
          ⋯
        </button>
      </Link>
      {menuOpen && (
        <div className="absolute right-0 top-full z-10 mt-1 w-32 overflow-hidden rounded border border-zinc-700 bg-zinc-900 text-sm shadow-lg">
          <button
            className="block w-full px-3 py-1.5 text-left text-zinc-200 hover:bg-zinc-800"
            onClick={() => {
              setDraft(row.title);
              setMenuOpen(false);
              setRenaming(true);
            }}
          >
            Rename
          </button>
          <button
            className="block w-full px-3 py-1.5 text-left text-red-400 hover:bg-zinc-800"
            onClick={() => {
              setMenuOpen(false);
              void doDelete();
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
