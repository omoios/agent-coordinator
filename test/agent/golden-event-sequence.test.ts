import { describe, it, expect } from "vitest";

import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";
import {
  GOLDEN_RUN_EVENTS,
  GOLDEN_ERROR_EVENTS,
} from "../fixtures/golden-event-sequence";

/**
 * Valid AgentEvent.kind values — must stay in sync with the union in
 * src/lib/agent/coding-agent.ts.
 */
const VALID_KINDS: Record<AgentEvent["kind"], true> = {
  token: true,
  reasoning: true,
  tool_call: true,
  tool_result: true,
  step_finish: true,
  execution_complete: true,
  error: true,
};

function assertStrictlyIncreasingSeq(events: readonly AgentEvent[]): void {
  expect(events.length).toBeGreaterThan(0);
  for (let i = 1; i < events.length; i++) {
    expect(events[i].seq).toBeGreaterThan(events[i - 1].seq);
  }
}

function assertAllKindsValid(events: readonly AgentEvent[]): void {
  for (const ev of events) {
    expect(VALID_KINDS[ev.kind]).toBe(true);
  }
}

function assertAllSameMessageId(events: readonly AgentEvent[]): void {
  expect(events.length).toBeGreaterThan(0);
  const id = events[0].messageId;
  for (let i = 1; i < events.length; i++) {
    expect(events[i].messageId).toBe(id);
  }
}


describe("GOLDEN_RUN_EVENTS", () => {
  it("has strictly increasing seq", () => {
    assertStrictlyIncreasingSeq(GOLDEN_RUN_EVENTS);
  });

  it("ends with a single terminal execution_complete", () => {
    expect(GOLDEN_RUN_EVENTS.length).toBeGreaterThanOrEqual(1);
    const last = GOLDEN_RUN_EVENTS[GOLDEN_RUN_EVENTS.length - 1];
    expect(last.kind).toBe("execution_complete");
    // No event past the terminal one
    expect(
      GOLDEN_RUN_EVENTS.filter((e) => e.kind === "execution_complete").length,
    ).toBe(1);
  });

  it("every kind is a member of the AgentEvent union", () => {
    assertAllKindsValid(GOLDEN_RUN_EVENTS);
  });

  it("all events share the same messageId", () => {
    assertAllSameMessageId(GOLDEN_RUN_EVENTS);
  });

  it("FakeCodingAgent re-emits with monotonic seq + terminal execution_complete", async () => {
    const agent = new FakeCodingAgent(GOLDEN_RUN_EVENTS);
    const emitted: AgentEvent[] = [];
    for await (const ev of agent.prompt({
      content: "",
      model: null,
      messageId: "test-golden",
    })) {
      emitted.push(ev);
    }

    assertStrictlyIncreasingSeq(emitted);
    const last = emitted[emitted.length - 1];
    expect(last.kind).toBe("execution_complete");
  });
});

describe("GOLDEN_ERROR_EVENTS", () => {
  it("ends with error kind", () => {
    expect(GOLDEN_ERROR_EVENTS.length).toBeGreaterThanOrEqual(1);
    const last = GOLDEN_ERROR_EVENTS[GOLDEN_ERROR_EVENTS.length - 1];
    expect(last.kind).toBe("error");
  });

  it("has strictly increasing seq", () => {
    assertStrictlyIncreasingSeq(GOLDEN_ERROR_EVENTS);
  });

  it("every kind is a member of the AgentEvent union", () => {
    assertAllKindsValid(GOLDEN_ERROR_EVENTS);
  });

  it("all events share the same messageId", () => {
    assertAllSameMessageId(GOLDEN_ERROR_EVENTS);
  });
});
