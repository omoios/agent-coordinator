// Shared types — mostly mirror the worker's API responses, with a few
// SDK-only conveniences layered on top (RepoSpec shorthand, StreamEvent).

export interface Me {
  userId: string;
  organizationId: string;
}

export interface SessionRow {
  id: string;
  organizationId: string;
  createdByUserId: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRow {
  id: string;
  author_id: string;
  content: string;
  status: "pending" | "processing" | "completed" | "failed";
  started_at: number | null;
  error_message: string | null;
  created_at: number;
}

export interface SecretSummary {
  key: string;
  createdAt: string;
  updatedAt: string;
  repoOwner?: string | null;
  repoName?: string | null;
  excludedRepos?: string | null;
}

export interface EnvironmentProfile {
  id: string;
  organizationId: string;
  teamId?: string | null;
  repoOwner: string;
  repoName: string;
  name: string;
  baseImage?: string | null;
  packageManager?: string | null;
  installCommands?: string[] | null;
  setupCommands?: string[] | null;
  testCommands?: string[] | null;
  lintCommands?: string[] | null;
  buildCommands?: string[] | null;
  startCommands?: string[] | null;
  servicesJson?: string | null;
  requiredSecrets?: string[] | null;
  generatedFilesJson?: string | null;
  networkPolicyJson?: string | null;
  validationStatus: string;
  lastVerifiedCommit?: string | null;
  lastVerifiedAt?: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

/** A durable run record (T1/T2). Mirrors the worker's `agent_runs` row. */
export interface RunRow {
  runId: string;
  tenantId: string;
  repoOwner: string | null;
  repoName: string | null;
  baseBranch: string | null;
  actorUserId: string | null;
  apiKeyId: string | null;
  status: string;
  prUrl: string | null;
  testsStatus: string | null;
  runtimeMs: number | null;
  modelSpendUsd: number;
  sandboxProvider: string;
  traceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EnvironmentInput {
  repoOwner: string;
  repoName: string;
  name: string;
  teamId?: string | null;
  baseImage?: string | null;
  packageManager?: string | null;
  installCommands?: string[] | null;
  setupCommands?: string[] | null;
  testCommands?: string[] | null;
  lintCommands?: string[] | null;
  buildCommands?: string[] | null;
  startCommands?: string[] | null;
  servicesJson?: string | null;
  requiredSecrets?: string[] | null;
  generatedFilesJson?: string | null;
  networkPolicyJson?: string | null;
}

export interface EnvironmentSecretStatus {
  environmentId: string;
  required: string[];
  present: string[];
  missing: string[];
}

/** One flushed event in a run's log (`agent_run_events`). */
export interface RunEventRow {
  id: number;
  runId: string;
  tenantId: string;
  type: string;
  data: string | null;
  seq: number;
  createdAt: string;
}

/** A review decision on a run (`agent_run_approvals`, T6). */
export type RunDecision = "approved" | "changes_requested" | "discarded";

export interface RunApproval {
  id: number;
  runId: string;
  tenantId: string;
  reviewerUserId: string | null;
  reviewerApiKeyId: string | null;
  decision: RunDecision;
  comment: string | null;
  createdAt: string;
}

/** Input for `runs.approve(id, …)`. */
export interface ApproveRunInput {
  decision: RunDecision;
  comment?: string;
}

/** A run plus its ordered event log and review-decision history. */
export interface RunDetail extends RunRow {
  events: RunEventRow[];
  approvals: RunApproval[];
}

/** Shorthand for repo info in `sessions.create()`. Either:
 *  - `"owner/name"` (branch defaults to "main")
 *  - `{ owner, name, branch? }`
 */
export type RepoSpec = string | { owner: string; name: string; branch?: string };

export interface CreateSessionInput {
  title: string;
  repo?: RepoSpec;
  model?: string;
  reasoningEffort?: "low" | "medium" | "high" | "max";
}

export interface PostMessageInput {
  /** Identifier for the human/system that originated the prompt. Defaults to "sdk". */
  authorId?: string;
}

export interface StreamOptions extends PostMessageInput {
  signal?: AbortSignal;
  /** Hard ceiling on a single turn (ms). Defaults to 180_000. */
  timeoutMs?: number;
}

// ── High-level streaming events ─────────────────────────────────────────────
// These are derived from raw bridge events the WS forwards as
// `{ type: "sandbox_event", event: {...} }`. The SDK extracts deltas,
// dedupes, and presents a typed feed.

export type StreamEvent =
  | StreamTokenEvent
  | StreamReasoningEvent
  | StreamToolCallEvent
  | StreamStepEvent
  | StreamErrorEvent
  | StreamDoneEvent;

export interface StreamTokenEvent {
  type: "token";
  /** New characters since the previous token event. */
  delta: string;
  /** Full assistant text accumulated so far. */
  accumulated: string;
  messageId: string;
}

export interface StreamReasoningEvent {
  type: "reasoning";
  /** New characters since the previous reasoning event. */
  delta: string;
  /** Full reasoning text accumulated so far. */
  accumulated: string;
  messageId: string;
}

export interface StreamToolCallEvent {
  type: "tool_call";
  callId: string;
  tool: string;
  /** Tool input as opencode published it (often the JSON-decoded args). */
  args: unknown;
  /** opencode part state — "input-streaming" / "input-available" / "output-available" / "error". */
  status: string;
  /** Output text once the tool completes; undefined while running. */
  output?: string;
  messageId: string;
}

export interface StreamStepEvent {
  type: "step_start" | "step_finish";
  messageId: string;
  cost?: number;
  reason?: string;
}

export interface StreamErrorEvent {
  type: "error";
  message: string;
}

export interface StreamDoneEvent {
  type: "done";
  /** Full final assistant text. */
  text: string;
  messageId: string;
  success: boolean;
}
