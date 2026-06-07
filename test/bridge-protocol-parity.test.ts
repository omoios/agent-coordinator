/**
 * Bridge ↔ SessionDO protocol parity.
 *
 * @rule R6 — versioned envelopes, cross-language event set match
 * Search: .opencode/rules/port-contracts.md, cross-file-sync.md
 *
 * The Python side (`packages/sandbox-runtime/tests/harness/`) asserts the real
 * `AgentBridge` matches the contract (`protocol.py`). This test closes the loop:
 * it asserts the TypeScript SessionDO side agrees with the SAME contract,
 * emitted as `src/schemas/bridge-protocol.generated.ts`.
 *
 * With both languages asserting against one contract, a change on either side
 * that isn't mirrored is a RED build — not a silent "works on one side, breaks
 * on the other" production drift.
 *
 * Regenerate the contract after any protocol.py change: `npm run protocol:gen`.
 */
import { describe, it, expect } from "vitest";
import { BRIDGE_PROTOCOL } from "../src/schemas/bridge-protocol.generated";
import {
  DO_CRITICAL_EVENTS,
  DO_SPECIAL_HANDLED_EVENTS,
  DO_GENERIC_HANDLED_EVENTS,
  DO_COMMANDS_SENT,
  DO_COMMANDS_HANDLED_BUT_NOT_SENT,
} from "../src/do/sandbox-event-contract";

const sorted = (xs: readonly string[]) => [...xs].sort();
const set = (xs: readonly (string | number)[]) => new Set(xs.map(String));

describe("bridge ↔ SessionDO protocol parity", () => {
  // The highest-value assertion: the ack contract. If the bridge and the DO
  // disagree on which events are critical, acks are lost (event dropped) or
  // re-sent forever (event duplicated). The two MUST be identical.
  it("critical-event set is identical on both sides", () => {
    expect(sorted(DO_CRITICAL_EVENTS)).toEqual(sorted(BRIDGE_PROTOCOL.critical_events));
  });

  it("every critical event is a real bridge event", () => {
    const bridgeEvents = set(BRIDGE_PROTOCOL.bridge_events);
    for (const e of DO_CRITICAL_EVENTS) {
      expect(bridgeEvents.has(e)).toBe(true);
    }
  });

  // Every event the bridge can emit must be classified on the DO side as either
  // specially-handled or knowingly-generic. A NEW bridge event added without a
  // DO-side decision fails here — forcing the choice instead of silently
  // falling through `default`.
  it("every bridge event is classified on the DO side", () => {
    const known = set([...DO_SPECIAL_HANDLED_EVENTS, ...DO_GENERIC_HANDLED_EVENTS]);
    const unclassified = BRIDGE_PROTOCOL.bridge_events.filter((e) => !known.has(e));
    expect(unclassified).toEqual([]);
  });

  // The correctness direction: the DO must never send a command the bridge
  // can't handle (a command sent into the void).
  it("every command the DO sends is handled by the bridge", () => {
    const bridgeHandles = set(BRIDGE_PROTOCOL.control_commands);
    for (const cmd of DO_COMMANDS_SENT) {
      expect(bridgeHandles.has(cmd)).toBe(true);
    }
  });

  // The completeness direction: every command the bridge handles is accounted
  // for on the DO side — either actively sent, or explicitly catalogued as a
  // handled-but-unsent (dead) handler. A new bridge command forces this choice.
  it("every bridge command is accounted for on the DO side", () => {
    const accountedFor = set([...DO_COMMANDS_SENT, ...DO_COMMANDS_HANDLED_BUT_NOT_SENT]);
    const unaccounted = BRIDGE_PROTOCOL.control_commands.filter((c) => !accountedFor.has(c));
    expect(unaccounted).toEqual([]);
  });

  // Guard the dead-handler catalogue itself: anything we marked "not sent" must
  // genuinely not be in the sent set (keeps the two lists from overlapping and
  // silently lying).
  it("handled-but-unsent commands are disjoint from sent commands", () => {
    const sentSet = set(DO_COMMANDS_SENT);
    for (const cmd of DO_COMMANDS_HANDLED_BUT_NOT_SENT) {
      expect(sentSet.has(cmd)).toBe(false);
    }
  });
});
