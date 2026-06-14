/**
 * CodingAgent conformance — FakeCodingAgent + EchoCodingAgent contract tests.
 *
 * @rule R4, R16, R34 — enumerated errors, monotonic seq, logical ordering
 * Search: .opencode/rules/port-contracts.md, event-sourcing.md
 */
import { describe, it, expect } from "vitest";

import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import { EchoCodingAgent } from "../../src/lib/agent/echo-coding-agent";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";
import type { AgentEvent, CodingAgent } from "../../src/lib/agent/coding-agent";

function fakeHandle(overrides?: Partial<SandboxHandle>): SandboxHandle {
  return {
    provider: "test",
    sandboxId: "sb_test_1",
    providerObjectId: "obj_test_1",
    tunnelUrl: "http://localhost:4096",
    ...overrides,
  };
}

async function drain(agent: CodingAgent, messageId: string): Promise<AgentEvent[]> {
  const evs: AgentEvent[] = [];
  for await (const ev of agent.prompt({ content: "hello world", model: null, messageId })) {
    evs.push(ev);
  }
  return evs;
}

/**
 * Shared CodingAgent conformance suite — the structural contract every coding
 * agent must honor, regardless of implementation. Run it against each adapter
 * via `runCodingAgentConformanceSuite(label, () => new XAgent())`. When the real
 * OpenCode agent lands, add one more call here and it is held to the identical
 * invariants — that is the gate that makes the fake → real swap safe.
 */
export function runCodingAgentConformanceSuite(
  label: string,
  makeAgent: () => CodingAgent,
): void {
  describe(`CodingAgent conformance — ${label}`, () => {
    it("name is a non-empty string", () => {
      expect(typeof makeAgent().name).toBe("string");
      expect(makeAgent().name.length).toBeGreaterThan(0);
    });

    it("startSession returns a non-empty agentSessionId", async () => {
      const { agentSessionId } = await makeAgent().startSession(fakeHandle());
      expect(typeof agentSessionId).toBe("string");
      expect(agentSessionId.length).toBeGreaterThan(0);
    });

    it("startSession returns a distinct id per call", async () => {
      const agent = makeAgent();
      const a = await agent.startSession(fakeHandle());
      const b = await agent.startSession(fakeHandle());
      expect(a.agentSessionId).not.toBe(b.agentSessionId);
    });

    it("prompt yields at least one event", async () => {
      const evs = await drain(makeAgent(), "m1");
      expect(evs.length).toBeGreaterThanOrEqual(1);
    });

    it("prompt yields strictly increasing seq", async () => {
      const evs = await drain(makeAgent(), "m2");
      for (let i = 1; i < evs.length; i++) {
        expect(evs[i].seq).toBeGreaterThan(evs[i - 1].seq);
      }
    });

    it("prompt's final event is execution_complete (healthy run)", async () => {
      const evs = await drain(makeAgent(), "m3");
      expect(evs.at(-1)?.kind).toBe("execution_complete");
    });

    it("every event echoes the prompt's messageId", async () => {
      const evs = await drain(makeAgent(), "mid-42");
      expect(evs.length).toBeGreaterThan(0);
      for (const ev of evs) expect(ev.messageId).toBe("mid-42");
    });

    it("stop(reason) resolves", async () => {
      await expect(makeAgent().stop("test reason")).resolves.toBeUndefined();
    });

    it("status returns healthy: true for a fresh agent", async () => {
      const s = await makeAgent().status();
      expect(s).toHaveProperty("healthy");
      expect(s.healthy).toBe(true);
    });
  });
}

// ── Run the shared suite against every coding agent we have ──────────────────
runCodingAgentConformanceSuite("FakeCodingAgent", () => new FakeCodingAgent());
runCodingAgentConformanceSuite("EchoCodingAgent", () => new EchoCodingAgent());
// OpenCodeAgent OPT-IN (Node only): requires a real OpenCode server at the tunnel
// URL (SandboxHandle.tunnelUrl) — it speaks HTTP/SSE to a live server, so no
// fake/in-process transport is possible. Running it here in vitest (Workers pool)
// would require a running OpenCode server. Use the Node runner instead:
//   npx tsx scripts/opencode-acp-conformance.ts   (ACP transport)
//   npx tsx scripts/local-process-provider-conformance.ts (full local stack)
//   runCodingAgentConformanceSuite("OpenCodeAgent", () => new OpenCodeAgent(/* tunnelUrl needed */));

// ── FakeCodingAgent-specific contract — scripted-replay semantics ────────────
// These assert the *fake's* job: replay an injected script verbatim, append
// exactly one terminal. They are not universal (a real agent generates its own
// stream), so they stay scoped to FakeCodingAgent.
describe("FakeCodingAgent — scripted replay", () => {
  it("empty script yields exactly one event (synthesized execution_complete)", async () => {
    let count = 0;
    let last: AgentEvent | undefined;
    for await (const ev of new FakeCodingAgent().prompt({ content: "hi", model: null, messageId: "m1" })) {
      count++;
      last = ev;
    }
    expect(count).toBe(1);
    expect(last?.kind).toBe("execution_complete");
  });

  it("yields N+1 events for N script events", async () => {
    const script: AgentEvent[] = [
      { kind: "token", messageId: "", seq: 1, payload: { text: "a" } },
      { kind: "token", messageId: "", seq: 2, payload: { text: "b" } },
      { kind: "token", messageId: "", seq: 3, payload: { text: "c" } },
    ];
    let count = 0;
    for await (const _ev of new FakeCodingAgent(script).prompt({ content: "", model: null, messageId: "m1" })) {
      count++;
    }
    expect(count).toBe(4); // 3 script + 1 execution_complete
  });

  it("synthesized terminal seq follows the last script seq", async () => {
    const script: AgentEvent[] = [
      { kind: "token", messageId: "", seq: 1, payload: { text: "x" } },
      { kind: "tool_result", messageId: "", seq: 2, payload: { result: "ok" } },
    ];
    let last: AgentEvent | undefined;
    for await (const ev of new FakeCodingAgent(script).prompt({ content: "", model: null, messageId: "my" })) {
      last = ev;
    }
    expect(last?.kind).toBe("execution_complete");
    expect(last?.seq).toBe(3);
  });

  it("does NOT double-append a terminal when the script already ends in one", async () => {
    const script: AgentEvent[] = [
      { kind: "token", messageId: "", seq: 1, payload: { text: "x" } },
      { kind: "execution_complete", messageId: "", seq: 2, payload: { stopReason: "end_turn" } },
    ];
    const evs: AgentEvent[] = [];
    for await (const ev of new FakeCodingAgent(script).prompt({ content: "", model: null, messageId: "mz" })) {
      evs.push(ev);
    }
    expect(evs.length).toBe(2);
    expect(evs.filter((e) => e.kind === "execution_complete").length).toBe(1);
  });
});
