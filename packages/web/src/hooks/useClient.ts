import { useMemo } from "react";
import { AgentCoordinator } from "@agent-coordinator/sdk";
import { useAppStore } from "../store.js";

/**
 * Materialize an AgentCoordinator from the persisted store. Returns
 * `null` when the user hasn't entered an api-key yet; the RequireKey
 * gate normally prevents that case from reaching real routes.
 */
export function useClient(): AgentCoordinator | null {
  const apiKey = useAppStore((s) => s.apiKey);
  const baseUrl = useAppStore((s) => s.baseUrl);
  return useMemo(() => {
    if (!apiKey) return null;
    return new AgentCoordinator({ apiKey, url: baseUrl });
  }, [apiKey, baseUrl]);
}
