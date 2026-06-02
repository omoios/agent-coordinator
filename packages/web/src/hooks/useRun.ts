import { useCallback, useEffect, useState } from "react";
import type { ApproveRunInput, RunDetail } from "@agent-coordinator/sdk";
import { useClient } from "./useClient.js";

interface RunState {
  run: RunDetail | null;
  loading: boolean;
  error: string | null;
}

/**
 * A single run's detail (T2 `GET /api/runs/:id`) — record, event log, and
 * review-decision history. Exposes `approve` (T6) which records a decision and
 * refetches so the approval card + history reflect it immediately.
 */
export function useRun(id: string): RunState & {
  refresh: () => Promise<void>;
  approve: (input: ApproveRunInput) => Promise<void>;
} {
  const client = useClient();
  const [state, setState] = useState<RunState>({ run: null, loading: true, error: null });

  const load = useCallback(async () => {
    if (!client) return;
    try {
      const run = await client.runs.get(id);
      setState({ run, loading: false, error: null });
    } catch (err) {
      setState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, [client, id]);

  const approve = useCallback(
    async (input: ApproveRunInput) => {
      if (!client) return;
      await client.runs.approve(id, input);
      await load();
    },
    [client, id, load],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return { ...state, refresh: load, approve };
}
