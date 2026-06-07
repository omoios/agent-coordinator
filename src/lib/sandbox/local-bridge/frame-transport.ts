/**
 * Durable frame transport (T1 — the L2 layer of the ACP design,
 * docs/handoff/acp-durable-transport-design.md §2/§0.2).
 *
 * `DurableFrameTransport` wraps a raw, opaque-frame transport (a WebSocket on
 * either end) and adds AT-LEAST-ONCE-ACROSS-RECONNECT: outbound critical frames
 * are tracked + resent on reconnect; inbound critical frames are acked + deduped;
 * transient drops are reconnected INTERNALLY (the consumer never sees a gap). Only
 * a terminal close (fatal handshake / explicit `close()`) propagates via `onClose`.
 *
 * It is protocol-agnostic: criticality is injected (`isCritical`). The durability
 * rides in a thin ENVELOPE around each frame, so the wrapped payload (ACP JSON-RPC)
 * is never mutated. This is the generalized form of the epic-04 S2 bridge ack/
 * reconnect logic; the proof is `test/sandbox/durable-frame-transport.test.ts`.
 */

/** Raw, opaque-frame transport. T2 (CF DO socket) and T3 (node ws) each supply one. */
export interface FrameTransport {
  connect(): Promise<void>;
  send(frame: unknown): Promise<void>;
  onFrame(handler: (frame: unknown) => void): void;
  onClose(handler: (info: { code: number }) => void): void;
  close(): Promise<void>;
}

/** Classifies which frames get at-least-once delivery (the rest are best-effort). */
export type IsCritical = (frame: unknown) => boolean;

/** L2 wire framing — invisible to the wrapped protocol. */
interface Envelope {
  t: "frame" | "ack";
  seq?: number;
  ackId?: string;
  payload?: unknown;
}

export interface DurableFrameTransportOptions {
  isCritical?: IsCritical;
  reconnect?: { baseMs?: number; maxMs?: number; maxAttempts?: number };
  /** Injected for deterministic, timer-free tests. */
  sleep?: (ms: number) => Promise<void>;
  /** A connect() rejection the transport must NOT retry (e.g. 401/403/404/410). */
  isFatal?: (err: unknown) => boolean;
  /** Bound on the inbound-dedupe memory (criticals are rare). */
  seenCap?: number;
}

const DEFAULT_SLEEP = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class DurableFrameTransport implements FrameTransport {
  readonly #raw: FrameTransport;
  readonly #isCritical: IsCritical;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #isFatal: (err: unknown) => boolean;
  readonly #baseMs: number;
  readonly #maxMs: number;
  readonly #maxAttempts: number;
  readonly #seenCap: number;

  readonly #pending = new Map<string, Envelope>(); // sent criticals awaiting ack
  readonly #seen: string[] = []; // received critical ackIds (bounded dedupe)
  #seq = 0;
  #connected = false;
  #stopped = false;
  #frameHandler?: (frame: unknown) => void;
  #closeHandler?: (info: { code: number }) => void;

  constructor(raw: FrameTransport, opts: DurableFrameTransportOptions = {}) {
    this.#raw = raw;
    this.#isCritical = opts.isCritical ?? (() => false);
    this.#sleep = opts.sleep ?? DEFAULT_SLEEP;
    this.#isFatal = opts.isFatal ?? (() => false);
    this.#baseMs = opts.reconnect?.baseMs ?? 1_000;
    this.#maxMs = opts.reconnect?.maxMs ?? 60_000;
    this.#maxAttempts = opts.reconnect?.maxAttempts ?? 10;
    this.#seenCap = opts.seenCap ?? 1_000;
  }

  async connect(): Promise<void> {
    this.#raw.onFrame((env) => this.#onRawFrame(env as Envelope));
    this.#raw.onClose((info) => this.#onRawClose(info));
    await this.#raw.connect();
    this.#connected = true;
    await this.#flush();
  }

  async send(frame: unknown): Promise<void> {
    const seq = ++this.#seq;
    const env: Envelope = { t: "frame", seq, payload: frame };
    if (this.#isCritical(frame)) {
      env.ackId = `c:${seq}`;
      this.#pending.set(env.ackId, env); // held until acked; resent on reconnect
    }
    await this.#rawSend(env);
  }

  onFrame(handler: (frame: unknown) => void): void {
    this.#frameHandler = handler;
  }

  onClose(handler: (info: { code: number }) => void): void {
    this.#closeHandler = handler;
  }

  async close(): Promise<void> {
    this.#stopped = true;
    await this.#raw.close();
    this.#connected = false;
  }

  /** Inspection (tests): criticals still awaiting ack. */
  get pendingAcks(): number {
    return this.#pending.size;
  }

  // ── internals ───────────────────────────────────────────────────────────────

  async #rawSend(env: Envelope): Promise<void> {
    if (!this.#connected) return; // criticals live in #pending → flushed on reconnect
    try {
      await this.#raw.send(env);
    } catch {
      /* criticals resend on the next reconnect */
    }
  }

  #onRawFrame(env: Envelope): void {
    if (!env || typeof env !== "object") return;
    if (env.t === "ack") {
      if (env.ackId) this.#pending.delete(env.ackId);
      return;
    }
    // a critical inbound frame: ack it (idempotent) and dedupe before delivery
    if (env.ackId) {
      void this.#rawSend({ t: "ack", ackId: env.ackId });
      if (this.#seen.includes(env.ackId)) return; // duplicate → already delivered
      this.#seen.push(env.ackId);
      if (this.#seen.length > this.#seenCap) this.#seen.shift();
    }
    this.#frameHandler?.(env.payload);
  }

  /** Transient drop → reconnect internally (consumer sees no gap); fatal/give-up → terminal. */
  async #onRawClose(info: { code: number }): Promise<void> {
    this.#connected = false;
    if (this.#stopped) {
      this.#closeHandler?.(info);
      return;
    }
    for (let attempt = 0; attempt < this.#maxAttempts && !this.#stopped; attempt++) {
      try {
        await this.#raw.connect();
        this.#connected = true;
        await this.#flush();
        return; // reconnected — the stream stays alive
      } catch (err) {
        if (this.#isFatal(err)) {
          this.#stopped = true;
          this.#closeHandler?.(info);
          return;
        }
        await this.#sleep(Math.min(this.#baseMs * 2 ** attempt, this.#maxMs));
      }
    }
    this.#closeHandler?.(info); // exhausted attempts → terminal
  }

  async #flush(): Promise<void> {
    for (const env of this.#pending.values()) {
      try {
        await this.#raw.send(env);
      } catch {
        /* next reconnect */
      }
    }
  }
}
