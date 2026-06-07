/**
 * AcpControlPlane — a REAL node WS server that speaks the CONTROL-PLANE side of
 * ACP. The local twin of the SessionDO's ACP mode: where FakeControlPlane speaks
 * the legacy bridge protocol, this speaks pure ACP.
 *
 * It reuses the DO's exact machinery — wraps each sandbox's dial-back socket in a
 * `CfWsFrameTransport` (server-side: `feed`/`notifyClose`/`rebind`) and drives it
 * with `createAcpDoSandboxRuntime` (initialize → newSession → prompt). The node
 * `ws` socket satisfies the `CfSocket` interface (`send`/`close`), so no
 * CF-specific code is needed.
 *
 * This is the local proof that the control-plane ↔ sandbox seam is pure ACP end
 * to end. In prod the SessionDO plays this role; locally it's a node process —
 * which is the point: the control plane IS local in dev, remote (CF) in prod, but
 * the protocol and connection direction (sandbox dials home) are identical.
 *
 * Node-runtime only (`ws` + `node:http`); never bundled into the worker.
 */
import { createServer, type Server } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { CfWsFrameTransport, type CfSocket } from "./cf-ws-frame-transport";
import {
  createAcpDoSandboxRuntime,
  type AcpDoRuntime,
} from "../../controller/create-acp-do-runtime";

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export interface AcpProvisionedSandbox {
  sandboxId: string;
  sessionId: string;
  sandboxAuthToken: string;
  controlPlaneUrl: string;
}

/** Inspect every raw WS frame both directions (durable envelopes). For debugging/tracing. */
export type FrameTap = (direction: "out→sandbox" | "in←sandbox", raw: string) => void;

interface AcpSandboxState {
  tokenHash: string;
  sessionId: string;
  ws?: WebSocket;
  transport?: CfWsFrameTransport;
  runtime?: AcpDoRuntime;
  events: Record<string, unknown>[];
  connectCount: number;
  connectResolvers: Array<() => void>;
}

export class AcpControlPlane {
  readonly #http: Server;
  readonly #wss: WebSocketServer;
  readonly #sandboxes = new Map<string, AcpSandboxState>();
  #port = 0;
  readonly #tap?: FrameTap;

  private constructor(tap?: FrameTap) {
    this.#tap = tap;
    this.#http = createServer();
    this.#wss = new WebSocketServer({ noServer: true });
    this.#http.on("upgrade", (req, socket, head) => {
      // Same handshake as the DO / FakeControlPlane:
      // `/api/sessions/{sessionId}/ws?type=sandbox` + Bearer token + X-Sandbox-ID.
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

      this.#wss.handleUpgrade(req, socket, head, (ws) => this.#onConnect(state, ws));
    });
  }

  static async start(opts: { port?: number; tap?: FrameTap } = {}): Promise<AcpControlPlane> {
    const cp = new AcpControlPlane(opts.tap);
    const listening = Promise.withResolvers<void>();
    cp.#http.listen(opts.port ?? 0, "127.0.0.1", () => listening.resolve());
    await listening.promise;
    const addr = cp.#http.address();
    cp.#port = typeof addr === "object" && addr ? addr.port : 0;
    return cp;
  }

  get url(): string {
    return `ws://127.0.0.1:${this.#port}`;
  }

  /** Mirror the DO storing (sandboxId → auth_token_hash) in sandbox_state pre-spawn. */
  provisionSandbox(): AcpProvisionedSandbox {
    const sandboxId = `sb-${randomUUID()}`;
    const sessionId = randomUUID();
    const sandboxAuthToken = randomUUID() + randomUUID();
    this.#sandboxes.set(sandboxId, {
      tokenHash: sha256(sandboxAuthToken),
      sessionId,
      events: [],
      connectCount: 0,
      connectResolvers: [],
    });
    return { sandboxId, sessionId, sandboxAuthToken, controlPlaneUrl: this.url };
  }

  /**
   * Resolve the ACP runtime once the sandbox has dialed in. Builds
   * `createAcpDoSandboxRuntime` exactly once (initialize + newSession round-trip
   * with the sandbox over the durable transport). Cached thereafter.
   */
  async runtimeFor(sandboxId: string, timeoutMs = 30_000): Promise<AcpDoRuntime> {
    const state = this.#sandboxes.get(sandboxId);
    if (!state) throw new Error(`unknown sandbox ${sandboxId}`);
    if (state.runtime) return state.runtime;
    await this.#waitForConnect(state, timeoutMs);
    state.runtime = await createAcpDoSandboxRuntime({
      transport: state.transport!,
      broadcast: (m) => state.events.push(m),
      persist: () => {},
    });
    return state.runtime;
  }

  /** All broadcast events collected from the runtime (token sandbox_events etc.). */
  eventsFor(sandboxId: string): Record<string, unknown>[] {
    return this.#sandboxes.get(sandboxId)?.events ?? [];
  }

  /** Reply text reconstructed from the broadcast token stream. */
  replyText(sandboxId: string): string {
    return this.eventsFor(sandboxId)
      .map((m) => m.event as { type?: string; text?: string } | undefined)
      .filter((e) => e?.type === "token")
      .map((e) => e?.text ?? "")
      .join("");
  }

  connectCount(sandboxId: string): number {
    return this.#sandboxes.get(sandboxId)?.connectCount ?? 0;
  }

  /** Abnormally terminate the current socket (1006) → the sandbox re-dials. */
  dropConnection(sandboxId: string): void {
    this.#sandboxes.get(sandboxId)?.ws?.terminate();
  }

  async close(): Promise<void> {
    for (const s of this.#sandboxes.values()) s.ws?.terminate();
    const wssClosed = Promise.withResolvers<void>();
    this.#wss.close(() => wssClosed.resolve());
    await wssClosed.promise;
    const httpClosed = Promise.withResolvers<void>();
    this.#http.close(() => httpClosed.resolve());
    await httpClosed.promise;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  #onConnect(state: AcpSandboxState, ws: WebSocket): void {
    state.connectCount += 1;
    state.ws = ws;
    // A CfSocket whose send() is tapped (outbound CP→sandbox), close() delegates.
    const socket: CfSocket = this.#tap
      ? {
          send: (data: string) => {
            this.#tap?.("out→sandbox", data);
            ws.send(data);
          },
          close: (code?: number, reason?: string) => ws.close(code, reason),
        }
      : ws;
    if (state.transport) {
      // Reconnect: re-bind to the new socket; the durable wrapper re-flushes
      // un-acked outbound (OD-4 — the CP re-accepts, the sandbox reconnects).
      state.transport.rebind(socket);
    } else {
      state.transport = new CfWsFrameTransport(socket);
      const resolvers = state.connectResolvers.splice(0);
      for (const r of resolvers) r();
    }
    const transport = state.transport;
    ws.on("message", (data) => {
      const raw = String(data);
      this.#tap?.("in←sandbox", raw);
      transport.feed(raw);
    });
    ws.on("close", (code: number) => transport.notifyClose(code, socket));
  }

  #waitForConnect(state: AcpSandboxState, timeoutMs: number): Promise<void> {
    if (state.transport) return Promise.resolve();
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const timer = setTimeout(
      () => reject(new Error("timeout waiting for sandbox connect")),
      timeoutMs,
    );
    state.connectResolvers.push(() => {
      clearTimeout(timer);
      resolve();
    });
    return promise;
  }
}

export const startAcpControlPlane = (opts?: { port?: number }): Promise<AcpControlPlane> =>
  AcpControlPlane.start(opts);
