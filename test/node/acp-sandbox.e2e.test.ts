/**
 * ACP SANDBOX — prove the sandbox runtime works end-to-end over an in-memory
 * FrameTransport with a FakeCodingAgent, then survive a transport drop.
 *
 * This is the ACP analogue of the bridge-protocol local-runtime.e2e.test.ts.
 * The abstractions proven:
 *   AcpClient ↔ FrameTransport (in-memory RawEnd pair) ↔ startAcpSandbox(wrapCodingAgent(FakeCodingAgent))
 *
 * The agent is swappable (any CodingAgent), the transport is swappable (any
 * FrameTransport — in-memory for CI, DurableFrameTransport over WS for real).
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  AcpClient,
  type AcpSession,
} from "@agent-coordinator/acp-client";
import { DurableFrameTransport, type FrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../../src/lib/sandbox/local-bridge/durable-acp-stream";
import {
  FakeCodingAgent,
} from "../../src/lib/agent/fake-coding-agent";
import {
  startAcpSandbox,
  wrapCodingAgent,
} from "../../src/lib/sandbox/local-bridge/acp-sandbox-runtime";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";

// ── In-memory bidirectional raw frame link (same pattern as acp-over-durable) ──

class RawEnd implements FrameTransport {
  peer?: RawEnd;
  #frame?: (f: unknown) => void;
  #close?: (i: { code: number }) => void;
  #up = true;
  async connect(): Promise<void> { this.#up = true; }
  async send(frame: unknown): Promise<void> { this.peer?.#deliver(frame); }
  onFrame(h: (f: unknown) => void): void { this.#frame = h; }
  onClose(h: (i: { code: number }) => void): void { this.#close = h; }
  async close(): Promise<void> { this.#up = false; }
  #deliver(frame: unknown): void { this.#frame?.(frame); }
  /** Simulate an abnormal drop — the durable transport will reconnect. */
  async fireClose(code = 1006): Promise<void> { this.#close?.({ code }); }
}

function linkPair(): { client: RawEnd; sandbox: RawEnd } {
  const client = new RawEnd();
  const sandbox = new RawEnd();
  client.peer = sandbox;
  sandbox.peer = client;
  return { client, sandbox };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const TOKENS: AgentEvent[] = [
  { kind: "token", messageId: "", seq: 1, payload: { text: "Hello " } },
  { kind: "token", messageId: "", seq: 2, payload: { text: "world" } },
];

const INSTANT = { sleep: async () => {}, reconnect: { baseMs: 0 } };

interface Wired {
  client: AcpClient;
  drop: () => Promise<void>;
  stop: () => Promise<void>;
}

async function wire(script?: AgentEvent[]): Promise<Wired> {
  const { client: rawClient, sandbox: rawSandbox } = linkPair();
  const drop = () => Promise.all([rawClient.fireClose(), rawSandbox.fireClose()]);

  // Client side: durable transport → AcpClient.
  const clientTransport = new DurableFrameTransport(rawClient, {
    isCritical: acpIsCritical,
    ...INSTANT,
  });
  await clientTransport.connect();
  const client = new AcpClient({
    stream: durableAcpStream(clientTransport),
  });

  // Sandbox side: durable transport → startAcpSandbox.
  const sandboxTransport = new DurableFrameTransport(rawSandbox, {
    isCritical: acpIsCritical,
    ...INSTANT,
  });
  await sandboxTransport.connect();
  const runtime = await startAcpSandbox({
    identity: {
      sandboxId: "sb-test-1",
      sessionId: "sess-test-1",
      authToken: "unused",
      controlPlaneUrl: "in-memory",
    },
    agent: new FakeCodingAgent(script ?? TOKENS),
    transport: sandboxTransport,
  });

  return {
    client,
    drop,
    stop: async () => {
      await runtime.stop("teardown");
      await clientTransport.close();
      await sandboxTransport.close();
    },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

let wired: Wired | undefined;

afterEach(async () => {
  await wired?.stop().catch(() => {});
  wired = undefined;
});

describe("ACP sandbox runtime", () => {
  it("wrapCodingAgent yields token text as ACP string chunks", async () => {
    const agent = new FakeCodingAgent([
      { kind: "token", messageId: "", seq: 1, payload: { text: "alpha" } },
      { kind: "token", messageId: "", seq: 2, payload: { text: "beta" } },
    ]);
    const gen = wrapCodingAgent(agent)({
      session: { id: "s1", cwd: "/tmp", additionalDirectories: [], mcpServers: [], history: [] },
      promptText: "ignored",
      signal: new AbortController().signal,
    });
    const chunks: string[] = [];
    for await (const c of gen) chunks.push(c);
    expect(chunks).toEqual(["alpha", "beta"]);
  });

  it("wrapCodingAgent yields only tokens (not synthetic terminals)", async () => {
    const agent = new FakeCodingAgent([
      { kind: "token", messageId: "", seq: 1, payload: { text: "done" } },
    ]);
    const gen = wrapCodingAgent(agent)({
      session: { id: "s2", cwd: "/tmp", additionalDirectories: [], mcpServers: [], history: [] },
      promptText: "",
      signal: new AbortController().signal,
    });
    const chunks: string[] = [];
    for await (const c of gen) chunks.push(c);
    expect(chunks).toEqual(["done"]);
  });

  it("ACP sandbox: prompt completes end-to-end over in-memory transport", async () => {
    wired = await wire();
    const session = await wired.client.newSession({ cwd: "/tmp/test" });

    const { updates, response } = await wired.client.prompt(session.sessionId, {
      prompt: [{ type: "text", text: "say hi" }],
    });

    expect(response.stopReason).toBe("end_turn");
    const text = updates.map((u) => JSON.stringify(u)).join("");
    expect(text).toContain("Hello");
    expect(text).toContain("world");
  });

  it("ACP sandbox: survives transport drop — second prompt completes after reconnect", async () => {
    wired = await wire();
    const session = await wired.client.newSession({ cwd: "/tmp/test" });

    const first = await wired.client.prompt(session.sessionId, {
      prompt: [{ type: "text", text: "one" }],
    });
    expect(first.response.stopReason).toBe("end_turn");

    // Drop both ends of the transport — the durable transports reconnect internally.
    await wired.drop();

    // The session is still alive: a second prompt completes.
    const second = await wired.client.prompt(session.sessionId, {
      prompt: [{ type: "text", text: "two" }],
    });
    expect(second.response.stopReason).toBe("end_turn");
  });
});
