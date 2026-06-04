// Re-exported contract types from the generated mirror of src/contracts/.
export type {
  Me,
  UserProfile,
  SessionRow,
  MessageRow,
  SecretSummary,
  EnvironmentProfile,
  EnvironmentSecretStatus,
  RunRow,
  RunEventRow,
  RunDecision,
  RunApproval,
  RunDetail,
  UsageTotals,
  UsageByRepo,
  UsageByKey,
  UsageSummary,
} from "./generated/contracts.js";

import type { MessageRow } from "./generated/contracts.js";

export type RepoSpec =
  | string
  | { owner: string; name: string; branch?: string };

export interface CreateSessionInput {
  title: string;
  repo?: RepoSpec;
  model?: string;
  reasoningEffort?: "low" | "medium" | "high" | "max";
  /**
   * Link the session to an environment profile. Mapped to the backend's
   * snake_case `environment_profile_id` on POST /api/sessions.
   */
  environmentProfileId?: string;
}

/** Fields accepted by PATCH /api/sessions/:id (mirror of UpdateSessionBody). */
export interface UpdateSessionInput {
  title?: string;
  status?: string;
}

export interface PostMessageInput {
  authorId?: string;
}

export interface StreamOptions extends PostMessageInput {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type { CreateEnvironmentBody as EnvironmentInput } from "./generated/contracts.js";

export interface ApproveRunInput {
  decision: "approved" | "changes_requested" | "discarded";
  comment?: string;
}

// ── Streaming events ──────────────────────────────────────────────────

export type StreamEvent =
  | StreamTokenEvent
  | StreamReasoningEvent
  | StreamToolCallEvent
  | StreamStepEvent
  | StreamErrorEvent
  | StreamDoneEvent;

export interface StreamTokenEvent {
  type: "token";
  delta: string;
  accumulated: string;
  messageId: string;
}

export interface StreamReasoningEvent {
  type: "reasoning";
  delta: string;
  accumulated: string;
  messageId: string;
}

export interface StreamToolCallEvent {
  type: "tool_call";
  callId: string;
  tool: string;
  args: unknown;
  status: string;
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
  text: string;
  messageId: string;
  success: boolean;
}

// ── Persisted history ─────────────────────────────────────────────────

/**
 * Raw sandbox event body as broadcast live and persisted in the session DO's
 * event log. This is the bridge wire shape — the same payload `runPromptCore`
 * maps into typed StreamEvents for the live socket. Open-ended (`[k: string]`)
 * because the bridge may carry extra fields the SDK does not model.
 */
export interface SandboxEventData {
  type: string;
  messageId?: string;
  content?: string;
  text?: string;
  callId?: string;
  tool?: string;
  args?: unknown;
  status?: string;
  output?: string;
  error?: string;
  success?: boolean;
  cost?: number;
  reason?: string;
  [k: string]: unknown;
}

/**
 * A persisted agent event row from
 * `GET /api/sessions/:id/messages/:messageId/events`. `data` is the original
 * sandbox event body (or null for rows persisted without a payload).
 */
export interface EventRow {
  id: string;
  type: string;
  data: SandboxEventData | null;
  created_at: number;
}

/** A persisted inbound message paired with its agent event log, in order. */
export interface MessageHistory {
  message: MessageRow;
  events: EventRow[];
}
