import type { AgentRunContract } from "../../contracts/agent-run-contract";

/**
 * 13-state lifecycle (sandbox-lifecycle.md + the snapshot phase). Canonical; a shim maps
 * the DO's 8 operational states.
 */
export type SandboxState =
  | "queued"
  | "allocating"
  | "booting"
  | "bootstrapping"
  | "running"
  | "snapshotting"
  | "awaiting_approval"
  | "cancelling"
  | "completed"
  | "failed"
  | "timed_out"
  | "cleanup_pending"
  | "destroyed"
  // ── Daytona lifecycle extensions ──
  | "pausing"
  | "paused"
  | "archiving"
  | "archived"
  | "resizing"
  | "restoring";

export type SnapshotReason = "inactivity" | "pre_timeout" | "execution_complete" | "manual";

/** Provider-OPAQUE snapshot reference. `ref` is a Modal Image id OR a Daytona snapshot id
 * OR an e2b paused-sandbox id OR a Fly Sprite id — the controller never interprets it. */
export interface SnapshotRef {
  provider: string;
  ref: string;
  runId: string;
  takenAt: number;
  reason: SnapshotReason;
}

export interface SandboxResources {
  cpu: number;
  memory: number;
  disk: number;
}

export interface SandboxHandle {
  provider: string;            // adapter name; never assume "modal"
  sandboxId: string;           // control-plane id
  providerObjectId: string;    // provider-opaque (Modal object_id, Daytona/e2b id, Fly machine id)
  parentId?: string;           // set when forked from another sandbox
  tunnelUrl?: string;          // where the controller reaches the CodingAgent (e.g. OpenCode)
  codeServerUrl?: string;
  ttydUrl?: string;
}

/** Non-contract runtime bits the create/restore call needs. Secrets ride the provider env
 * path (P1) or the gateway (later) — NEVER the contract. */
export interface CreateOpts {
  sandboxAuthToken: string;
  cloneToken?: string;
  userEnvVars?: Readonly<Record<string, string>>;
  timeoutSeconds: number;
  codeServerEnabled?: boolean;
  settings?: Readonly<Record<string, unknown>>;
  repoImageId?: string;
  snapshotRef?: SnapshotRef;   // present ⇒ restore-to-resume path
}

export interface SandboxStatus {
  state: SandboxState;
  lastHeartbeatAt: number | null;
  detail?: string;
}

export type SandboxCommand =
  | { type: "start" }
  | { type: "cancel"; reason?: string }
  | { type: "approve"; approvalId: string }
  | { type: "reject"; approvalId: string; reason?: string }
  | { type: "run_command"; command: string }
  | { type: "open_pr"; draft: boolean }
  | { type: "request_changes"; notes: string };

export interface CommandEnvelope {
  sequence: number;        // monotonic per run — ordering guaranteed, not best-effort
  idempotencyKey: string;  // exactly-once
  command: SandboxCommand;
}

export interface SandboxProvider {
  readonly name: string;
  create(contract: AgentRunContract, opts: CreateOpts): Promise<SandboxHandle>;
  restore(contract: AgentRunContract, snapshot: SnapshotRef, opts: CreateOpts): Promise<SandboxHandle>;
  snapshot(handle: SandboxHandle, reason: SnapshotReason): Promise<SnapshotRef>;
  /** Reattach to an ALREADY-RUNNING sandbox after a controller restart (Modal `from_id`,
   *  e2b auto-resume, Daytona reconnect, Fly by machine id). Returns null if gone. */
  reattach(handle: SandboxHandle): Promise<SandboxHandle | null>;
  stop(handle: SandboxHandle): Promise<void>;     // graceful; cleanup revokes creds (§7)
  destroy(handle: SandboxHandle): Promise<void>;  // hard teardown
  getStatus(handle: SandboxHandle): Promise<SandboxStatus>;
  // ── Daytona lifecycle extensions (optional) ───────────────────────
  pause?(handle: SandboxHandle): Promise<void>;
  resume?(handle: SandboxHandle): Promise<void>;
  archive?(handle: SandboxHandle): Promise<void>;
  recover?(handle: SandboxHandle): Promise<void>;
  resize?(handle: SandboxHandle, resources: SandboxResources): Promise<void>;
  fork?(handle: SandboxHandle, name: string): Promise<SandboxHandle>;
}
