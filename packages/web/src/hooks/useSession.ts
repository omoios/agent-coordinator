import { useEffect, useState } from "react";
import type { SessionRow } from "@agent-coordinator/sdk";
import { useClient } from "./useClient.js";

/**
 * Per-session row fetcher. Refreshes every 10 s so the chat header can
 * surface live sandbox status (spawning / active / failed). Returns
 * null while loading.
 */
export function useSession(sessionId: string): SessionRow | null {
  const client = useClient();
  const [row, setRow] = useState<SessionRow | null>(null);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    async function load() {
      try {
        const fresh = await client!.sessions.fetch(sessionId);
        if (!cancelled) setRow(fresh.row as SessionRow);
      } catch {
        // silent — header survives without status
      }
    }
    void load();
    const t = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [client, sessionId]);

  return row;
}
