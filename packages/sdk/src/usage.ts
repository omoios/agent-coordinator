import type { AgentCoordinator } from "./client.js";
import type { UsageSummary } from "./types.js";

/**
 * Org-scoped usage aggregation derived from durable run records. Read-only —
 * the control plane rolls up `agent_runs` per tenant (totals, per-repo,
 * per-api-key); the SDK just surfaces the result. Requires the `runs:read` scope.
 */
export class UsageResource {
  constructor(private client: AgentCoordinator) {}

  /** Fetch the caller's org usage summary (current cumulative aggregates). */
  async summary(): Promise<UsageSummary> {
    return this.client._call<UsageSummary>("/api/usage");
  }
}
