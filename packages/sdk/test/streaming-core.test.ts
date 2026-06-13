import { describe, expect, it } from "vitest";
import { AgentCoordinator } from "../src/index.js";
import { runPromptCore, type WSFactory } from "../src/streaming-core.js";
import { BridgeError } from "../src/errors.js";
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
