import { describe, expect, it } from "vitest";
import { AgentCoordinator } from "../src/index.js";
import { runPromptCore, type WSFactory } from "../src/streaming-core.js";
import { AgentCoordinatorError, BridgeError, RunTimeout } from "../src/errors.js";
import type { StreamEvent } from "../src/types.js";

// Regression lock for the load-bearing seam that surfaces a backend failure to
// the chat: a backend `error` (or failed `execution_complete`) frame must be
// mapped to a thrown error, not silently swallowed — otherwise the chat spins
// forever (the "chat stuck, no model" bug, docs/handoff/2026-06-13-...).

/** A control-plane client whose POST /messages returns { id: <messageId> }. */
function fakeClient(messageId: string): AgentCoordinator {
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ id: messageId }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
  return new AgentCoordinator({
    apiKey: "k-test",
    url: "https://cp.test",
    fetch: fakeFetch,
  });
}

/**
 * A WSFactory that opens on the next microtask and replays scripted wire frames
 * into the stream's queue. Frames buffer in the EventQueue until runPromptCore
 * drains them, so order is preserved without manual timing.
 */
function scriptedFactory(frames: unknown[]): WSFactory {
  return (_url, _apiKey, handlers) => {
    queueMicrotask(() => {
      handlers.onOpen();
      for (const f of frames) handlers.onMessage(JSON.stringify(f));
    });
    return { close: () => {} };
  };
}

function run(frames: unknown[], messageId = "m1") {
  return runPromptCore(
    scriptedFactory(frames),
    fakeClient(messageId),
    "s1",
    "hi",
    "author",
    undefined,
    5_000,
  );
}

async function drain(
  gen: AsyncGenerator<StreamEvent, void, void>,
): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}

const wrap = (event: Record<string, unknown>) => ({ type: "sandbox_event", event });

describe("runPromptCore wire-frame mapping", () => {
  it("maps a sandbox_event error frame to a thrown BridgeError", async () => {
    const err = await drain(
      run([
        wrap({
          type: "error",
          error: "No endpoints found for google/gemini-3-pro-preview.",
          messageId: "m1",
        }),
      ]),
    ).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(BridgeError);
    expect((err as Error).message).toMatch(/No endpoints found/);
  });

  it("maps execution_complete success:false to a thrown BridgeError", async () => {
    const err = await drain(
      run([
        wrap({ type: "execution_complete", success: false, error: "boom", messageId: "m1" }),
      ]),
    ).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(BridgeError);
    expect((err as Error).message).toMatch(/boom/);
  });

  it("yields token then done on a successful run", async () => {
    const events = await drain(
      run([
        wrap({ type: "token", content: "Hello", messageId: "m1" }),
        wrap({ type: "execution_complete", success: true, messageId: "m1" }),
      ]),
    );
    expect(events.map((e) => e.type)).toEqual(["token", "done"]);
    const token = events[0] as Extract<StreamEvent, { type: "token" }>;
    expect(token.accumulated).toBe("Hello");
  });

  it("ignores frames addressed to a different messageId", async () => {
    // An error for another in-flight message must NOT abort this stream — the
    // messageId guard is what keeps concurrent runs isolated.
    const events = await drain(
      run([
        wrap({ type: "error", error: "other run's failure", messageId: "OTHER" }),
        wrap({ type: "token", content: "Hi", messageId: "m1" }),
        wrap({ type: "execution_complete", success: true, messageId: "m1" }),
      ]),
    );
    expect(events.map((e) => e.type)).toEqual(["token", "done"]);
  });
});

// A WSFactory that schedules frames (and an optional socket close) at real-time
// offsets, so the inactivity-timeout behavior can be driven end-to-end.
function timedFactory(
  steps: Array<{ at: number; frame?: unknown; close?: boolean }>,
): WSFactory {
  return (_url, _apiKey, handlers) => {
    queueMicrotask(() => handlers.onOpen());
    for (const s of steps) {
      setTimeout(() => {
        if (s.close) handlers.onClose();
        else handlers.onMessage(JSON.stringify(s.frame));
      }, s.at);
    }
    return { close: () => {} };
  };
}

function runTimed(
  steps: Array<{ at: number; frame?: unknown; close?: boolean }>,
  timeoutMs: number,
) {
  return runPromptCore(
    timedFactory(steps),
    fakeClient("m1"),
    "s1",
    "hi",
    "author",
    undefined,
    timeoutMs,
  );
}

describe("runPromptCore inactivity timeout", () => {
  it("completes a run that outlives the timeout while frames keep arriving", async () => {
    // Idle window 400ms; the run spans 500ms wall-clock (> the window) but every
    // gap between frames is 250ms (< the window). A fixed-wall deadline would
    // have fired at 400ms — before execution_complete at 500ms — which is the
    // cold-spawn false-timeout. The idle reset must let it complete.
    const events = await drain(
      runTimed(
        [
          { at: 0, frame: { type: "prompt_queued", messageId: "m1" } },
          { at: 250, frame: wrap({ type: "token", content: "Hi", messageId: "m1" }) },
          { at: 500, frame: wrap({ type: "execution_complete", success: true, messageId: "m1" }) },
        ],
        400,
      ),
    );
    expect(events.map((e) => e.type)).toEqual(["token", "done"]);
  });

  it("throws RunTimeout after the idle window of true silence", async () => {
    const err = await drain(
      runTimed([{ at: 0, frame: { type: "prompt_queued", messageId: "m1" } }], 120),
    ).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(RunTimeout);
    expect((err as Error).message).toMatch(/no activity for 120ms/);
  });

  it("surfaces a socket close before completion as a clear error, not a timeout", async () => {
    const err = await drain(
      runTimed(
        [
          { at: 10, frame: wrap({ type: "token", content: "Hi", messageId: "m1" }) },
          { at: 40, close: true },
        ],
        5_000,
      ),
    ).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(AgentCoordinatorError);
    expect(err).not.toBeInstanceOf(RunTimeout);
    expect((err as Error).message).toMatch(/closed before completion/);
  });
});
