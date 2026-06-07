/**
 * LocalSandboxBridge — the real (production) `SandboxBridge`: the bridge logic a
 * local-process sandbox runs to dial the control plane, host a CodingAgent, and
 * pump commands↔events with buffer / ack / reconnect. Transport-injected, so its
 * RECONNECT/ACK LOGIC is proven in the Workers pool against the shared
 * `runSandboxBridgeConformance` suite — identical bar to `FakeBridge`. The only
 * genuinely Node-lane piece is the real-WS `BridgeTransport` adapter, kept
 * separate (Epic-04 S2).
 *
 * Mirrors `packages/sandbox-runtime/.../bridge.py`: ready on connect, heartbeat,
 * non-critical outbox flushed on reconnect, critical events re-sent until ack'd
 * (at-least-once — the DO dedupes by ackId), exponential backoff, fatal handshake
 * status → exit without retry. Time (heartbeat interval + backoff sleep) is
 * injected so tests are deterministic and timer-free.
 */
import type { AgentEvent } from "../../agent/coding-agent";
import { BRIDGE_PROTOCOL } from "../../../schemas/bridge-protocol.generated";
import type {
  BridgeEventType,
  BridgeOutbound,
  ControlInbound,
  SandboxBridge,
  SandboxBridgeDeps,
} from "./bridge";

const CRITICAL = new Set<string>(BRIDGE_PROTOCOL.critical_events);
const FATAL_STATUS = new Set<number>(BRIDGE_PROTOCOL.fatal_handshake_statuses);
const MAX_OUTBOX = 1000;

/** A `BridgeTransport.connect()` may throw this to signal an unrecoverable
 *  handshake rejection (401/403/404/410) — the bridge exits instead of retrying. */
export class FatalHandshakeError extends Error {
  constructor(readonly status: number) {
    super(`fatal handshake status ${status}`);
    this.name = "FatalHandshakeError";
  }
}

export interface LocalSandboxBridgeOptions {
  /** Heartbeat cadence; `0` disables (tests). Real default: 30s. */
  heartbeatMs?: number;
  reconnect?: { baseMs?: number; maxMs?: number; maxAttempts?: number };
  /** Injected sleep for backoff (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_SLEEP = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class LocalSandboxBridge implements SandboxBridge {
  readonly #deps: SandboxBridgeDeps;
  readonly #heartbeatMs: number;
  readonly #baseMs: number;
  readonly #maxMs: number;
  readonly #maxAttempts: number;
  readonly #sleep: (ms: number) => Promise<void>;

  readonly #pending = new Map<string, BridgeOutbound>(); // sent criticals awaiting ack
  #outbox: BridgeOutbound[] = []; // events that couldn't be sent (socket down)
  #seq = 0;
  #connected = false;
  #stopped = false;
  #heartbeat?: ReturnType<typeof setInterval>;

  constructor(deps: SandboxBridgeDeps, opts: LocalSandboxBridgeOptions = {}) {
    this.#deps = deps;
    this.#heartbeatMs = opts.heartbeatMs ?? 30_000;
    this.#baseMs = opts.reconnect?.baseMs ?? 1_000;
    this.#maxMs = opts.reconnect?.maxMs ?? 60_000;
    this.#maxAttempts = opts.reconnect?.maxAttempts ?? 10;
    this.#sleep = opts.sleep ?? DEFAULT_SLEEP;
  }

  async run(): Promise<void> {
    this.#deps.transport.onCommand((cmd) => this.#handle(cmd));
    this.#deps.transport.onClose((info) => this.#onClose(info));
    await this.#connect();
    this.#startHeartbeat();
  }

  async stop(reason: string): Promise<void> {
    this.#stopped = true;
    if (this.#heartbeat !== undefined) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = undefined;
    }
    await this.#deps.agent.stop(reason);
    await this.#deps.transport.close();
    this.#connected = false;
  }

  status(): { connected: boolean; pendingAcks: number } {
    return { connected: this.#connected, pendingAcks: this.#pending.size };
  }

  // ── connection lifecycle ────────────────────────────────────────────────────

  async #connect(): Promise<void> {
    await this.#deps.transport.connect();
    this.#connected = true;
    await this.#raw({ type: "ready", sandboxId: this.#deps.identity.sandboxId });
    await this.#flush();
  }

  /** Reconnect with exponential backoff; fatal handshake status → exit. */
  async #onClose(_info: { code: number }): Promise<void> {
    this.#connected = false;
    if (this.#stopped) return;
    for (let attempt = 0; attempt < this.#maxAttempts && !this.#stopped; attempt++) {
      try {
        await this.#connect();
        return;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (err instanceof FatalHandshakeError || (typeof status === "number" && FATAL_STATUS.has(status))) {
          this.#stopped = true; // unrecoverable — exit like bridge.py
          return;
        }
        await this.#sleep(Math.min(this.#baseMs * 2 ** attempt, this.#maxMs));
      }
    }
  }

  /** On reconnect: flush un-sent non-criticals, then re-send un-ack'd criticals. */
  async #flush(): Promise<void> {
    const queued = this.#outbox;
    this.#outbox = [];
    for (const frame of queued) await this.#raw(frame);
    for (const frame of this.#pending.values()) await this.#raw(frame);
  }

  // ── command + event handling ────────────────────────────────────────────────

  async #handle(cmd: ControlInbound): Promise<void> {
    switch (cmd.type) {
      case "ack":
        this.#pending.delete(String((cmd as { ackId?: unknown }).ackId ?? ""));
        return;
      case "stop":
      case "shutdown":
        await this.#deps.agent.stop(String((cmd as { reason?: unknown }).reason ?? cmd.type));
        return;
      case "prompt": {
        const content = String((cmd as { content?: unknown }).content ?? "");
        const messageId = String((cmd as { messageId?: unknown }).messageId ?? "");
        const model = ((cmd as { model?: unknown }).model ?? null) as string | null;
        for await (const ev of this.#deps.agent.prompt({ content, model, messageId })) {
          await this.#forward(ev);
        }
        return;
      }
      default:
        return; // file_put / push / snapshot / git_sync_complete / smoke_test — S3/runtime concerns
    }
  }

  async #forward(ev: AgentEvent): Promise<void> {
    const seq = ++this.#seq; // run-monotonic (mirrors controller re-seq 629ee31)
    const frame: BridgeOutbound = {
      type: ev.kind as BridgeEventType,
      sandboxId: this.#deps.identity.sandboxId,
      seq,
      messageId: ev.messageId,
      payload: ev.payload,
    };
    if (CRITICAL.has(ev.kind)) {
      frame.ackId = `${ev.kind}:${ev.messageId}`;
      this.#pending.set(frame.ackId, frame);
    }
    await this.#raw(frame);
  }

  /** Send when connected; otherwise buffer for the next flush (bounded). */
  async #raw(frame: BridgeOutbound): Promise<void> {
    if (!this.#connected) {
      this.#buffer(frame);
      return;
    }
    try {
      await this.#deps.transport.send(frame);
    } catch {
      this.#buffer(frame);
    }
  }

  #buffer(frame: BridgeOutbound): void {
    if (this.#outbox.length >= MAX_OUTBOX) this.#outbox.shift(); // drop oldest under pressure
    this.#outbox.push(frame);
  }

  #startHeartbeat(): void {
    if (this.#heartbeatMs <= 0) return;
    this.#heartbeat = setInterval(() => {
      void this.#raw({ type: "heartbeat", sandboxId: this.#deps.identity.sandboxId });
    }, this.#heartbeatMs);
  }
}
