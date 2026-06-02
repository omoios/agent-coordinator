import { describe, it, expect } from "vitest";
import {
  createMockAdapter,
  reasoningTextFixture,
  toolCallTextFixture,
  type MockFixture,
} from "./mock-adapter.js";
import type { ChatModelAdapter, ChatModelRunResult } from "@assistant-ui/react";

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
): Promise<ChatModelRunResult[]> {
  const results: ChatModelRunResult[] = [];
  const gen = adapter.run(dummyOptions);
  if (Symbol.asyncIterator in gen) {
    for await (const chunk of gen as AsyncIterable<ChatModelRunResult>) {
      results.push(chunk);
    }
  }
  return results;
}

function textOf(result: ChatModelRunResult): string {
  const parts = (result.content ?? []) as Array<{
    type: string;
    text?: string;
  }>;
  const textPart = parts.find((p) => p.type === "text");
  return textPart?.text ?? "";
}

function findPart<T>(
  result: ChatModelRunResult,
  type: string,
): T | undefined {
  const parts = (result.content ?? []) as unknown as Array<
    Record<string, unknown>
  >;
  return parts.find((p) => p.type === type) as T | undefined;
}

describe("mock-adapter", () => {
  it("yields text parts incrementally when tokenDelayMs > 0", async () => {
    const adapter = createMockAdapter({
      tokenDelayMs: 1,
    });
    const results = await collectAll(adapter);

    expect(results.length).toBeGreaterThan(1);

    const firstText = textOf(results[0]);
    const lastText = textOf(results[results.length - 1]);

    expect(firstText.length).toBeLessThan(lastText.length);
    expect(lastText).toContain("plain text response");
  });

  it("yields a single result when tokenDelayMs is 0", async () => {
    const adapter = createMockAdapter({
      tokenDelayMs: 0,
    });
    const results = await collectAll(adapter);

    expect(results).toHaveLength(1);
    expect(textOf(results[0])).toContain("plain text response");
  });

  it("streams reasoning block then text", async () => {
    const adapter = createMockAdapter({
      fixture: reasoningTextFixture(),
      tokenDelayMs: 1,
    });
    const results = await collectAll(adapter);

    expect(results.length).toBeGreaterThan(2);

    const first = results[0];
    const reasoningPart = findPart<{ type: string; text: string }>(
      first,
      "reasoning",
    );
    expect(reasoningPart).toBeDefined();
    expect(reasoningPart!.text).toContain("think about this");

    const last = results[results.length - 1];
    expect(textOf(last)).toContain("mock adapter supports reasoning");
    expect(findPart(last, "reasoning")).toBeDefined();
  });

  it("completes cleanly after tool event", async () => {
    const adapter = createMockAdapter({
      fixture: toolCallTextFixture(),
      tokenDelayMs: 1,
    });
    const results = await collectAll(adapter);

    expect(results.length).toBeGreaterThan(2);

    const first = results[0];
    const toolPart = findPart<{
      type: string;
      toolCallId: string;
      toolName: string;
      status: string;
      result: string;
    }>(first, "agentctl-tool");
    expect(toolPart).toBeDefined();
    expect(toolPart!.toolName).toBe("read_file");
    expect(toolPart!.status).toBe("input-available");
    expect(toolPart!.result).toBe("");

    const last = results[results.length - 1];
    expect(textOf(last)).toContain("I read the file");

    const finalTool = findPart<{
      type: string;
      status: string;
      result: string;
    }>(last, "agentctl-tool");
    expect(finalTool).toBeDefined();
    expect(finalTool!.status).toBe("output-available");
    expect(finalTool!.result).toContain("hello");
  });

  it("accepts custom fixtures", async () => {
    const customFixture: MockFixture = {
      name: "custom",
      steps: [
        { parts: [{ type: "text", text: "custom response" }], delayMs: 0 },
      ],
    };
    const adapter = createMockAdapter({ fixture: customFixture });
    const results = await collectAll(adapter);

    expect(results).toHaveLength(1);
    expect(textOf(results[0])).toBe("custom response");
  });

  it("defaults to plain text fixture", async () => {
    const adapter = createMockAdapter();
    const results = await collectAll(adapter);

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(textOf(results[results.length - 1])).toContain(
      "plain text response",
    );
  });

  it("createMockRuntime returns same interface", async () => {
    const { createMockRuntime } = await import("./mock-adapter.js");
    const adapter = createMockRuntime();
    const results = await collectAll(adapter);

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(textOf(results[results.length - 1])).toContain(
      "plain text response",
    );
  });
});
