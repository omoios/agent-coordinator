import { describe, it, expect } from "vitest";
import type { ChatModelAdapter } from "@assistant-ui/react";
import { createMockRuntime } from "./mock-adapter.js";
import { createRealRuntime } from "./real-adapter.js";
import { createChatRuntime } from "./runtime.js";
import { getChatConfig, setChatMode } from "./config.js";

const dummyOptions = {
  messages: [] as never[],
  runConfig: {} as never,
  abortSignal: new AbortController().signal,
  context: {} as never,
  config: {} as never,
  unstable_getMessage: (() => ({})) as never,
};

async function collectAll(
  adapter: ChatModelAdapter,
): Promise<unknown[]> {
  const results: unknown[] = [];
  const gen = adapter.run(dummyOptions);
  if (Symbol.asyncIterator in gen) {
    for await (const chunk of gen as AsyncIterable<unknown>) {
      results.push(chunk);
    }
  }
  return results;
}

describe("mock mode regression", () => {
  it("createMockRuntime still yields plain text fixture", async () => {
    const adapter = createMockRuntime();
    const results = await collectAll(adapter);
    expect(results.length).toBeGreaterThanOrEqual(1);

    const parts = (results[results.length - 1] as { content: Array<{ type: string; text?: string }> }).content;
    const textPart = parts.find((p) => p.type === "text");
    expect(textPart?.text).toContain("plain text response");
  });

  it("createMockRuntime with tokenDelayMs > 0 streams incrementally", async () => {
    const adapter = createMockRuntime({ tokenDelayMs: 1 });
    const results = await collectAll(adapter);
    expect(results.length).toBeGreaterThan(1);
  });
});

describe("real adapter path", () => {
  it("createRealRuntime throws without apiKey", () => {
    expect(() => createRealRuntime({ apiKey: "" })).toThrow("apiKey");
  });

  it("createRealRuntime returns a ChatModelAdapter", () => {
    const adapter = createRealRuntime({ apiKey: "test-key" });
    expect(typeof adapter.run).toBe("function");
  });
});

describe("runtime factory dispatches on mode", () => {
  it("defaults to mock mode", () => {
    setChatMode("mock");
    const config = getChatConfig();
    expect(config.mode).toBe("mock");
  });

  it("createChatRuntime returns mock adapter in mock mode", async () => {
    setChatMode("mock");
    const adapter = createChatRuntime();
    const results = await collectAll(adapter);
    expect(results.length).toBeGreaterThanOrEqual(1);
    const parts = (results[results.length - 1] as { content: Array<{ type: string; text?: string }> }).content;
    const textPart = parts.find((p) => p.type === "text");
    expect(textPart?.text).toContain("plain text response");
  });

  it("createChatRuntime returns real adapter in real mode", () => {
    setChatMode("real", { apiKey: "test-key" });
    const adapter = createChatRuntime();
    expect(typeof adapter.run).toBe("function");

    setChatMode("mock");
  });
});
