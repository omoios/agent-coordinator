/**
 * SandboxProvider — one interface for Modal / Daytona / Kubernetes / Local Docker
 * (Slice 7, provider-adapter-contract). Ported from the
 * `provider-adapter-contract` skill starter artifact.
 *
 * Spec: docs/design/background-agent-platform/05-sandboxes-and-agent-controller/
 *   provider-adapters.md · agent-controller.md · command-channel.md · sandbox-lifecycle.md
 *
 * The Modal spawn path currently lives inline in src/do/session-do.ts. Refactoring it
 * behind a ModalAdapter implementing this interface is a tracked follow-up; this module
 * is the build-imported, tested contract the future adapter must satisfy. No
 * Modal-specific schema should live outside the eventual adapter.
 */

/** 12-state lifecycle from sandbox-lifecycle.md — superset of the current DO states. */
export type SandboxState =
  | "queued"
  | "allocating"
  | "booting"
  | "bootstrapping"
  | "running"
  | "awaiting_approval"
  | "cancelling"
  | "completed"
  | "failed"
  | "timed_out"
  | "cleanup_pending"
  | "destroyed";

/** Outbound commands the control plane sends to a running sandbox. */
export type SandboxCommand =
  | { type: "start" }
  | { type: "cancel"; reason?: string }
  | { type: "approve"; approvalId: string }
  | { type: "reject"; approvalId: string; reason?: string }
  | { type: "run_command"; command: string }
  | { type: "open_pr"; draft: boolean }
  | { type: "request_changes"; notes: string };

/**
 * Provider-independent start input. The sandbox receives ONLY the run-contract reference
 * (token + URL) — never the internal config object, never long-lived provider keys.
 * See agent-run-contract for the contract itself.
 */
export interface CreateSandboxInput {
  runId: string;
  tenantId: string;
  controlPlaneUrl: string;
  runToken: string; // short-lived; the agent fetches its full contract with this
  baseImage: string; // from the environment profile
}

/** Opaque per-provider handle. Adapters may widen this. */
export interface SandboxHandle {
  provider: "modal" | "daytona" | "kubernetes" | "local-docker";
  id: string;
}

export interface SandboxStatus {
  state: SandboxState;
  lastHeartbeatAt: number | null;
  detail?: string;
}

/**
 * Command-channel guarantees (command-channel.md): every sendCommand carries authenticated
 * run identity, tenant binding, a sequence number, and an idempotency key; the caller
 * awaits an ack and handles timeout/cancellation.
 */
export interface CommandEnvelope {
  sequence: number;
  idempotencyKey: string;
  command: SandboxCommand;
}

export interface SandboxProvider {
  create(input: CreateSandboxInput): Promise<SandboxHandle>;
  sendCommand(
    handle: SandboxHandle,
    command: CommandEnvelope,
  ): Promise<{ ackId: string }>;
  /** Graceful stop — MUST revoke run token, LiteLLM virtual key, and GitHub token. */
  stop(handle: SandboxHandle): Promise<void>;
  /** Hard teardown — provider runtime + temp secret files + non-retained artifacts. */
  destroy(handle: SandboxHandle): Promise<void>;
  getStatus(handle: SandboxHandle): Promise<SandboxStatus>;
}
