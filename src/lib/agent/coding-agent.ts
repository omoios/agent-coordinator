/**
 * CodingAgent — "abstract any coding agent" (decoupled-architecture.md §4).
 *
 * OpenCode is one implementation. claude/codex/crush/omp are others. The controller
 * depends on this interface, not on a concrete agent adapter. The sandbox just needs
 * to expose *some* agent over the tunnel; swapping agents is an adapter change, not
 * a rewrite.
 *
 * Spec: docs/design/sandboxes-and-snapshots/decoupled-architecture.md#4-interface-2--codingagent-new-abstract-any-coding-agent
 */

import type { SandboxHandle } from "../sandbox/provider";

/**
 * Normalized event emitted by a CodingAgent in response to a prompt.
 *
 * `seq` is monotonic per messageId. Consumers reconstruct ordering via
 * `ORDER BY seq` on the event sink; gaps are tolerated (never block on
 * contiguity — FM9).
 */
export interface AgentEvent {
  kind:
    | "token"
    | "reasoning"
    | "tool_call"
    | "tool_result"
    | "step_finish"
    | "execution_complete"
    | "error";
  messageId: string;
  /** Monotonic per messageId — event-sink ordering. */
  seq: number;
  /** Provider-neutral payload. Shape depends on `kind`. */
  payload: Readonly<Record<string, unknown>>;
}

/**
 * Interface for driving any coding agent (OpenCode, Claude Code, Codex, Crush, …).
 *
 * The controller acquires a SandboxHandle through a SandboxProvider, binds a
 * CodingAgent to it via startSession, then streams prompts through prompt().
 */
export interface CodingAgent {
  /** Adapter label — "opencode" | "claude-code" | …; NEVER a default provider. */
  readonly name: string;

  /**
   * Bind to a running sandbox and negotiate an agent session.
   * The handle must point at a sandbox that exposes an agent endpoint (e.g.
   * OpenCode on :4096).
   */
  startSession(handle: SandboxHandle): Promise<{ agentSessionId: string }>;

  /**
   * Drive a prompt and stream normalized AgentEvent items.
   *
   * @param content - The user / system prompt text.
   * @param model   - "provider/id" string. Provider is derived as
   *                  `model.split("/")[0]`; bare → "unknown" (provider-neutral).
   *                  Null → let the agent decide.
   * @param messageId - Client-supplied id for this message; echoed on every event.
   * @param meta - Optional per-turn metadata (e.g. { userId }) from the client's
   *               ACP PromptRequest._meta. Adapters that speak ACP stamp it back
   *               onto the outgoing prompt (per-turn overrides the per-run owner);
   *               other adapters ignore it.
   */
  prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
    meta?: Record<string, unknown>;
  }): AsyncIterable<AgentEvent>;

  /** Request the agent to stop processing the current prompt. */
  stop(reason: string): Promise<void>;

  /** Lightweight health probe for the agent session. */
  status(): Promise<{ healthy: boolean; detail?: string }>;
}
