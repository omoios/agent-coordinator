import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ChatModelAdapter } from "@assistant-ui/react";
import type { MessageHistory } from "@agent-coordinator/sdk";

// happy-dom here does not expose localStorage, but the chat store uses zustand
// ESM imports are hoisted above top-level code, and the chat store (zustand
// `persist`) captures `localStorage` at import time. happy-dom here does not
// provide a working localStorage, so install a minimal in-memory one inside
// `vi.hoisted` — the only hook that runs before the static imports below.
vi.hoisted(() => {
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
  globalThis.localStorage = storage;
});
// The real-mode adapter `run` path (auto-send). Capturing it proves rehydration
// does NOT travel through the live run path, and that auto-send still fires for
// a freshly-started (pendingPrompt) session.
const runMock = vi.fn();
vi.mock("../runtime.js", () => ({
  createChatRuntime: (): ChatModelAdapter => ({
    run() {
      runMock();
      return (async function* () {
        yield { content: [{ type: "text", text: "ack" }] };
      })();
    },
  }),
}));

// Stub the SDK client so rehydration never opens a real socket. `history()`
// resolves the fixture below; the spy lets us assert call-once semantics.
const historyMock = vi.fn();
vi.mock("../sdk.js", () => ({
  getSdkClient: () => ({
    sessions: {
      get: (id: string) => ({ history: () => historyMock(id) }),
    },
  }),
}));

// Static imports (no module reset): real mode is forced at runtime via
// setChatMode, so no VITE_CHAT_MODE env stubbing / dynamic re-import is needed.
import {
  reconstructThreadMessages,
  useChatRuntime,
} from "../chat-runtime-store.js";
import { setChatMode } from "../config.js";
import { useChatStore } from "../../store/chat-store.js";

// One completed turn (token deltas + a tool call) followed by a turn whose agent
// never persisted any events (honest partial → user turn only).
function sampleHistory(): MessageHistory[] {
  return [
    {
      message: {
        id: "m1",
        author_id: "user",
        content: "hello",
        status: "completed",
        started_at: null,
        error_message: null,
        created_at: 1000,
      },
      events: [
        { id: "e1", type: "token", data: { type: "token", messageId: "m1", content: "Hi" }, created_at: 1001 },
        { id: "e2", type: "token", data: { type: "token", messageId: "m1", content: "Hi there" }, created_at: 1002 },
        {
          id: "e3",
          type: "tool_call",
          data: {
            type: "tool_call",
            messageId: "m1",
            callId: "c1",
            tool: "bash",
            args: { command: "ls" },
            status: "completed",
            output: "file.txt",
          },
          created_at: 1003,
        },
      ],
    },
    {
      message: {
        id: "m2",
        author_id: "user",
        content: "second",
        status: "completed",
        started_at: null,
        error_message: null,
        created_at: 2000,
      },
      events: [],
    },
  ];
}

beforeEach(() => {
  runMock.mockReset();
  historyMock.mockReset();
  globalThis.localStorage?.clear();
  useChatStore.setState({
    messages: [],
    activeThreadId: null,
    suggestions: [],
    isRunning: false,
  });
  // Reset config to a clean real-mode baseline between tests.
  setChatMode("real", { apiKey: "k", sessionId: undefined, pendingPrompt: undefined });
});

describe("reconstructThreadMessages", () => {
  it("maps messages + events into ordered user/assistant turns", () => {
    const out = reconstructThreadMessages(sampleHistory()) as unknown as Array<{
      role: string;
      content: Array<Record<string, unknown>>;
    }>;

    // user m1, assistant m1 (events present), user m2 (no events → no assistant).
    expect(out).toHaveLength(3);

    expect(out[0]).toMatchObject({
      role: "user",
      content: [{ type: "text", text: "hello" }],
    });

    expect(out[1].role).toBe("assistant");
    // Order: tool call first, then the accumulated text (last token wins).
    const tool = out[1].content.find((p) => p.type === "tool-call");
    const text = out[1].content.find((p) => p.type === "text");
    expect(tool).toMatchObject({
      type: "tool-call",
      toolName: "bash",
      args: { command: "ls" },
      result: "file.txt",
    });
    expect(text).toMatchObject({ type: "text", text: "Hi there" });
    expect(out[1].content.indexOf(tool!)).toBeLessThan(out[1].content.indexOf(text!));

    // m2 had no events → only the user turn, never a fabricated assistant bubble.
    expect(out[2]).toMatchObject({
      role: "user",
      content: [{ type: "text", text: "second" }],
    });
  });

  it("renders only the user turn for a message with no events", () => {
    const history: MessageHistory[] = [
      {
        message: {
          id: "only",
          author_id: "user",
          content: "no reply yet",
          status: "processing",
          started_at: null,
          error_message: null,
          created_at: 5,
        },
        events: [],
      },
    ];
    const out = reconstructThreadMessages(history) as unknown as Array<{ role: string }>;
    expect(out).toHaveLength(1);
    expect(out[0].role).toBe("user");
  });
});

describe("history rehydration (real mode, existing session)", () => {
  it("fetches history once and populates the thread when there is no pendingPrompt", async () => {
    historyMock.mockResolvedValue(sampleHistory());
    useChatStore.setState({ messages: [], activeThreadId: "sess-existing" });
    setChatMode("real", { apiKey: "k", sessionId: "sess-existing", pendingPrompt: undefined });

    const { rerender } = renderHook(() => useChatRuntime());

    await waitFor(() =>
      expect(useChatStore.getState().messages.length).toBe(3),
    );

    // Fetched exactly once, for this session, via the history surface — never
    // through the live adapter run path.
    expect(historyMock).toHaveBeenCalledTimes(1);
    expect(historyMock).toHaveBeenCalledWith("sess-existing");
    expect(runMock).not.toHaveBeenCalled();

    const msgs = useChatStore.getState().messages as unknown as Array<{ role: string }>;
    expect(msgs[0].role).toBe("user");
    expect(msgs[1].role).toBe("assistant");

    // Re-render must not refetch (per-session guard).
    rerender();
    await new Promise((r) => setTimeout(r, 20));
    expect(historyMock).toHaveBeenCalledTimes(1);
  });

  it("does NOT rehydrate when a pendingPrompt is present (fresh session auto-sends)", async () => {
    historyMock.mockResolvedValue(sampleHistory());
    useChatStore.setState({ messages: [], activeThreadId: "sess-new" });
    setChatMode("real", {
      apiKey: "k",
      sessionId: "sess-new",
      pendingPrompt: "Fix the failing tests",
    });

    renderHook(() => useChatRuntime());

    // Auto-send fires (run path), rehydration is suppressed.
    await waitFor(() => expect(runMock).toHaveBeenCalledTimes(1));
    expect(historyMock).not.toHaveBeenCalled();
  });

  it("does not clobber an already-populated in-memory thread", async () => {
    historyMock.mockResolvedValue(sampleHistory());
    const seeded = [
      { id: "live", role: "user", content: [{ type: "text", text: "in flight" }] },
    ] as never;
    useChatStore.setState({ messages: seeded, activeThreadId: "sess-live" });
    setChatMode("real", { apiKey: "k", sessionId: "sess-live", pendingPrompt: undefined });

    renderHook(() => useChatRuntime());
    await new Promise((r) => setTimeout(r, 20));

    expect(historyMock).not.toHaveBeenCalled();
    expect(useChatStore.getState().messages).toHaveLength(1);
  });
});
