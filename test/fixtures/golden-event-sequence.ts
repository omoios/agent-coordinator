/**
 * Golden event-sequence fixtures — the canonical ACP event contract.
 *
 * Spec: docs/design/sandboxes-and-snapshots/architecture-ports.md §4.
 * Every real agent must reproduce GOLDEN_RUN_EVENTS; GOLDEN_ERROR_EVENTS
 * exercises the terminal error path. Consumers (walking-skeleton harness,
 * conformance tests) import these and assert reality against them.
 */
import type { AgentEvent } from "../../src/lib/agent/coding-agent";

/**
 * Canonical healthy-run sequence per ACP §4:
 *
 *   ( token | reasoning | tool_call | tool_result | step_finish )*
 *   → execution_complete
 *
 * All events share a single messageId with strictly increasing seq.
 */
export const GOLDEN_RUN_EVENTS: AgentEvent[] = [
  {
    kind: "token",
    messageId: "golden-run",
    seq: 1,
    payload: { text: "I'll start by analyzing the request." },
  },
  {
    kind: "reasoning",
    messageId: "golden-run",
    seq: 2,
    payload: { detail: "The user wants to list all active users with pagination." },
  },
  {
    kind: "tool_call",
    messageId: "golden-run",
    seq: 3,
    payload: { name: "read_file", args: { path: "src/users.ts" } },
  },
  {
    kind: "tool_result",
    messageId: "golden-run",
    seq: 4,
    payload: { result: "file contents", exitCode: 0 },
  },
  {
    kind: "step_finish",
    messageId: "golden-run",
    seq: 5,
    payload: { stepsCompleted: 1, totalSteps: 3 },
  },
  {
    kind: "execution_complete",
    messageId: "golden-run",
    seq: 6,
    payload: { stopReason: "end_turn" },
  },
];

/**
 * Error-sequence fixture: a few token events then a terminal `error`.
 *
 * The controller must surface the error to the caller and not wait for
 * more events (FM9: gaps are tolerated but a terminal error ends the
 * stream).
 */
export const GOLDEN_ERROR_EVENTS: AgentEvent[] = [
  {
    kind: "token",
    messageId: "golden-error",
    seq: 1,
    payload: { text: "Processing request..." },
  },
  {
    kind: "reasoning",
    messageId: "golden-error",
    seq: 2,
    payload: { detail: "Attempting to connect to upstream service." },
  },
  {
    kind: "token",
    messageId: "golden-error",
    seq: 3,
    payload: { text: "Something went wrong." },
  },
  {
    kind: "error",
    messageId: "golden-error",
    seq: 4,
    payload: { message: "Rate limit exceeded. Please try again." },
  },
];
