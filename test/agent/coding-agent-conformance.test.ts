import { describe, it, expect } from "vitest";

import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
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

describe("CodingAgent conformance — FakeCodingAgent", () => {
  let agent: CodingAgent;

  it("startSession returns non-empty agentSessionId", async () => {
    agent = new FakeCodingAgent();
    const { agentSessionId } = await agent.startSession(fakeHandle());
    expect(agentSessionId).toBeTruthy();
    expect(typeof agentSessionId).toBe("string");
    expect(agentSessionId.length).toBeGreaterThan(0);
  });

  it("startSession increments agentSessionId per call", async () => {
    const a = new FakeCodingAgent();
    const s1 = await a.startSession(fakeHandle());
    const s2 = await a.startSession(fakeHandle());
    expect(s1.agentSessionId).not.toBe(s2.agentSessionId);
  });

  describe("prompt — seq monotonicity", () => {
    it("yields strictly increasing seq when no script events", async () => {
      const a = new FakeCodingAgent();
      const evs: AgentEvent[] = [];
      for await (const ev of a.prompt({
        content: "hello",
        model: null,
        messageId: "m1",
      })) {
        evs.push(ev);
      }
      expect(evs.length).toBeGreaterThanOrEqual(1);
      for (let i = 1; i < evs.length; i++) {
        expect(evs[i].seq).toBeGreaterThan(evs[i - 1].seq);
      }
    });

    it("yields strictly increasing seq with script events", async () => {
      const script: AgentEvent[] = [
        {
          kind: "token",
          messageId: "",
          seq: 1,
          payload: { text: "foo" },
        },
        {
          kind: "reasoning",
          messageId: "",
          seq: 2,
          payload: { detail: "thinking" },
        },
        {
          kind: "tool_call",
          messageId: "",
          seq: 3,
          payload: { name: "read", args: {} },
        },
      ];
      const a = new FakeCodingAgent(script);
      const evs: AgentEvent[] = [];
      for await (const ev of a.prompt({
        content: "",
        model: "anthropic/sonnet",
        messageId: "m2",
      })) {
        evs.push(ev);
      }
      expect(evs.length).toBeGreaterThan(0);
      for (let i = 1; i < evs.length; i++) {
        expect(evs[i].seq).toBeGreaterThan(evs[i - 1].seq);
      }
    });

    it("seq resets per messageId", async () => {
      const script: AgentEvent[] = [
        {
          kind: "token",
          messageId: "",
          seq: 10,
          payload: { text: "a" },
        },
      ];
      const a = new FakeCodingAgent(script);
      const m1: AgentEvent[] = [];
      for await (const ev of a.prompt({
        content: "",
        model: null,
        messageId: "m1",
      })) {
        m1.push(ev);
      }
      const m2: AgentEvent[] = [];
      for await (const ev of a.prompt({
        content: "",
        model: null,
        messageId: "m2",
      })) {
        m2.push(ev);
      }
      // seq is strictly increasing within each message (independent per messageId).
      // The fake uses the script's seq values, so both messages start at 10.
      expect(m1.length).toBeGreaterThan(0);
      expect(m2.length).toBeGreaterThan(0);
      for (let i = 1; i < m1.length; i++) {
        expect(m1[i].seq).toBeGreaterThan(m1[i - 1].seq);
      }
      for (let i = 1; i < m2.length; i++) {
        expect(m2[i].seq).toBeGreaterThan(m2[i - 1].seq);
      }
    });
  });

  describe("prompt — final event", () => {
    it("final event kind is execution_complete with empty script", async () => {
      const a = new FakeCodingAgent();
      let last: AgentEvent | undefined;
      for await (const ev of a.prompt({
        content: "test",
        model: null,
        messageId: "mx",
      })) {
        last = ev;
      }
      expect(last).toBeDefined();
      expect(last!.kind).toBe("execution_complete");
    });

    it("final event kind is execution_complete with script events", async () => {
      const script: AgentEvent[] = [
        {
          kind: "token",
          messageId: "",
          seq: 1,
          payload: { text: "thinking" },
        },
        {
          kind: "tool_result",
          messageId: "",
          seq: 2,
          payload: { result: "ok" },
        },
      ];
      const a = new FakeCodingAgent(script);
      let last: AgentEvent | undefined;
      for await (const ev of a.prompt({
        content: "",
        model: null,
        messageId: "my",
      })) {
        last = ev;
      }
      expect(last).toBeDefined();
      expect(last!.kind).toBe("execution_complete");
      // seq follows the last script seq
      expect(last!.seq).toBe(3);
    });

    it("messageId is echoed on every event", async () => {
      const script: AgentEvent[] = [
        {
          kind: "token",
          messageId: "",
          seq: 1,
          payload: { text: "x" },
        },
        {
          kind: "step_finish",
          messageId: "",
          seq: 2,
          payload: {},
        },
      ];
      const a = new FakeCodingAgent(script);
      for await (const ev of a.prompt({
        content: "ping",
        model: "openai/gpt4",
        messageId: "mid-42",
      })) {
        expect(ev.messageId).toBe("mid-42");
      }
    });
  });

  it("stop(reason) resolves", async () => {
    const a = new FakeCodingAgent();
    await expect(a.stop("test reason")).resolves.toBeUndefined();
  });

  it("status returns healthy: true", async () => {
    const a = new FakeCodingAgent();
    const s = await a.status();
    expect(s).toHaveProperty("healthy");
    expect(s.healthy).toBe(true);
  });

  it("name is 'fake'", () => {
    const a = new FakeCodingAgent();
    expect(a.name).toBe("fake");
  });

  it("prompt yields at least one event (execution_complete) when script is empty", async () => {
    const a = new FakeCodingAgent();
    let count = 0;
    for await (const _ev of a.prompt({
      content: "hello",
      model: null,
      messageId: "m1",
    })) {
      count++;
    }
    expect(count).toBe(1);
  });

  it("prompt yields N+1 events for N script events", async () => {
    const script: AgentEvent[] = [
      { kind: "token", messageId: "", seq: 1, payload: { text: "a" } },
      { kind: "token", messageId: "", seq: 2, payload: { text: "b" } },
      { kind: "token", messageId: "", seq: 3, payload: { text: "c" } },
    ];
    const a = new FakeCodingAgent(script);
    let count = 0;
    for await (const _ev of a.prompt({
      content: "hi",
      model: null,
      messageId: "m1",
    })) {
      count++;
    }
    expect(count).toBe(4); // 3 script + 1 execution_complete
  });
});
