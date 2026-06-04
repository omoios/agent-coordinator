import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ChatModelAdapter } from "@assistant-ui/react";

// happy-dom in this project does not expose localStorage, but the chat store
// uses zustand `persist` (which calls into it). Install a minimal in-memory
// implementation before the store module loads.
if (!globalThis.localStorage) {
  const mem = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return mem.size;
    },
    clear: () => mem.clear(),
    getItem: (k) => mem.get(k) ?? null,
    key: (i) => [...mem.keys()][i] ?? null,
    removeItem: (k) => void mem.delete(k),
    setItem: (k, v) => void mem.set(k, String(v)),
  };
  vi.stubGlobal("localStorage", storage);
}

// Capture what the SDK-backed adapter's `run` receives. This is the real-mode
// run path (`streamReal` → adapter.run → session.stream); proving `run` is
// invoked with the typed task proves the Start-page prompt actually reaches the
// agent, not just the composer text box.
const runMock = vi.fn();

vi.mock("../runtime.js", () => ({
  createChatRuntime: (): ChatModelAdapter => ({
    run({ messages }) {
      runMock(messages);
      return (async function* () {
        yield { content: [{ type: "text", text: "ack" }] };
      })();
    },
  }),
}));

// Stub the SDK so the history-rehydration effect (fires for an existing session
// with no pendingPrompt) never opens a real socket. Empty history means it
// populates nothing, leaving these auto-send assertions unaffected.
vi.mock("../sdk.js", () => ({
  getSdkClient: () => ({
    sessions: { get: () => ({ history: () => Promise.resolve([]) }) },
  }),
}));
async function freshModules() {
  vi.resetModules();
  const config = await import("../config.js");
  const store = await import("../../store/chat-store.js");
  const runtime = await import("../chat-runtime-store.js");
  return { config, store, runtime };
}

describe("Start-page prompt auto-send (real mode)", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    runMock.mockClear();
    globalThis.localStorage?.clear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("auto-sends the pending prompt through the adapter run path exactly once", async () => {
    vi.stubEnv("VITE_CHAT_MODE", "real");
    const { config, store, runtime } = await freshModules();
    store.useChatStore.setState({ messages: [], activeThreadId: "sess-1" });
    config.setChatMode("real", {
      apiKey: "k",
      sessionId: "sess-1",
      pendingPrompt: "Fix the failing tests",
    });

    const { rerender } = renderHook(() => runtime.useChatRuntime());

    await waitFor(() => expect(runMock).toHaveBeenCalledTimes(1));

    // The typed task reached adapter.run as the user turn.
    const messages = runMock.mock.calls[0][0] as Array<{
      role: string;
      content: Array<{ type: string; text: string }>;
    }>;
    expect(messages[messages.length - 1]).toMatchObject({
      role: "user",
      content: [{ type: "text", text: "Fix the failing tests" }],
    });

    // ...and the user message landed in the rendered thread.
    const userMsg = store.useChatStore
      .getState()
      .messages.find((m) => m.role === "user") as
      | { content: Array<{ type: string; text: string }> }
      | undefined;
    expect(userMsg?.content[0]?.text).toBe("Fix the failing tests");

    // pendingPrompt is cleared so a re-render cannot replay it.
    expect(config.getChatConfig().real.pendingPrompt).toBeUndefined();
    rerender();
    await new Promise((r) => setTimeout(r, 20));
    expect(runMock).toHaveBeenCalledTimes(1);
  });

  it("does not auto-send when there is no pending prompt", async () => {
    vi.stubEnv("VITE_CHAT_MODE", "real");
    const { config, store, runtime } = await freshModules();
    store.useChatStore.setState({ messages: [], activeThreadId: "sess-2" });
    config.setChatMode("real", { apiKey: "k", sessionId: "sess-2" });

    renderHook(() => runtime.useChatRuntime());
    await new Promise((r) => setTimeout(r, 20));
    expect(runMock).not.toHaveBeenCalled();
  });

  it("never auto-sends outside real mode (mock/demo untouched)", async () => {
    // No VITE_CHAT_MODE → mock. Even a stray pendingPrompt must not fire.
    const { config, store, runtime } = await freshModules();
    store.useChatStore.setState({ messages: [] });
    config.setChatMode("mock", { pendingPrompt: "should never send" });

    renderHook(() => runtime.useChatRuntime());
    await new Promise((r) => setTimeout(r, 20));
    expect(runMock).not.toHaveBeenCalled();
  });
});

describe("ensureSession resets thread on session switch (Bug 2)", () => {
  beforeEach(() => {
    globalThis.localStorage?.clear();
  });

  it("wipes messages when the active session changes, preserves on same id", async () => {
    const { store } = await freshModules();
    const seed = [
      { id: "m1", role: "user", content: [{ type: "text", text: "old" }] },
    ] as never;
    store.useChatStore.setState({ messages: seed, activeThreadId: "sess-A" });

    // Same session id is a no-op (in-flight conversation preserved).
    store.useChatStore.getState().ensureSession("sess-A");
    expect(store.useChatStore.getState().messages).toHaveLength(1);

    // New session id wipes the thread (no cross-session bleed).
    store.useChatStore.getState().ensureSession("sess-B");
    expect(store.useChatStore.getState().messages).toHaveLength(0);
    expect(store.useChatStore.getState().activeThreadId).toBe("sess-B");
  });
});
