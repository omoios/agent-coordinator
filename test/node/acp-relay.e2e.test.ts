/**
 * T3 gate — the sandbox-side ACP relay is TRANSPARENT and DURABLE. Drives the
 * full keystone path WITH the relay + an ndjson duplex in the agent position
 * (standing in for `opencode acp`'s stdio):
 *
 *   AcpClient(DO) ⇄ durable ⇄ link ⇄ durable ⇄ [relay] ⇄ ndjson duplex ⇄ AcpRouter
 *
 * Proves: a prompt completes through the relay, and a NEW prompt still completes
 * after a transient reconnect (the relay doesn't break the durable survival).
 *
 * @rule R28 — at-least-once / connection survives reconnect
 */
import { describe, expect, it } from "vitest";
import { AcpClient, createAcpRouter } from "@agent-coordinator/acp-client";
import { DurableFrameTransport, type FrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../../src/lib/sandbox/local-bridge/durable-acp-stream";
import { startAcpRelay, type NdjsonDuplex } from "../../src/lib/sandbox/local-bridge/acp-relay";

// In-memory bidirectional raw frame link (the "wire").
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
      queueMicrotask(() => peer.#frame?.(frame));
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
  async fireClose(): Promise<void> {
    this.#up = false;
    await this.#close?.({ code: 1006 });
  }
}

// An ndjson duplex backed by an AcpRouter — the test stand-in for `opencode acp` stdio.
function routerDuplex(): NdjsonDuplex {
  let onLine: ((line: string) => void) | undefined;
  const router = createAcpRouter({
    send: (msg) => onLine?.(JSON.stringify(msg)), // agent → relay (stdout)
    runAgent: async function* () {
      yield "ok";
    },
  });
  return {
    writeLine: (line) => void router.handleText(line), // relay → agent (stdin)
    onLine: (h) => {
      onLine = h;
    },
    close: () => {},
  };
}

async function wireWithRelay(): Promise<{ client: AcpClient; drop: () => Promise<void> }> {
  const a = new RawEnd();
  const b = new RawEnd();
  a.peer = b;
  b.peer = a;

  // DO side: AcpClient over the durable stream.
  const durableA = new DurableFrameTransport(a, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableA.connect();
  const client = new AcpClient({ stream: durableAcpStream(durableA) });

  // Sandbox side: durable transport → RELAY → ndjson duplex (opencode stand-in).
  const durableB = new DurableFrameTransport(b, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableB.connect();
  startAcpRelay(routerDuplex(), durableB);

  return { client, drop: async () => void (await Promise.all([a.fireClose(), b.fireClose()])) };
}

async function openSession(client: AcpClient): Promise<string> {
  await client.initialize();
  const s = await client.newSession({ cwd: "/workspace", mcpServers: [], additionalDirectories: [] });
  return s.sessionId;
}

describe("ACP relay (sandbox side) — transparent + durable", () => {
  it("T3-A: a prompt completes through the relay end-to-end", async () => {
    const { client } = await wireWithRelay();
    const sessionId = await openSession(client);
    const { response } = await client.prompt(sessionId, { prompt: [{ type: "text", text: "hi" }] });
    expect(response.stopReason).toBeTruthy();
  });

  it("T3-B: after a transient reconnect, a NEW prompt still completes through the relay", async () => {
    const { client, drop } = await wireWithRelay();
    const sessionId = await openSession(client);
    await client.prompt(sessionId, { prompt: [{ type: "text", text: "one" }] });

    await drop(); // transient WS drop on both ends

    const { response } = await client.prompt(sessionId, { prompt: [{ type: "text", text: "two" }] });
    expect(response.stopReason).toBeTruthy(); // relay + durable survived the drop
  });
});
