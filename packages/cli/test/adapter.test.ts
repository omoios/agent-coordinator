import { describe, expect, it } from "vitest";
import { createAdapter } from "../src/adapter.js";
import type {
  AgentCoordinator,
  Session,
  StreamEvent,
} from "@agent-coordinator/sdk";

interface YieldedPart {
  type: string;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  status?: string;
}

// ── Fake SDK ────────────────────────────────────────────────────────────────
// We don't want the adapter test to actually open a websocket. Build a minimal
// AgentCoordinator stub whose .sessions.create() returns a Session whose
// .stream() yields a scripted event sequence.

function makeFakeClient(scripted: StreamEvent[]): AgentCoordinator {
  const session: Session = {
    id: "test-session",
    row: { id: "test-session" },
    files: undefined as never,
    refresh() {
      return Promise.resolve(this);
    },
    start() {
      return Promise.resolve({ success: true, status: "spawning" });
    },
    stop() {
      return Promise.resolve();
    },
    ask(): Promise<string> {
      throw new Error("not used");
    },
    stream(): AsyncGenerator<StreamEvent, void, void> {
      return (async function* () {
        for (const ev of scripted) yield ev;
      })();
    },
  } as unknown as Session;

  return {
    apiKey: "fake",
    url: "http://fake",
    sessions: {
      create: () => Promise.resolve(session),
      get: () => session,
    },
  } as unknown as AgentCoordinator;
}

async function collectYields(
  scripted: StreamEvent[],
  prompt = "hello",
): Promise<YieldedPart[][]> {
  const client = makeFakeClient(scripted);
  const adapter = createAdapter(client, {
    cfg: {
      url: "http://fake",
      key: "fake",
      repo: "octocat/Hello-World",
      branch: "main",
      model: "fake-model",
    },
  });

  const messages = [
    {
      role: "user",
      content: [{ type: "text", text: prompt }],
    },
  ];

  const yields: YieldedPart[][] = [];
  const ac = new AbortController();
  const gen = adapter.run({
    messages: messages as never,
    runConfig: {} as never,
    abortSignal: ac.signal,
    context: {} as never,
    config: {} as never,
    unstable_getMessage: () => messages[0] as never,
  });
  if (!gen || typeof (gen as AsyncGenerator).next !== "function") {
    throw new Error("adapter.run did not return an async iterable");
  }
  const iter = gen as AsyncGenerator<{ content: readonly Record<string, unknown>[] }>;
  for await (const result of iter) {
    yields.push(result.content as YieldedPart[]);
  }
  return yields;
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe("CLI adapter · streaming → ChatModelRunResult parts", () => {
  it("translates token deltas into a single text part that grows", async () => {
    const yields = await collectYields([
      { type: "token", delta: "Hel", accumulated: "Hel", messageId: "m" },
      { type: "token", delta: "lo", accumulated: "Hello", messageId: "m" },
      { type: "done", text: "Hello", messageId: "m", success: true },
    ]);
    expect(yields.length).toBeGreaterThanOrEqual(2);
    const lastTextParts = yields.at(-1)!.filter((p) => p.type === "text");
    expect(lastTextParts).toHaveLength(1);
    expect(lastTextParts[0]!.text).toBe("Hello");
  });

  it("emits reasoning parts before tool/text parts", async () => {
    const yields = await collectYields([
      { type: "reasoning", delta: "thinking…", accumulated: "thinking…", messageId: "m" },
      { type: "tool_call", callId: "c1", tool: "read", args: { filePath: "/x" }, status: "input-available", messageId: "m" },
      { type: "tool_call", callId: "c1", tool: "read", args: { filePath: "/x" }, status: "output-available", output: "hi", messageId: "m" },
      { type: "token", delta: "Done.", accumulated: "Done.", messageId: "m" },
      { type: "done", text: "Done.", messageId: "m", success: true },
    ]);
    const last = yields.at(-1)!;

    const types = last.map((p) => p.type);
    expect(types).toContain("reasoning");
    expect(types).toContain("agentctl-tool");
    expect(types).toContain("text");
    expect(types.indexOf("reasoning")).toBeLessThan(types.indexOf("agentctl-tool"));
    expect(types.indexOf("agentctl-tool")).toBeLessThan(types.indexOf("text"));

    const tool = last.find((p) => p.type === "agentctl-tool")!;
    expect(tool.toolCallId).toBe("c1");
    expect(tool.toolName).toBe("read");
    expect(tool.status).toBe("output-available");
  });

  it("dedupes by callId across multiple tool_call events", async () => {
    const yields = await collectYields([
      { type: "tool_call", callId: "c1", tool: "read", args: {}, status: "input-available", messageId: "m" },
      { type: "tool_call", callId: "c1", tool: "read", args: {}, status: "output-available", output: "ok", messageId: "m" },
      { type: "tool_call", callId: "c2", tool: "bash", args: { command: "ls" }, status: "input-available", messageId: "m" },
      { type: "done", text: "", messageId: "m", success: true },
    ]);
    const final = yields.at(-1)!;
    const tools = final.filter((p) => p.type === "agentctl-tool");
    expect(tools).toHaveLength(2);
    expect(tools.map((t) => t.toolCallId).sort()).toEqual(["c1", "c2"]);
    // c1 should be in its terminal state (output-available)
    expect(tools.find((t) => t.toolCallId === "c1")!.status).toBe("output-available");
  });

  it("does NOT double-concat when tokens arrive cumulative-style", async () => {
    // Simulates the "TheThe user wantsThe user wants to..." regression we hit
    // when the adapter mistakenly appended cumulative content.
    const yields = await collectYields([
      { type: "token", delta: "The", accumulated: "The", messageId: "m" },
      { type: "token", delta: " user", accumulated: "The user", messageId: "m" },
      { type: "token", delta: " wants", accumulated: "The user wants", messageId: "m" },
      { type: "done", text: "The user wants", messageId: "m", success: true },
    ]);
    const final = yields.at(-1)!.filter((p) => p.type === "text");
    expect(final[0]!.text).toBe("The user wants");
    expect(final[0]!.text).not.toMatch(/(The){2,}/);
  });

  it("emits a single empty text part when done with no content", async () => {
    const yields = await collectYields([
      { type: "done", text: "", messageId: "m", success: true },
    ]);
    expect(yields.length).toBeGreaterThanOrEqual(1);
    const final = yields.at(-1)!;
    expect(final).toEqual([{ type: "text", text: "" }]);
  });
});
