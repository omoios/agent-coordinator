/**
 * AgentController — the permanent, sandbox-facing service (decoupled-architecture.md §5).
 *
 * Owns: provider selection · sandbox lifecycle (13-state) · reattach to running sandboxes ·
 * heartbeat monitor · orphan cleanup · the extracted bridge logic (CodingAgent HTTP client +
 * SSE parse + event format + git push) · ingestion-time event writes.
 *
 * WHERE the controller runs is a topology choice (§6), not a rewrite — the interface
 * is provider-neutral and topology-agnostic.
 *
 * Spec: docs/design/sandboxes-and-snapshots/decoupled-architecture.md §5
 */
import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type { SandboxHandle, SnapshotReason } from "../sandbox/provider";

export interface AgentController {
  /**
   * Provider-select → create|restore → bind a CodingAgent → begin heartbeat + event pump.
   * Returns the assigned run id and the provider-opaque sandbox handle.
   */
  startRun(contract: AgentRunContract): Promise<{ runId: string; handle: SandboxHandle }>;

  /**
   * Send a prompt to a running agent and return the new message id. `model` is
   * "provider/id"; provider is derived as model.split("/")[0], bare → "unknown".
   */
  prompt(runId: string, content: string, model: string | null, messageId?: string): Promise<{ messageId: string }>;

  /**
   * Request a graceful cancellation of the named run.
   */
  cancel(runId: string, reason: string): Promise<void>;

  /**
   * Request a snapshot of the running sandbox at the current point.
   * Provider picks the mechanism (Modal Image, Daytona snapshot, e2b pause, etc.).
   */
  snapshot(runId: string, reason: SnapshotReason): Promise<void>;

  /**
   * Proactively re-mint a still-live run's short-lived credentials (run token, LiteLLM virtual
   * key, GitHub token) BEFORE expiry — prevents mid-run credential death (FM14).
   * Distinct from cleanup-revoke, which is terminal.
   */
  refreshCredentials(runId: string): Promise<void>;

  /**
   * Heartbeat-loss protocol: degrade → reconnect window → getStatus → reattach|respawn|cancel.
   * The controller owns the reactive path; the sandbox never phones home for status.
   */
  onHeartbeatLost(runId: string): Promise<void>;

  /**
   * Recover after the CONTROLLER restarts: reattach to live sandboxes + resume pumps from the
   * last persisted seq. Under T1 (per-session DO) this is per-session reattach-on-connect; a
   * GLOBAL sweep of all non-terminal runs requires the out-of-band run registry (§8.5).
   */
  recoverOrphans(): Promise<void>;
}
