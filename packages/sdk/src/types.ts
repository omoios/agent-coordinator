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
} from "./generated/contracts.js";

// ── SDK-only convenience types ────────────────────────────────────────

export type RepoSpec =
  | string
  | { owner: string; name: string; branch?: string };

export interface CreateSessionInput {
  title: string;
  repo?: RepoSpec;
  model?: string;
  reasoningEffort?: "low" | "medium" | "high" | "max";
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
