import { describe, expect, it } from "vitest";
import { createAdapter } from "../src/index.js";
import type { StreamEvent } from "@agent-coordinator/sdk";
import {
  done,
  driveAdapter,
  errorEvent,
  makeFakeClient,
  reasoning,
  token,
  toolCall,
  type YieldedPart,
} from "./helpers.js";

describe("assistant-adapter · createAdapter → ChatModelRunResult parts", () => {
  // ── Group 1: Basic streaming ─────────────────────────────────────────────

  it("translates token deltas into a single growing text part", async () => {
    const { yields } = await driveAdapter([
      token("Hel"),
      token("Hello"),
      done("Hello"),
    ]);
    expect(yields.length).toBeGreaterThanOrEqual(2);
    const lastText = yields.at(-1)!.filter((p) => p.type === "text");
    expect(lastText).toHaveLength(1);
    expect(lastText[0]!.text).toBe("Hello");
  });

  it("emits reasoning parts before tool and text parts", async () => {
    const { yields } = await driveAdapter([
      reasoning("thinking…"),
      toolCall("c1", "read", "input-available", { args: { filePath: "/x" } }),
      toolCall("c1", "read", "output-available", { args: { filePath: "/x" }, output: "hi" }),
      token("Done."),
      done("Done."),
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
    expect(tool.result).toBe("hi");
  });

  it("merges tool_call events by callId, accumulating state", async () => {
    const { yields } = await driveAdapter([
      toolCall("c1", "read", "input-available"),
      toolCall("c1", "read", "output-available", { output: "ok" }),
      toolCall("c2", "bash", "input-available", { args: { command: "ls" } }),
      done(),
    ]);
    const final = yields.at(-1)!;
    const tools = final.filter((p) => p.type === "agentctl-tool");
    expect(tools).toHaveLength(2);
    expect(tools.map((t) => t.toolCallId).sort()).toEqual(["c1", "c2"]);
    expect(tools.find((t) => t.toolCallId === "c1")!.status).toBe("output-available");
  });

  it("emits final text from done event when different from last token", async () => {
    const { yields } = await driveAdapter([token("Hel"), done("Hello world")], {
      sessionId: "s-warm",
    });
    const finalText = yields.at(-1)!.filter((p) => p.type === "text");
    expect(finalText[0]!.text).toBe("Hello world");
    expect(yields).toHaveLength(2);
  });

  it("emits empty text part when done with no content", async () => {
    const { yields } = await driveAdapter([done("")]);
    expect(yields.length).toBeGreaterThanOrEqual(1);
    expect(yields.at(-1)!).toEqual([{ type: "text", text: "" }]);
  });

  // ── Group 2: Session lifecycle ───────────────────────────────────────────

  it("lazy-creates a session on first run when no sessionId is provided", async () => {
    const { spies, sessionReadyIds } = await driveAdapter([done("hi")]);
    expect(spies.createCalls).toBe(1);
    expect(spies.getCalls).toEqual([]);
    expect(sessionReadyIds).toEqual(["created-session"]);
  });

  it("reuses an existing session when sessionId is provided", async () => {
    const { spies, sessionReadyIds } = await driveAdapter([done("hi")], {
      sessionId: "s-abc",
    });
    expect(spies.createCalls).toBe(0);
    expect(spies.getCalls).toEqual(["s-abc"]);
    // onSessionReady fires only on creation, never on reuse.
    expect(sessionReadyIds).toEqual([]);
  });

  it("calls session.start() exactly once for newly-created sessions", async () => {
    const { spies } = await driveAdapter([done("hi")]);
    expect(spies.startCalls).toBe(1);
  });

  it("does NOT call session.start() for reused sessions", async () => {
    const { spies } = await driveAdapter([done("hi")], { sessionId: "s-abc" });
    expect(spies.startCalls).toBe(0);
  });

  it("invokes onSessionReady callback once on session creation", async () => {
    const { sessionReadyIds } = await driveAdapter([done("hi")]);
    expect(sessionReadyIds).toHaveLength(1);
    expect(sessionReadyIds[0]).toBe("created-session");
  });

  // ── Group 3: Error handling ──────────────────────────────────────────────

  it("throws when last message is not a user message", async () => {
    await expect(
      driveAdapter([done("hi")], {}, {
        messages: [{ role: "assistant", content: [{ type: "text", text: "x" }] }],
      }),
    ).rejects.toThrow(/expected last message to be a user message/);
  });

  it("throws when user message has no text content", async () => {
    await expect(
      driveAdapter([done("hi")], {}, {
        messages: [{ role: "user", content: [{ type: "text", text: "" }] }],
      }),
    ).rejects.toThrow(/user message had no text content to send/);
  });

  it("throws when session.create fails", async () => {
    const { client } = makeFakeClient({ createFails: true });
    const adapter = createAdapter(client, {});
    const gen = adapter.run({
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as never,
      runConfig: {} as never,
      abortSignal: new AbortController().signal,
      context: {} as never,
      config: {} as never,
      unstable_getMessage: () => ({}) as never,
    }) as AsyncGenerator<unknown>;
    await expect(
      (async () => {
        for await (const _ of gen) void _;
      })(),
    ).rejects.toThrow(/session create failed/);
  });

  it("throws when session.stream errors mid-flow", async () => {
    const scripted = async function* (): AsyncGenerator<StreamEvent, void, void> {
      yield token("Hel");
      throw new Error("boom from sdk");
    };
    await expect(driveAdapter(scripted)).rejects.toThrow(/agent stream failed: boom from sdk/);
  });

  it("surfaces an error StreamEvent as a thrown error", async () => {
    await expect(
      driveAdapter([token("Hel"), errorEvent("bridge exploded")]),
    ).rejects.toThrow(/bridge exploded/);
  });

  it("throws cleanly when session.stream fails to open", async () => {
    const { client } = makeFakeClient({ streamThrowsOnOpen: true });
    const adapter = createAdapter(client, {});
    const gen = adapter.run({
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as never,
      runConfig: {} as never,
      abortSignal: new AbortController().signal,
      context: {} as never,
      config: {} as never,
      unstable_getMessage: () => ({}) as never,
    }) as AsyncGenerator<unknown>;
    await expect(
      (async () => {
        for await (const _ of gen) void _;
      })(),
    ).rejects.toThrow(/failed to open agent stream: stream open failed/);
  });

  // ── Group 4: AbortSignal / timeout ───────────────────────────────────────

  it("passes abortSignal to session.stream", async () => {
    const ac = new AbortController();
    const { spies } = await driveAdapter([done("hi")], {}, { signal: ac.signal });
    expect(spies.lastStreamOptions?.signal).toBe(ac.signal);
  });

  it("passes turnTimeoutMs to session.stream as timeoutMs", async () => {
    const { spies } = await driveAdapter([done("hi")], { turnTimeoutMs: 5000 });
    expect(spies.lastStreamOptions?.timeoutMs).toBe(5000);
  });

  it("stops yielding cleanly when abortSignal is aborted mid-stream", async () => {
    const ac = new AbortController();
    // Model the real SDK: after the signal fires it stops producing events and
    // throws an AbortError out of the generator. The adapter's abort guard must
    // catch that and return cleanly (no re-wrapped error to the caller).
    const scripted = async function* (): AsyncGenerator<StreamEvent, void, void> {
      yield token("Hel");
      ac.abort();
      const abortErr = new Error("The operation was aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    };
    const { yields } = await driveAdapter(scripted, { sessionId: "s-warm" }, { signal: ac.signal });
    // The first token was yielded before the abort; nothing after.
    expect(yields).toHaveLength(1);
    expect(yields[0]!.find((p) => p.type === "text")!.text).toBe("Hel");
  });

  // ── Group 5: Edge cases ──────────────────────────────────────────────────

  it("does NOT double-yield when done text equals last token accumulated", async () => {
    const { yields } = await driveAdapter(
      [
        token("The"),
        token("The user"),
        token("The user wants"),
        done("The user wants"),
      ],
      { sessionId: "s-warm" },
    );
    // 3 token yields; done text matches, so no extra yield.
    expect(yields).toHaveLength(3);
    const finalText = yields.at(-1)!.filter((p) => p.type === "text");
    expect(finalText[0]!.text).toBe("The user wants");
    expect(finalText[0]!.text).not.toMatch(/(The){2,}/);
  });

  it("handles interleaved token / tool_call / reasoning in any order", async () => {
    const { yields } = await driveAdapter([
      token("partial"),
      reasoning("hmm"),
      toolCall("c1", "grep", "input-available"),
      token("partial done"),
      done("partial done"),
    ]);
    const last = yields.at(-1)!;
    const types = last.map((p) => p.type);
    // Ordering is always reasoning → tool → text regardless of arrival order.
    expect(types.indexOf("reasoning")).toBeLessThan(types.indexOf("agentctl-tool"));
    expect(types.indexOf("agentctl-tool")).toBeLessThan(types.indexOf("text"));
    expect(last.find((p) => p.type === "text")!.text).toBe("partial done");
  });

  it("yields at least once when only a done event arrives", async () => {
    const { yields } = await driveAdapter([done("")]);
    expect(yields.length).toBeGreaterThanOrEqual(1);
    expect(yields.at(-1)!).toEqual([{ type: "text", text: "" }]);
  });

  it("handles multiple tool_call events with the same callId (dedupes)", async () => {
    const { yields } = await driveAdapter([
      toolCall("c1", "read", "input-available"),
      toolCall("c1", "read", "running"),
      toolCall("c1", "read", "output-available", { output: "final" }),
      done(),
    ]);
    const tools = (yields.at(-1)! as YieldedPart[]).filter(
      (p) => p.type === "agentctl-tool",
    );
    expect(tools).toHaveLength(1);
    expect(tools[0]!.toolCallId).toBe("c1");
    expect(tools[0]!.status).toBe("output-available");
    expect(tools[0]!.result).toBe("final");
  });

  // ── Group 6: Spawn placeholder ───────────────────────────────────────────

  it("surfaces a spawning placeholder first on the spawning turn, then real content", async () => {
    // A created session triggers a Modal spawn; the placeholder is the first
    // yield so a cold start shows progress, and the real reply overwrites it.
    const { yields } = await driveAdapter([token("Hello"), done("Hello")]);
    expect(yields[0]!).toHaveLength(1);
    expect(yields[0]![0]!.type).toBe("text");
    expect(yields[0]![0]!.text).toMatch(/Starting the sandbox/);
    const finalText = yields.at(-1)!.filter((p) => p.type === "text");
    expect(finalText[0]!.text).toBe("Hello");
    expect(finalText[0]!.text).not.toMatch(/Starting the sandbox/);
  });

  it("does NOT surface the spawning placeholder for a reused (warm) session", async () => {
    const { yields } = await driveAdapter([token("Hi"), done("Hi")], {
      sessionId: "s-warm",
    });
    const sawPlaceholder = yields.some((parts) =>
      parts.some((p) => p.type === "text" && /Starting the sandbox/.test(p.text ?? "")),
    );
    expect(sawPlaceholder).toBe(false);
  });
});
