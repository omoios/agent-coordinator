/**
 * SessionDO ↔ bridge contract — the TypeScript side of the wire protocol.
 *
 * This is the DO-side mirror of the Python contract in
 * `packages/sandbox-runtime/tests/harness/protocol.py`. The bridge↔DO parity
 * test (`test/bridge-protocol-parity.test.ts`) asserts the two agree, so a
 * change on either side that isn't mirrored here turns into a RED build instead
 * of a silent production drift (the failure class DEVIATIONS.md warns about).
 *
 * These sets describe what `SessionDO.processSandboxEvent` (`session-do.ts`)
 * actually does. When you add/remove a `case` in that switch, update the set
 * here and regenerate the contract (`npm run protocol:gen`).
 *
 * FOLLOW-UP (deferred — `session-do.ts` has uncommitted changes): wire
 * `session-do.ts` to import `DO_CRITICAL_EVENTS` instead of its inline
 * `CRITICAL_EVENT_TYPES`, so the critical set has exactly one definition.
 */

/**
 * Critical events: the DO acks these and the bridge re-sends until acked.
 * MUST equal `session-do.ts` `CRITICAL_EVENT_TYPES` AND the bridge's
 * `AgentBridge.CRITICAL_EVENT_TYPES`. If these three ever disagree, ack
 * choreography breaks (events lost or re-sent forever) — this is the
 * highest-value parity assertion.
 */
export const DO_CRITICAL_EVENTS = [
  "execution_complete",
  "error",
  "snapshot_ready",
  "push_complete",
  "push_error",
] as const;

/**
 * Bridge events with an explicit `case` in `processSandboxEvent` (side effects
 * beyond the generic persist+broadcast every event gets). Includes
 * `tool_result` and `artifact`, which the DO handles but the current bridge
 * SSE path does not emit (harmless: unused cases, not a drift failure).
 */
export const DO_SPECIAL_HANDLED_EVENTS = [
  "heartbeat",
  "token",
  "reasoning",
  "tool_call",
  "tool_result",
  "step_finish",
  "artifact",
  "push_complete",
  "snapshot_ready",
  "execution_complete",
  "ack",
  "smoke_test",
] as const;

/**
 * Bridge events with NO explicit `case` — they hit `default` and are handled by
 * the generic pre-switch path (persist + broadcast, + ack if critical). Listed
 * explicitly so a NEW bridge event can't slip in unclassified: the parity test
 * fails until a human decides "special-handle" or "knowingly generic".
 */
export const DO_GENERIC_HANDLED_EVENTS = [
  "ready",
  "step_start",
  "error",
  "push_error",
  "provider_auth_error",
  "file_put_ack",
  "file_get_ack",
] as const;

/**
 * Commands the DO actually SENDS to the bridge (verified against
 * `session-do.ts` `ws.send({type: ...})`). Every entry MUST be a command the
 * bridge's `_handle_command` understands — a command sent into the void is a
 * correctness bug the parity test catches.
 */
export const DO_COMMANDS_SENT = [
  "prompt",
  "stop",
  "snapshot",
  "ack",
  "smoke_test",
  "file_put",
  "file_get",
] as const;

/**
 * Commands the bridge HANDLES but the DO never sends today (verified: no
 * `type: "..."` send exists in `session-do.ts`). Captured as data, not a
 * silent gap — `push` (the whole `_handle_push` git-push flow),
 * `git_sync_complete`, and `shutdown` are currently dead command handlers on
 * the bridge. Wiring or removing them is tracked work, not a parity failure.
 */
export const DO_COMMANDS_HANDLED_BUT_NOT_SENT = [
  "push",
  "git_sync_complete",
  "shutdown",
] as const;
