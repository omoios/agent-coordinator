import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createWebSocketTransport } from "../src/ws-transport.js";

/**
 * Minimal WebSocket double. The transport talks to `addEventListener`,
 * `send`, and `close`; the tests drive the readable side by calling
 * `emit(...)` to fire the registered handlers.
 */
class MockWebSocket {
  url: string;
  protocols: string | string[] | undefined;
  private listeners = new Map<string, Set<(event: unknown) => void>>();
  sent: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    lastCreated = this;
  }

  addEventListener(type: string, handler: (event: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(handler);
  }

  removeEventListener(type: string, handler: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(handler);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
  }

  /** Test-only: dispatch an event to every registered handler of `type`. */
  emit(type: "message" | "close" | "error", event: unknown): void {
    this.listeners.get(type)?.forEach((h) => h(event));
  }
}

let lastCreated: MockWebSocket | null = null;

/** Narrowing accessor — fails loudly if no socket was constructed. */
function socket(): MockWebSocket {
  if (!lastCreated) throw new Error("no MockWebSocket was created");
  return lastCreated;
}

beforeEach(() => {
  lastCreated = null;
  vi.stubGlobal("WebSocket", MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  lastCreated = null;
});

describe("createWebSocketTransport — URL normalization", () => {
  it("upgrades http:// to ws://", () => {
    createWebSocketTransport({ url: "http://agent.test/acp" });
    expect(socket().url).toBe("ws://agent.test/acp");
  });

  it("upgrades https:// to wss://", () => {
    createWebSocketTransport({ url: "https://agent.test/acp" });
    expect(socket().url).toBe("wss://agent.test/acp");
  });

  it("leaves an explicit ws:// URL untouched", () => {
    createWebSocketTransport({ url: "ws://agent.test/acp" });
    expect(socket().url).toBe("ws://agent.test/acp");
  });

  it("leaves an explicit wss:// URL untouched", () => {
    createWebSocketTransport({ url: "wss://agent.test/acp" });
    expect(socket().url).toBe("wss://agent.test/acp");
  });

  it("forwards the protocols argument (string)", () => {
    createWebSocketTransport({ url: "ws://x", protocols: "acp" });
    expect(socket().protocols).toBe("acp");
  });

  it("forwards the protocols argument (array)", () => {
    createWebSocketTransport({ url: "ws://x", protocols: ["acp", "v1"] });
    expect(socket().protocols).toEqual(["acp", "v1"]);
  });
});

describe("createWebSocketTransport — readable side", () => {
  it("parses a string message into an object", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const reader = t.stream.readable.getReader();
    const msg = { jsonrpc: "2.0", id: 1, method: "ping" };
    socket().emit("message", { data: JSON.stringify(msg) });
    const { value, done } = await reader.read();
    expect(done).toBe(false);
    expect(value).toEqual(msg);
  });

  it("parses an ArrayBuffer message via TextDecoder", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const reader = t.stream.readable.getReader();
    const msg = { jsonrpc: "2.0", id: 2, method: "pong" };
    socket().emit("message", {
      data: new TextEncoder().encode(JSON.stringify(msg)).buffer,
    });
    const { value } = await reader.read();
    expect(value).toEqual(msg);
  });

  it("errors the stream on invalid JSON", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const reader = t.stream.readable.getReader();
    socket().emit("message", { data: "{not json" });
    await expect(reader.read()).rejects.toThrow();
  });

  it("completes the stream on a close event", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const reader = t.stream.readable.getReader();
    socket().emit("close", {});
    const { done } = await reader.read();
    expect(done).toBe(true);
  });

  it("errors the stream on an error event", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const reader = t.stream.readable.getReader();
    socket().emit("error", new Error("boom"));
    await expect(reader.read()).rejects.toThrow(/WebSocket error/);
  });
});

describe("createWebSocketTransport — writable side", () => {
  it("serializes writes to socket.send", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const writer = t.stream.writable.getWriter();
    const msg = { jsonrpc: "2.0", method: "x" };
    await writer.write(msg);
    expect(socket().sent).toEqual([JSON.stringify(msg)]);
  });

  it("closes the socket with a client-closed reason on writer.close()", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const writer = t.stream.writable.getWriter();
    await writer.close();
    expect(socket().closeCalls).toContainEqual({
      code: 1000,
      reason: "client closed stream",
    });
  });

  it("closes the socket on writer.abort()", async () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    const writer = t.stream.writable.getWriter();
    await writer.abort("boom");
    expect(socket().closeCalls).toContainEqual({
      code: 1000,
      reason: "stream aborted",
    });
  });
});

describe("createWebSocketTransport — close()", () => {
  it("forwards code and reason to socket.close", () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    t.close(4001, "bye");
    expect(socket().closeCalls).toContainEqual({ code: 4001, reason: "bye" });
  });

  it("applies defaults when called with no arguments", () => {
    const t = createWebSocketTransport({ url: "ws://x" });
    t.close();
    expect(socket().closeCalls).toContainEqual({
      code: 1000,
      reason: "client closed",
    });
  });
});
