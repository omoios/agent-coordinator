/**
 * FakeControlPlane — a REAL Node WebSocket server that speaks the DO side of the
 * bridge protocol, so `WsBridgeTransport` + `LocalSandboxBridge` can be proven
 * over an actual socket. The TS inverse of
 * packages/sandbox-runtime/tests/harness/fake_control_plane.py.
 *
 * It enforces the SAME handshake the DO does (session-do.ts:443-463): a sandbox
 * connects to `/api/sessions/{sessionId}/ws?type=sandbox` with
 * `Authorization: Bearer <token>` + `X-Sandbox-ID`; the server rejects the
 * upgrade with 401 if `sha256(token)` doesn't match the provisioned hash, 404 if
 * the sandbox is unknown — exactly the fatal-handshake statuses the bridge bails
 * on. On receiving a critical event (carries an `ackId`) it sends back
 * `{ type: "ack", ackId }` (session-do.ts:658) when auto-ack is on.
 *
 * Node-runtime only (uses `ws` + `node:http`). Lives in src/lib so the e2e spec
 * and the Node test lane can both import it; never bundled into the worker.
 */
import { createServer, type Server } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";

export interface InboundEvent {
  type: string;
  sandboxId?: string;
  seq?: number;
  ackId?: string;
  [k: string]: unknown;
}

export interface ProvisionedSandbox {
  sandboxId: string;
  sessionId: string;
  sandboxAuthToken: string;
  controlPlaneUrl: string; // base ws://… — the transport appends the session path
}

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

interface SandboxState {
  tokenHash: string;
  sessionId: string;
  socket?: WebSocket;
  events: InboundEvent[];
  readyResolvers: Array<() => void>;
  reconnectResolvers: Array<() => void>;
  connectCount: number;
}

// ── Return types for prompt/dropMidStream ──────────────────────────────────

/** Normalized event with text + seq at top level (flattened from bridge payload). */
export interface PromptEvent extends InboundEvent {
  text?: string;   // extracted from payload.text for token events
  seq?: number;    // run-monotonic sequence number
}

export interface PromptResult {
  events: PromptEvent[];
  messageId: string;
}

export interface DropMidStreamResult extends PromptResult {
  reconnected: boolean;
  droppedAfter: number;
}

export class FakeControlPlane {
  readonly #http: Server;
  readonly #wss: WebSocketServer;
  readonly #sandboxes = new Map<string, SandboxState>();
  #autoAck = true;
  #port = 0;
  #lastProvisioned = "";

  private constructor() {
    this.#http = createServer();
    this.#wss = new WebSocketServer({ noServer: true });
    this.#http.on("upgrade", (req, socket, head) => {
      // Parse `/api/sessions/{sessionId}/ws?type=sandbox`.
      const url = new URL(req.url ?? "", "http://localhost");
      const m = url.pathname.match(/^\/api\/sessions\/([^/]+)\/ws$/);
      const sandboxId = String(req.headers["x-sandbox-id"] ?? "");
      const auth = String(req.headers["authorization"] ?? "");
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      const state = this.#sandboxes.get(sandboxId);

      const reject = (status: number, reason: string) => {
        socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
      };
      if (!m || url.searchParams.get("type") !== "sandbox") return reject(404, "Not Found");
      if (!state) return reject(404, "Unknown Sandbox");
      if (state.sessionId !== m[1] || sha256(token) !== state.tokenHash) return reject(401, "Unauthorized");

      this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onConnect(sandboxId, state, ws));
    });
  }

  static async start(opts: { port?: number } = {}): Promise<FakeControlPlane> {
    const cp = new FakeControlPlane();
    await new Promise<void>((resolve) => cp.#http.listen(opts.port ?? 0, "127.0.0.1", resolve));
    const addr = cp.#http.address();
    cp.#port = typeof addr === "object" && addr ? addr.port : 0;
    return cp;
  }

  get url(): string {
    return `ws://127.0.0.1:${this.#port}`;
  }

  /** Mirror the DO storing (sandboxId → auth_token_hash) in sandbox_state pre-spawn. */
  provisionSandbox(): ProvisionedSandbox {
    const sandboxId = `sb-${randomUUID()}`;
    const sessionId = randomUUID();
    const sandboxAuthToken = randomUUID() + randomUUID();
    this.#lastProvisioned = sandboxId;
    this.#sandboxes.set(sandboxId, {
      tokenHash: sha256(sandboxAuthToken),
      sessionId,
      events: [],
      readyResolvers: [],
      reconnectResolvers: [],
      connectCount: 0,
    });
    return { sandboxId, sessionId, sandboxAuthToken, controlPlaneUrl: this.url };
  }

  // ── prompt — send + drain to terminal ──────────────────────────────────────

  /**
   * Send a prompt through the bridge, collect every event until execution_complete.
   *
   * The LocalSandboxBridge already handles the `prompt` command (routes it to
   * the CodingAgent and forwards every AgentEvent back via #forward). This method
   * composes the existing send + waitForEvent + eventsFor into a single call.
   *
   * `sandboxId` defaults to the last provisioned sandbox (one-sandbox convenience).
   */
  async prompt(
    text: string,
    opts: { sandboxId?: string; timeoutMs?: number } = {},
  ): Promise<PromptResult> {
    const sandboxId = opts.sandboxId ?? this.#lastProvisioned;
    const messageId = randomUUID();
    const timeoutMs = opts.timeoutMs ?? 60_000;

    const state = this.#sandboxes.get(sandboxId);
    if (!state) throw new Error(`unknown sandbox ${sandboxId}`);
    const startLen = state.events.length;

    this.send(sandboxId, { type: "prompt", content: text, messageId });

    await this.waitForEvent(
      sandboxId,
      (e) => e.type === "execution_complete" && e.messageId === messageId,
      timeoutMs,
    );

    const raw = state.events.slice(startLen).filter((e) => e.messageId === messageId);
    return { events: raw.map(normalizeEvent), messageId };
  }

  /**
   * Send a prompt, drop the bridge WS partway through, await reconnect, then
   * drain the remaining events through terminal. The caller asserts
   * reconnect-resume invariants (zero-loss, zero-duplicate seq).
   */
  async promptThenDropMidStream(
    text: string,
    opts: {
      dropAfterEvents: number;
      reconnectWithinMs: number;
      sandboxId?: string;
      timeoutMs?: number;
    },
  ): Promise<DropMidStreamResult> {
    const sandboxId = opts.sandboxId ?? this.#lastProvisioned;
    const messageId = randomUUID();
    const timeoutMs = opts.timeoutMs ?? 90_000;
    const pollMs = 50;

    const state = this.#sandboxes.get(sandboxId);
    if (!state) throw new Error(`unknown sandbox ${sandboxId}`);
    const startLen = state.events.length;

    this.send(sandboxId, { type: "prompt", content: text, messageId });

    // Wait for dropAfterEvents new events matching our messageId.
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const newEvents = state.events
        .slice(startLen)
        .filter((e) => e.messageId === messageId);
      if (newEvents.length >= opts.dropAfterEvents) break;
      if (Date.now() > deadline)
        throw new Error(
          `timeout waiting for ${opts.dropAfterEvents} events on ${sandboxId} (got ${newEvents.length})`,
        );
      await new Promise((r) => setTimeout(r, pollMs));
    }

    this.dropConnection(sandboxId);

    let reconnected = false;
    try {
      await this.waitForReconnect(sandboxId, opts.reconnectWithinMs);
      reconnected = true;
    } catch {
      /* caught by assertion on reconnected field */
    }

    if (reconnected) {
      await this.waitForEvent(
        sandboxId,
        (e) => e.type === "execution_complete" && e.messageId === messageId,
        timeoutMs,
      );
    }

    const raw = state.events.slice(startLen).filter((e) => e.messageId === messageId);
    return {
      events: raw.map(normalizeEvent),
      reconnected,
      droppedAfter: opts.dropAfterEvents,
      messageId,
    };
  }


  setAutoAck(on: boolean): void {
    this.#autoAck = on;
  }

  eventsFor(sandboxId: string): InboundEvent[] {
    return this.#sandboxes.get(sandboxId)?.events ?? [];
  }

  countOf(sandboxId: string, type: string): number {
    return this.eventsFor(sandboxId).filter((e) => e.type === type).length;
  }

  connectCount(sandboxId: string): number {
    return this.#sandboxes.get(sandboxId)?.connectCount ?? 0;
  }

  send(sandboxId: string, command: Record<string, unknown>): void {
    this.#sandboxes.get(sandboxId)?.socket?.send(JSON.stringify(command));
  }

  ack(sandboxId: string, ackId: string): void {
    this.send(sandboxId, { type: "ack", ackId });
  }

  /** Force-kill the current socket — simulates an abnormal disconnect (the client
   *  observes close code 1006; 1006 cannot be sent explicitly, hence terminate). */
  dropConnection(sandboxId: string): void {
    this.#sandboxes.get(sandboxId)?.socket?.terminate();
  }

  waitForReady(sandboxId: string, timeoutMs = 5_000): Promise<void> {
    return this.#waitFor(sandboxId, "ready", timeoutMs);
  }

  waitForReconnect(sandboxId: string, timeoutMs = 5_000): Promise<void> {
    return this.#waitFor(sandboxId, "reconnect", timeoutMs);
  }

  /** Resolves once an event matching `pred` has been received for the sandbox. */
  waitForEvent(sandboxId: string, pred: (e: InboundEvent) => boolean, timeoutMs = 5_000): Promise<InboundEvent> {
    return new Promise((resolve, reject) => {
      const existing = this.eventsFor(sandboxId).find(pred);
      if (existing) return resolve(existing);
      const timer = setTimeout(() => {
        this.#wss.off("__event", onEvent);
        reject(new Error(`timeout waiting for event on ${sandboxId}`));
      }, timeoutMs);
      const onEvent = (sid: string, ev: InboundEvent) => {
        if (sid === sandboxId && pred(ev)) {
          clearTimeout(timer);
          this.#wss.off("__event", onEvent);
          resolve(ev);
        }
      };
      this.#wss.on("__event", onEvent);
    });
  }

  async close(): Promise<void> {
    for (const s of this.#sandboxes.values()) s.socket?.terminate();
    await new Promise<void>((resolve) => this.#wss.close(() => resolve()));
    await new Promise<void>((resolve) => this.#http.close(() => resolve()));
  }

  // ── internals ───────────────────────────────────────────────────────────────

  #onConnect(sandboxId: string, state: SandboxState, ws: WebSocket): void {
    state.socket = ws;
    state.connectCount += 1;
    if (state.connectCount > 1) {
      const rs = state.reconnectResolvers.splice(0);
      for (const r of rs) r();
    }
    ws.on("message", (data) => {
      let ev: InboundEvent;
      try {
        ev = JSON.parse(String(data)) as InboundEvent;
      } catch {
        return;
      }
      state.events.push(ev);
      this.#wss.emit("__event", sandboxId, ev);
      if (ev.type === "ready") {
        const rs = state.readyResolvers.splice(0);
        for (const r of rs) r();
      }
      if (this.#autoAck && typeof ev.ackId === "string") this.ack(sandboxId, ev.ackId);
    });
  }

  #waitFor(sandboxId: string, kind: "ready" | "reconnect", timeoutMs: number): Promise<void> {
    const state = this.#sandboxes.get(sandboxId);
    if (!state) return Promise.reject(new Error(`unknown sandbox ${sandboxId}`));
    if (kind === "ready" && state.events.some((e) => e.type === "ready")) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${kind} on ${sandboxId}`)), timeoutMs);
      const wrapped = () => {
        clearTimeout(timer);
        resolve();
      };
      (kind === "ready" ? state.readyResolvers : state.reconnectResolvers).push(wrapped);
    });
  }
}

/** Flatten bridge payload.text → top-level text for test assertion ergonomics. */
function normalizeEvent(e: InboundEvent): PromptEvent {
  const text = typeof (e as { payload?: { text?: unknown } }).payload?.text === "string"
    ? (e as { payload?: { text?: string } }).payload!.text
    : undefined;
  return { ...e, text, seq: e.seq };
}

export const startFakeControlPlane = (opts?: { port?: number }): Promise<FakeControlPlane> =>
  FakeControlPlane.start(opts);
