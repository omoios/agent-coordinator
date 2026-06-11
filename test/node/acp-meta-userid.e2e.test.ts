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
import { wrapCodingAgent } from "../../src/lib/sandbox/local-bridge/acp-sandbox-runtime";
import type { AcpAgentInput } from "@agent-coordinator/acp-client";
import type { AgentEvent, CodingAgent } from "../../src/lib/agent/coding-agent";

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

async function drainPrompt(agent: AcpAgent, meta?: Record<string, unknown>): Promise<string> {
  let lastKind = "";
  for await (const ev of agent.prompt({
    content: "hi",
    model: null,
    messageId: "m1",
    ...(meta ? { meta } : {}),
  })) {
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

// ── Step 3: per-turn sender identity overrides the per-run owner ────────────────

describe("per-turn meta.userId overrides the per-run owner (AcpAgent.prompt)", () => {
  it("prompt-time meta.userId wins over the constructor userId", async () => {
    const agent = await wireAgent("u_run");
    await agent.startSession({ provider: "test", sandboxId: "s", providerObjectId: "s" });
    const lastKind = await drainPrompt(agent, { userId: "u_turn" });
    expect(lastKind).toBe("execution_complete");
    expect(captured).toEqual({ userId: "u_turn" });
  });

  it("prompt-time meta.userId works even without a per-run owner", async () => {
    const agent = await wireAgent(undefined);
    await agent.startSession({ provider: "test", sandboxId: "s", providerObjectId: "s" });
    await drainPrompt(agent, { userId: "u_turn" });
    expect(captured).toEqual({ userId: "u_turn" });
  });

  it("no per-turn meta → falls back to the per-run owner", async () => {
    const agent = await wireAgent("u_run");
    await agent.startSession({ provider: "test", sandboxId: "s", providerObjectId: "s" });
    await drainPrompt(agent);
    expect(captured).toEqual({ userId: "u_run" });
  });
});

// ── The production seam: wrapCodingAgent must forward the router's per-turn meta ──

describe("wrapCodingAgent forwards per-turn meta to the inner agent.prompt", () => {
  it("hands the router's input.meta straight to agent.prompt", async () => {
    let seen: Record<string, unknown> | undefined;
    let sawMetaKey = false;
    const spy: CodingAgent = {
      name: "spy",
      startSession: async () => ({ agentSessionId: "s" }),
      stop: async () => {},
      status: async () => ({ healthy: true }),
      async *prompt(input): AsyncIterable<AgentEvent> {
        sawMetaKey = "meta" in input;
        seen = input.meta;
        yield { kind: "token", messageId: input.messageId, seq: 1, payload: { text: "ok" } };
      },
    };

    const run = wrapCodingAgent(spy);
    const input: AcpAgentInput = {
      session: { id: "sess-1", cwd: "/w", additionalDirectories: [], mcpServers: [] },
      promptText: "hi",
      signal: new AbortController().signal,
      meta: { userId: "u_turn" },
    };
    const out: string[] = [];
    for await (const chunk of run(input)) out.push(chunk);

    expect(out.join("")).toBe("ok");
    expect(sawMetaKey).toBe(true);
    expect(seen).toEqual({ userId: "u_turn" });
  });
});
