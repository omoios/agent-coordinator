import { useEffect, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import type { SessionRow } from "@agent-coordinator/sdk";
import { useClient } from "../hooks/useClient.js";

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
  const client = useClient();
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    async function load() {
      try {
        const sessions = await client!.sessions.list();
        if (cancelled) return;
        setRows(sessions.map((s) => s.row as SessionRow));
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    const t = setInterval(load, 30_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [client]);

  const groups = groupSessions(rows);
  const activeId = location.pathname.match(/^\/sessions\/([^/]+)/)?.[1];

  return (
    <aside className="flex w-64 shrink-0 flex-col gap-2 border-r border-zinc-900 bg-zinc-950 px-3 py-4">
      <div className="flex items-center justify-between px-1">
        <span className="text-sm font-semibold tracking-tight">
          agent-coordinator
        </span>
        <Link
          to="/settings"
          className="text-xs text-zinc-500 hover:text-zinc-300"
        >
          ⚙
        </Link>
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
        {error && (
          <p className="px-1 text-xs text-red-400">{error}</p>
        )}
        {groups.map((g) => (
          <div key={g.label} className="mt-3 first:mt-0">
            <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              {g.label}
            </p>
            <div className="flex flex-col gap-0.5">
              {g.rows.map((r) => (
                <Link
                  key={r.id}
                  to="/sessions/$id"
                  params={{ id: r.id }}
                  className={`truncate rounded px-2 py-1.5 text-sm ${
                    activeId === r.id
                      ? "bg-zinc-800 text-zinc-100"
                      : "text-zinc-300 hover:bg-zinc-900/60"
                  }`}
                >
                  {r.title || "untitled"}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
