import { useEffect, useState, useCallback } from "react";
import type { SessionRow } from "@agent-coordinator/sdk";
import { useClient } from "./useClient.js";

interface SessionsState {
  rows: SessionRow[];
  loading: boolean;
  error: string | null;
}

/**
 * Shared sessions list. Polls every 30 s and on window focus. Exposes
 * a `refresh()` callback so mutating actions (delete, rename, create)
 * can force an immediate refetch instead of waiting for the timer.
 */
export function useSessions(): SessionsState & { refresh: () => Promise<void> } {
  const client = useClient();
  const [state, setState] = useState<SessionsState>({
    rows: [],
    loading: true,
    error: null,
  });

  const load = useCallback(async () => {
    if (!client) return;
    try {
      const sessions = await client.sessions.list();
      setState({
        rows: sessions.map((s) => s.row as SessionRow),
        loading: false,
        error: null,
      });
    } catch (err) {
      setState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, [client]);

  useEffect(() => {
    if (!client) return;
    void load();
    const t = setInterval(load, 30_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [client, load]);

  return { ...state, refresh: load };
}
