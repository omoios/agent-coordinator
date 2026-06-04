import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventsClient, type PlatformEvent } from "../src/events.js";

/**
 * A fake WebSocket that records constructions, exposes manual lifecycle
 * triggers (open/message/close/error), and tracks sent frames. Installed on
 * globalThis so EventsClient picks it up via the `globalThis.WebSocket` lookup.
 */
class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];

  url: string;
  readyState = 0; // CONNECTING
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: unknown[] = [];
  closedWith: { code?: number; reason?: string } | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: unknown): void {
    if (this.readyState !== FakeWebSocket.OPEN) {
      throw new Error("not open");
    }
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
    this.readyState = 3; // CLOSED
  }

  // ── test triggers ──────────────────────────────────────────────────
  triggerOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  triggerMessage(data: unknown): void {
    this.onmessage?.({ data });
  }

  triggerClose(code: number): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }

  triggerError(): void {
    this.onerror?.();
  }

  static reset(): void {
    FakeWebSocket.instances = [];
  }

  static last(): FakeWebSocket {
    const ws = FakeWebSocket.instances.at(-1);
    if (!ws) throw new Error("no FakeWebSocket constructed");
    return ws;
  }
}

const URL_BASE = "https://cp.test";
const API_KEY = "k-test";

describe("EventsClient", () => {
  let originalWs: unknown;

  beforeEach(() => {
    vi.useFakeTimers();
    originalWs = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { WebSocket?: unknown }).WebSocket =
      FakeWebSocket as unknown as typeof WebSocket;
    FakeWebSocket.reset();
  });

  afterEach(() => {
    (globalThis as { WebSocket?: unknown }).WebSocket = originalWs;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("connects to the events WS with the api key in the query string", () => {
    const client = new EventsClient();
    client.connect(URL_BASE, API_KEY);
    const ws = FakeWebSocket.last();
    expect(ws.url).toBe(
      `wss://cp.test/api/events/ws?key=${encodeURIComponent(API_KEY)}`,
    );
    ws.triggerOpen();
    expect(client.isConnected).toBe(true);
  });

  it("dispatches parsed JSON events to type-specific and wildcard listeners", () => {
    const client = new EventsClient();
    const typed = vi.fn();
    const wild = vi.fn();
    client.on("session.created", typed);
    client.on("*", wild);
    client.connect(URL_BASE, API_KEY);

    const event: PlatformEvent = {
      type: "session.created",
      orgId: "org-1",
      data: { id: "s1" },
      timestamp: "2026-06-04T00:00:00.000Z",
    };
    FakeWebSocket.last().triggerMessage(JSON.stringify(event));

    expect(typed).toHaveBeenCalledOnce();
    expect(typed).toHaveBeenCalledWith(event);
    expect(wild).toHaveBeenCalledWith(event);
  });

  describe("reconnect backoff", () => {
    it("uses exponential backoff (1s, 2s, 4s, 8s)", () => {
      const randSpy = vi.spyOn(Math, "random").mockReturnValue(0.5); // jitter = 0
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, { jitterFraction: 0 });

      const expectedDelays = [1000, 2000, 4000, 8000];
      for (const expected of expectedDelays) {
        FakeWebSocket.last().triggerClose(1006); // abnormal → schedule reconnect
        const scheduledDelay = setTimeoutSpy.mock.calls.at(-1)?.[1] as number;
        expect(scheduledDelay).toBe(expected);
        // Fire the reconnect so the next close advances the backoff window.
        vi.advanceTimersByTime(expected);
      }
      randSpy.mockRestore();
    });

    it("caps the backoff delay at maxDelayMs", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, {
        jitterFraction: 0,
        maxDelayMs: 30_000,
        maxRetries: 100,
      });

      // Drive enough failures that the raw exponential would exceed the cap.
      for (let i = 0; i < 8; i++) {
        FakeWebSocket.last().triggerClose(1006);
        vi.advanceTimersByTime(30_000);
      }
      const before = FakeWebSocket.instances.length;
      FakeWebSocket.last().triggerClose(1006);
      // Just under the cap → no reconnect yet.
      vi.advanceTimersByTime(30_000 - 1);
      expect(FakeWebSocket.instances.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(FakeWebSocket.instances.length).toBe(before + 1);
    });

    it("applies jitter within ±jitterFraction of the base delay", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, { jitterFraction: 0.1 });

      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
      vi.spyOn(Math, "random").mockReturnValue(1); // push jitter to +max
      FakeWebSocket.last().triggerClose(1006);

      const lastDelay = setTimeoutSpy.mock.calls.at(-1)?.[1] as number;
      // base 1000ms, +10% jitter → ≤ 1100, and floored at 100.
      expect(lastDelay).toBeLessThanOrEqual(1100);
      expect(lastDelay).toBeGreaterThanOrEqual(900);
    });

    it("stops retrying after maxRetries consecutive failures", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, { maxRetries: 3, jitterFraction: 0 });

      // 3 retries allowed, then it gives up.
      for (let i = 0; i < 3; i++) {
        FakeWebSocket.last().triggerClose(1006);
        vi.advanceTimersByTime(60_000);
      }
      const after3 = FakeWebSocket.instances.length;
      // A 4th close should NOT schedule another reconnect.
      FakeWebSocket.last().triggerClose(1006);
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances.length).toBe(after3);
      expect(client.retries).toBe(3);
    });

    it("resets the retry counter after a successful open", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, { jitterFraction: 0 });

      FakeWebSocket.last().triggerClose(1006); // retryCount → 1
      vi.advanceTimersByTime(1000);
      expect(client.retries).toBe(1);

      FakeWebSocket.last().triggerOpen(); // success → reset
      expect(client.retries).toBe(0);
    });
  });

  describe("close-code awareness", () => {
    it("does NOT reconnect on normal closure (1000)", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY);
      const before = FakeWebSocket.instances.length;
      FakeWebSocket.last().triggerClose(1000);
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances.length).toBe(before);
    });

    it("does NOT reconnect on policy violation (1008)", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY);
      const before = FakeWebSocket.instances.length;
      FakeWebSocket.last().triggerClose(1008);
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances.length).toBe(before);
    });

    it("reconnects on abnormal closure (1006)", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY);
      const before = FakeWebSocket.instances.length;
      FakeWebSocket.last().triggerClose(1006);
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances.length).toBe(before + 1);
    });
  });

  describe("onerror handling", () => {
    it("triggers a reconnect from onerror when no close follows", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY);
      const ws = FakeWebSocket.last();
      ws.triggerOpen();
      const before = FakeWebSocket.instances.length;

      // Fire an error without a subsequent close — onerror must drive reconnect.
      ws.triggerError();
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances.length).toBe(before + 1);
    });
  });

  describe("heartbeat", () => {
    it("sends a ping on the heartbeat interval and a pong keeps it alive", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY);
      const ws = FakeWebSocket.last();
      ws.triggerOpen();

      vi.advanceTimersByTime(15_000);
      expect(ws.sent).toContain("ping");

      // A pong reply resets the watchdog — message is not dispatched.
      const handler = vi.fn();
      client.on("*", handler);
      ws.triggerMessage("pong");
      expect(handler).not.toHaveBeenCalled();
    });

    it("force-reconnects when no pong arrives within the timeout", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, { jitterFraction: 0 });
      const ws = FakeWebSocket.last();
      ws.triggerOpen();
      const before = FakeWebSocket.instances.length;

      // Advance past the pong timeout without ever replying pong. Heartbeat
      // ticks fire at 15s/30s/45s; the watchdog trips once elapsed-since-pong
      // strictly exceeds PONG_TIMEOUT_MS (30s) — i.e. at the 45s tick.
      vi.advanceTimersByTime(15_000); // ping (elapsed 15s)
      vi.advanceTimersByTime(15_000); // ping (elapsed 30s, not yet > 30s)
      expect(ws.closedWith).toBeNull();
      vi.advanceTimersByTime(15_000); // elapsed 45s > 30s → force close + schedule
      expect(ws.closedWith?.code).toBe(3000);

      // The scheduled reconnect then fires.
      vi.advanceTimersByTime(1000);
      expect(FakeWebSocket.instances.length).toBe(before + 1);
    });
  });

  describe("Blob messages", () => {
    it("reads Blob payloads as text and dispatches them", async () => {
      const client = new EventsClient();
      const handler = vi.fn();
      client.on("secret.updated", handler);
      client.connect(URL_BASE, API_KEY);

      const event: PlatformEvent = {
        type: "secret.updated",
        orgId: "org-1",
        data: { key: "API_KEY" },
        timestamp: "2026-06-04T00:00:00.000Z",
      };
      const blob = new Blob([JSON.stringify(event)], {
        type: "application/json",
      });
      FakeWebSocket.last().triggerMessage(blob);

      // handleMessage is async (awaits blob.text()); flush microtasks.
      await vi.waitFor(() => expect(handler).toHaveBeenCalledWith(event));
    });
  });

  describe("disconnect", () => {
    it("closes with 1000, stops the heartbeat, and does not reconnect", () => {
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY);
      const ws = FakeWebSocket.last();
      ws.triggerOpen();

      client.disconnect();
      expect(ws.closedWith?.code).toBe(1000);
      expect(client.isConnected).toBe(false);
      expect(client.retries).toBe(0);

      // No heartbeat ping fires after disconnect.
      const before = FakeWebSocket.instances.length;
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances.length).toBe(before);
    });
  });

  describe("custom reconnect config", () => {
    it("honors a custom initial delay", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const client = new EventsClient();
      client.connect(URL_BASE, API_KEY, {
        initialDelayMs: 500,
        jitterFraction: 0,
      });
      const before = FakeWebSocket.instances.length;
      FakeWebSocket.last().triggerClose(1006);
      vi.advanceTimersByTime(499);
      expect(FakeWebSocket.instances.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(FakeWebSocket.instances.length).toBe(before + 1);
    });
  });
});
