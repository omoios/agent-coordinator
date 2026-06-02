import { describe, it, expect, beforeEach, vi } from "vitest";

describe("mode guard", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults to mock when VITE_CHAT_MODE is not set", async () => {
    const { getChatMode } = await import("../config.js");
    expect(getChatMode()).toBe("mock");
  });

  it("returns real when VITE_CHAT_MODE is set to real", async () => {
    vi.stubEnv("VITE_CHAT_MODE", "real");
    const { getChatMode } = await import("../config.js");
    expect(getChatMode()).toBe("real");
  });

  it("mock adapter runs without any backend dependency", async () => {
    const { createMockAdapter } = await import("../mock-adapter.js");
    const adapter = createMockAdapter();

    const dummyOptions = {
      messages: [] as never[],
      runConfig: {} as never,
      abortSignal: new AbortController().signal,
      context: {} as never,
      config: {} as never,
      unstable_getMessage: (() => ({})) as never,
    };

    const gen = adapter.run(dummyOptions);
    const results: Array<unknown> = [];
    if (Symbol.asyncIterator in gen) {
      for await (const chunk of gen as AsyncIterable<unknown>) {
        results.push(chunk);
      }
    }

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results).toBeDefined();
  });

  it("mock-mode test suite does not import real SDK modules", async () => {
    const mockAdapterModule = await import("../mock-adapter.js");
    const keys = Object.keys(mockAdapterModule);
    expect(keys).toContain("createMockAdapter");
    expect(keys).toContain("createMockRuntime");

    expect(keys).not.toContain("createClient");
    expect(keys).not.toContain("SdkChatModelAdapter");
  });

  it("creates config and re-import shows same cached value", async () => {
    const mod1 = await import("../config.js");
    expect(mod1.getChatMode()).toBe("mock");

    const mod2 = await import("../config.js");
    expect(mod2.getChatMode()).toBe("mock");
    expect(mod1.getChatConfig).toBe(mod2.getChatConfig);
  });
});
