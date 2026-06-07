/**
 * KEYSTONE (T1↔T2/T3 seam) — the REAL ACP stack runs over the durable transport,
 * end to end, and SURVIVES a reconnect. `AcpClient` (the DO side) ⇄
 * `DurableFrameTransport` linked pair ⇄ `AcpRouter` (the agent side). This is the
 * proof the whole design rests on (docs/handoff/acp-durable-transport-design.md §2):
 * ACP for semantics, the durable transport for at-least-once-across-reconnect.
 *
 * A2 is the differentiator vs. the naive `createWebSocketTransport`/`cfWsToStream`:
 * after a transient drop the ACP connection STILL works (the durable transport
 * reconnects internally and the stream never closed). The naive transport would
 * have ended the readable on the first drop and killed the session.
 *
 * @rule R28 — at-least-once / connection survives reconnect
 */
import { afterEach, describe, expect, it } from "vitest";
import { AcpClient, createAcpRouter } from "@agent-coordinator/acp-client";
import { DurableFrameTransport, type FrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../../src/lib/sandbox/local-bridge/durable-acp-stream";

// ── In-memory bidirectional raw frame link (the "wire") ──────────────────────
class RawEnd implements FrameTransport {
  peer?: RawEnd;
  #frame?: (f: unknown) => void;
  #close?: (i: { code: number }) => void | Promise<void>;
  #up = true;
  async connect(): Promise<void> {
    this.#up = true;
  }
  async send(frame: unknown): Promise<void> {
    if (this.#up && this.peer) {
      const peer = this.peer;
      queueMicrotask(() => peer.#deliver(frame));
    }
  }
  onFrame(h: (f: unknown) => void): void {
    this.#frame = h;
  }
  onClose(h: (i: { code: number }) => void): void {
    this.#close = h;
  }
  async close(): Promise<void> {
    this.#up = false;
  }
  #deliver(frame: unknown): void {
    this.#frame?.(frame);
  }
  async fireClose(): Promise<void> {
    this.#up = false;
    await this.#close?.({ code: 1006 }); // durable transport reconnects (calls connect → #up = true)
  }
}

function linkPair(): { a: RawEnd; b: RawEnd; drop: () => Promise<void> } {
  const a = new RawEnd();
  const b = new RawEnd();
  a.peer = b;
  b.peer = a;
  return { a, b, drop: async () => void (await Promise.all([a.fireClose(), b.fireClose()])) };
}

interface Wired {
  client: AcpClient;
  drop: () => Promise<void>;
}

async function wire(): Promise<Wired> {
  const { a, b, drop } = linkPair();

  // DO side: AcpClient over the durable ACP stream.
  const durableA = new DurableFrameTransport(a, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableA.connect();
  const client = new AcpClient({ stream: durableAcpStream(durableA) });

  // Agent side: AcpRouter fed by the durable transport's frames.
  const durableB = new DurableFrameTransport(b, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableB.connect();
  const router = createAcpRouter({
    send: (msg) => void durableB.send(msg),
    runAgent: async function* () {
      yield "hello";
      yield " world";
    },
  });
  durableB.onFrame((frame) => void router.handleMessage(frame));

  return { client, drop };
}

let wired: Wired | undefined;
afterEach(() => {
  wired = undefined;
});

async function openSession(client: AcpClient): Promise<string> {
  await client.initialize();
  const session = await client.newSession({ cwd: "/workspace", mcpServers: [], additionalDirectories: [] });
  return session.sessionId;
}

describe("ACP over the durable transport — keystone", () => {
  it("A1: initialize → newSession → prompt completes end-to-end over the durable transport", async () => {
    wired = await wire();
    const sessionId = await openSession(wired.client);

    const { updates, response } = await wired.client.prompt(sessionId, {
      prompt: [{ type: "text", text: "say hi" }],
    });

    expect(response.stopReason).toBeTruthy(); // the run terminated cleanly
    const text = updates
      .map((u) => JSON.stringify(u))
      .join("");
    expect(text).toContain("hello"); // the agent's streamed chunks arrived
  });

  it("A2: after a transient drop+reconnect, a NEW prompt STILL completes (connection survives)", async () => {
    wired = await wire();
    const sessionId = await openSession(wired.client);

    // First prompt works.
    const first = await wired.client.prompt(sessionId, { prompt: [{ type: "text", text: "one" }] });
    expect(first.response.stopReason).toBeTruthy();

    // Transient WS drop on BOTH ends — the durable transport reconnects internally.
    await wired.drop();

    // The session is still alive: a second prompt completes. (The naive transport
    // would have closed the readable on the drop and this would hang/throw.)
    const second = await wired.client.prompt(sessionId, { prompt: [{ type: "text", text: "two" }] });
    expect(second.response.stopReason).toBeTruthy();
  });
});
