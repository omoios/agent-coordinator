import { useCallback, useEffect, useState } from "react";
import type { RunRow } from "@agent-coordinator/sdk";
import { useClient } from "./useClient.js";

interface RunsState {
  rows: RunRow[];
  loading: boolean;
  error: string | null;
}

/**
 * Durable run history for the current org (T2 `GET /api/runs`). Polls every
 * 30 s and on window focus so a freshly-completed run surfaces without a manual
 * reload. Tenant scoping is enforced server-side — this only ever sees the
 * caller's org.
 */
export function useRuns(): RunsState & { refresh: () => Promise<void> } {
  const client = useClient();
  const [state, setState] = useState<RunsState>({ rows: [], loading: true, error: null });

  const load = useCallback(async () => {
    if (!client) return;
    try {
      const rows = await client.runs.list();
      setState({ rows, loading: false, error: null });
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
