/**
 * USER-ID THREADING — innermost seam. Prove a userId rides ACP
 * PromptRequest._meta from the client all the way into the agent's runAgent loop.
 *
 * ZERO infra: in-memory transport, no control plane / sandbox / contract / real
 * agent. This is the smallest hop in the identity path; the production chain
 * (frontend → resolveContext → DO → AgentRunContract → sandbox → here) wires
 * OUTWARD from this proven seam.
 */
import { afterEach, describe, expect, it } from "vitest";
import { AcpClient, createAcpRouter } from "@agent-coordinator/acp-client";
import {
  DurableFrameTransport,
  type FrameTransport,
} from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../../src/lib/sandbox/local-bridge/durable-acp-stream";
import { AcpAgent, type AcpTransport } from "../../src/lib/agent/acp-agent";

// ── In-memory bidirectional frame link (same pattern as acp-over-durable) ──────

class RawEnd implements FrameTransport {
  peer?: RawEnd;
  #frame?: (f: unknown) => void;
  async connect(): Promise<void> {}
  async send(frame: unknown): Promise<void> {
    this.peer?.#deliver(frame);
  }
  onFrame(h: (f: unknown) => void): void {
    this.#frame = h;
  }
  onClose(): void {}
  async close(): Promise<void> {}
  #deliver(frame: unknown): void {
    this.#frame?.(frame);
  }
}

function linkPair(): { a: RawEnd; b: RawEnd } {
  const a = new RawEnd();
  const b = new RawEnd();
  a.peer = b;
  b.peer = a;
  return { a, b };
}

// What the agent loop actually received as PromptRequest._meta.
let captured: Record<string, unknown> | undefined;

afterEach(() => {
  captured = undefined;
});

async function wireClient(): Promise<AcpClient> {
  const { a, b } = linkPair();

  // Client side (stands in for the control plane / DO).
  const durableA = new DurableFrameTransport(a, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableA.connect();
  const client = new AcpClient({ stream: durableAcpStream(durableA) });

  // Agent side: a router whose runAgent records the _meta it was handed.
  const durableB = new DurableFrameTransport(b, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableB.connect();
  const router = createAcpRouter({
    send: (msg) => void durableB.send(msg),
    runAgent: async function* (input) {
      captured = input.meta;
      yield "ok";
    },
  });
  durableB.onFrame((frame) => void router.handleMessage(frame));

  return client;
}

async function openSession(client: AcpClient): Promise<string> {
  await client.initialize();
  const session = await client.newSession({
    cwd: "/workspace",
    mcpServers: [],
    additionalDirectories: [],
  });
  return session.sessionId;
}

describe("userId threads through ACP PromptRequest._meta", () => {
  it("client _meta.userId reaches the agent runAgent loop", async () => {
    const client = await wireClient();
    const sessionId = await openSession(client);

    const { response } = await client.prompt(sessionId, {
      prompt: [{ type: "text", text: "hi" }],
      _meta: { userId: "u_12345" },
    });

    expect(response.stopReason).toBe("end_turn");
    expect(captured).toEqual({ userId: "u_12345" });
  });

  it("absent _meta → agent sees undefined (no phantom identity)", async () => {
    const client = await wireClient();
    const sessionId = await openSession(client);

    await client.prompt(sessionId, { prompt: [{ type: "text", text: "hi" }] });

    expect(captured).toBeUndefined();
  });
});

// ── Step 2: through our actual AcpAgent (not a raw AcpClient) ──────────────────

async function wireAgent(userId?: string): Promise<AcpAgent> {
  const { a, b } = linkPair();

  // Client side: an AcpTransport that hands AcpAgent the durable ACP stream.
  const durableA = new DurableFrameTransport(a, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableA.connect();
  const transport: AcpTransport = {
    open: async () => ({ stream: durableAcpStream(durableA), dispose: () => {} }),
  };

  // Agent side: router whose runAgent records the _meta it was handed.
  const durableB = new DurableFrameTransport(b, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableB.connect();
  const router = createAcpRouter({
    send: (msg) => void durableB.send(msg),
    runAgent: async function* (input) {
      captured = input.meta;
      yield "ok";
    },
  });
  durableB.onFrame((frame) => void router.handleMessage(frame));

  return new AcpAgent({ name: "test-acp", cwd: "/workspace", userId, transport });
}

async function drainPrompt(agent: AcpAgent): Promise<string> {
  let lastKind = "";
  for await (const ev of agent.prompt({ content: "hi", model: null, messageId: "m1" })) {
    lastKind = ev.kind;
  }
  return lastKind;
}

describe("userId threads through our AcpAgent (not just a raw client)", () => {
  it("AcpAgent built with userId stamps _meta.userId → reaches runAgent", async () => {
    const agent = await wireAgent("u_999");
    await agent.startSession({ provider: "test", sandboxId: "s", providerObjectId: "s" });
    const lastKind = await drainPrompt(agent);
    expect(lastKind).toBe("execution_complete");
    expect(captured).toEqual({ userId: "u_999" });
  });

  it("AcpAgent without userId → agent sees no _meta", async () => {
    const agent = await wireAgent(undefined);
    await agent.startSession({ provider: "test", sandboxId: "s", providerObjectId: "s" });
    await drainPrompt(agent);
    expect(captured).toBeUndefined();
  });
});
