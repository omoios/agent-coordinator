import type { AgentCoordinator } from "./client.js";
import type { ApproveRunInput, RunApproval, RunDetail, RunRow } from "./types.js";

/**
 * Access to durable run records (T1/T2) + the review/approval checkpoint (T6).
 * Runs themselves are immutable snapshots flushed from the per-session Durable
 * Object into Postgres; `get`/`fetch` return the latest persisted record with
 * its event log and review-decision history. `approve` records a decision.
 */
export class RunsResource {
  constructor(private client: AgentCoordinator) {}

  /** List the caller's org runs, newest first. Requires the `runs:read` scope. */
  async list(): Promise<RunRow[]> {
    return this.client._call<RunRow[]>("/api/runs");
  }

  /** Fetch a single run plus its ordered event log. 404 if not in the org. */
  async get(id: string): Promise<RunDetail> {
    return this.client._call<RunDetail>(`/api/runs/${encodeURIComponent(id)}`);
  }

  /** Alias of `get` — parity with `sessions.fetch(id)`. */
  async fetch(id: string): Promise<RunDetail> {
    return this.get(id);
  }

  /**
   * Record a review decision (approve / request-changes / discard) on a run —
   * the approval checkpoint. Requires the `runs:write` scope. Append-only: each
   * call adds to the run's decision history.
   */
  async approve(id: string, input: ApproveRunInput): Promise<RunApproval> {
    return this.client._call<RunApproval>(`/api/runs/${encodeURIComponent(id)}/approval`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }
}
