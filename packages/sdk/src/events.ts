// Single source of truth for platform event names.
export const EventTypes = {
  RunStatusChanged: "run.status_changed",
  SessionCreated: "session.created",
  SessionDeleted: "session.deleted",
  SecretUpdated: "secret.updated",
  SecretDeleted: "secret.deleted",
  EnvironmentChanged: "environment.changed",
  AuditEvent: "audit.event",
} as const;

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];

export interface PlatformEvent {
  type: EventType | string;
  orgId: string;
  data: Record<string, unknown>;
  timestamp: string;
}

export type EventHandler = (event: PlatformEvent) => void;

type ListenerKey = EventType | "*" | (string & {});

/** Tunable reconnect/backoff behavior. All fields have sensible defaults. */
export interface ReconnectConfig {
  /** Initial backoff delay in ms (default: 1000). */
  initialDelayMs: number;
  /** Maximum backoff delay in ms (default: 30000). */
  maxDelayMs: number;
  /** Multiplier applied each retry (default: 2 → 1s, 2s, 4s, 8s, …). */
  multiplier: number;
  /** Maximum consecutive retries before giving up (default: 10). */
  maxRetries: number;
  /** Jitter fraction — delay is nudged by ± this fraction (default: 0.1 = ±10%). */
  jitterFraction: number;
}

const DEFAULT_RECONNECT_CONFIG: ReconnectConfig = {
  initialDelayMs: 1000,
  maxDelayMs: 30_000,
  multiplier: 2,
  maxRetries: 10,
  jitterFraction: 0.1,
};

// Close codes worth recovering from (transient server/network conditions).
const RECOVERABLE_CLOSE_CODES = new Set([1001, 1006, 1011, 1012, 1013, 1014]);
// Close codes that signal an intentional/permanent stop — never reconnect.
const TERMINAL_CLOSE_CODES = new Set([1000, 1002, 1003, 1008, 1009, 1010]);

// Heartbeat cadence: send a ping every interval; if no pong within the timeout,
// treat the socket as silently dropped and force a reconnect.
const HEARTBEAT_INTERVAL_MS = 15_000;
const PONG_TIMEOUT_MS = 30_000;
// Application-defined close code we use when WE tear down a dead socket.
const HEARTBEAT_CLOSE_CODE = 3000;
// Synthetic abnormal-closure code passed to scheduleReconnect when we close
// the socket ourselves but still want to reconnect with backoff.
const ABNORMAL_CLOSE_CODE = 1006;

export class EventsClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<ListenerKey, Set<EventHandler>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private url = "";
  private apiKey = "";
  private connected = false;
  private mockMode = false;

  private reconnectConfig: ReconnectConfig = { ...DEFAULT_RECONNECT_CONFIG };
  private retryCount = 0;
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private lastPongTime = 0;
  /** Set once maxRetries is exhausted; cleared on the next explicit connect(). */
  private gaveUp = false;

  connect(url: string, apiKey: string, config?: Partial<ReconnectConfig>): void {
    const normalizedUrl = this.normalizeBaseUrl(url);
    const shouldReconnect =
      this.url !== normalizedUrl || this.apiKey !== apiKey || this.mockMode;

    this.url = normalizedUrl;
    this.apiKey = apiKey;
    this.mockMode = false;

    if (config) {
      this.reconnectConfig = { ...DEFAULT_RECONNECT_CONFIG, ...config };
    }

    // Explicit connect always restarts the backoff window fresh.
    this.retryCount = 0;
    this.gaveUp = false;

    if (!shouldReconnect && (this.ws || this.reconnectTimer || this.connected)) {
      return;
    }

    this.doConnect();
  }

  /** Override reconnect/backoff behavior. Call before connect() for full effect. */
  configureReconnect(config: Partial<ReconnectConfig>): void {
    this.reconnectConfig = { ...DEFAULT_RECONNECT_CONFIG, ...config };
  }

  on(eventType: ListenerKey, handler: EventHandler): void {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType)?.add(handler);
  }

  off(eventType: ListenerKey, handler: EventHandler): void {
    const handlers = this.listeners.get(eventType);
    if (!handlers) return;

    handlers.delete(handler);
    if (handlers.size === 0) {
      this.listeners.delete(eventType);
    }
  }

  disconnect(): void {
    // Explicit disconnect: a clean teardown that also resets backoff state so a
    // later connect() starts fresh. (doConnect uses teardownSocket() instead,
    // which preserves the retry window across reconnect attempts.)
    this.retryCount = 0;
    this.gaveUp = false;
    this.clearReconnectTimer();
    this.teardownSocket(1000, "Client disconnect");
  }

  /** Tear down the current socket + heartbeat without touching backoff state. */
  private teardownSocket(code: number, reason: string): void {
    this.stopHeartbeat();
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.onopen = null;
      this.ws.close(code, reason);
      this.ws = null;
    }
    this.connected = false;
  }

  simulateEvent(event: PlatformEvent): void {
    this.dispatch(event);
  }

  enterMockMode(): void {
    this.mockMode = true;
    this.disconnect();
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** Number of consecutive reconnect attempts since the last successful open. */
  get retries(): number {
    return this.retryCount;
  }

  private doConnect(): void {
    // Tear down any prior socket but preserve the backoff/retry window — this is
    // a reconnect attempt, not an explicit disconnect.
    this.teardownSocket(1000, "Reconnecting");

    if (!this.url || !this.apiKey || this.mockMode) {
      return;
    }

    const Ctor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
    if (!Ctor) {
      this.scheduleReconnect();
      return;
    }

    const wsUrl = `${this.url.replace(/^http/, "ws")}/api/events/ws?key=${encodeURIComponent(this.apiKey)}`;

    try {
      const ws = new Ctor(wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        // A clean open means the previous backoff window is over.
        this.retryCount = 0;
        this.gaveUp = false;
        this.startHeartbeat();
      };
      ws.onmessage = (message: MessageEvent) => {
        void this.handleMessage(message.data);
      };
      ws.onclose = (event: CloseEvent) => {
        this.stopHeartbeat();
        this.ws = null;
        this.connected = false;
        this.scheduleReconnect(event.code);
      };
      ws.onerror = () => {
        this.connected = false;
        // `onerror` is normally followed by `onclose`, which schedules the
        // reconnect. But if the socket is still set (no close fired), drive the
        // reconnect from here so an error alone doesn't strand us disconnected.
        if (this.ws) {
          this.stopHeartbeat();
          this.ws.onclose = null;
          this.ws = null;
          this.scheduleReconnect();
        }
      };
    } catch {
      this.ws = null;
      this.connected = false;
      this.scheduleReconnect();
    }
  }

  private async handleMessage(raw: unknown): Promise<void> {
    let data = raw;
    if (typeof Blob !== "undefined" && data instanceof Blob) {
      data = await data.text();
    }

    // Heartbeat reply — keeps the watchdog alive without dispatching.
    if (data === "pong") {
      this.lastPongTime = Date.now();
      return;
    }

    const parsed = this.parseEvent(data);
    if (parsed) {
      this.dispatch(parsed);
    }
  }

  private dispatch(event: PlatformEvent): void {
    this.listeners.get(event.type)?.forEach((handler) => {
      handler(event);
    });

    if (event.type === "*") {
      return;
    }

    this.listeners.get("*")?.forEach((handler) => {
      handler(event);
    });
  }

  private scheduleReconnect(closeCode?: number): void {
    if (
      this.reconnectTimer ||
      this.mockMode ||
      this.gaveUp ||
      !this.url ||
      !this.apiKey
    ) {
      return;
    }

    // Intentional/permanent close — do not reconnect.
    if (closeCode !== undefined && TERMINAL_CLOSE_CODES.has(closeCode)) {
      return;
    }

    if (this.retryCount >= this.reconnectConfig.maxRetries) {
      this.gaveUp = true;
      return;
    }

    const { initialDelayMs, maxDelayMs, multiplier, jitterFraction } =
      this.reconnectConfig;

    let delay = Math.min(
      initialDelayMs * Math.pow(multiplier, this.retryCount),
      maxDelayMs,
    );

    // Unknown (non-recoverable, non-terminal) codes get a more conservative
    // back-off before the jitter is applied.
    const isRecoverable =
      closeCode === undefined || RECOVERABLE_CLOSE_CODES.has(closeCode);
    if (!isRecoverable) {
      delay = Math.min(delay * 2, maxDelayMs);
    }

    // ± jitterFraction of the current delay to avoid a thundering herd.
    const jitter = delay * jitterFraction;
    delay += (Math.random() * 2 - 1) * jitter;
    delay = Math.max(100, Math.round(delay));

    this.retryCount++;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.doConnect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (!this.reconnectTimer) {
      return;
    }

    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastPongTime = Date.now();

    this.heartbeatInterval = setInterval(() => {
      const ws = this.ws;
      const Ctor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
      const openState = Ctor ? Ctor.OPEN : 1;
      if (!ws || ws.readyState !== openState) {
        this.stopHeartbeat();
        return;
      }

      // No pong within the grace window → the socket is silently dead.
      if (Date.now() - this.lastPongTime > PONG_TIMEOUT_MS) {
        this.forceReconnect(ws, "Heartbeat timeout");
        return;
      }

      try {
        ws.send("ping");
      } catch {
        this.forceReconnect(ws, "Ping send failed");
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private forceReconnect(ws: WebSocket, reason: string): void {
    this.stopHeartbeat();
    this.connected = false;
    // Detach onclose so our own close() doesn't double-schedule a reconnect.
    ws.onclose = null;
    try {
      ws.close(HEARTBEAT_CLOSE_CODE, reason);
    } catch {
      // ignore — best-effort teardown
    }
    if (this.ws === ws) {
      this.ws = null;
    }
    this.scheduleReconnect(ABNORMAL_CLOSE_CODE);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatInterval !== null) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  private normalizeBaseUrl(url: string): string {
    return url.replace(/\/+$/, "");
  }

  private parseEvent(raw: unknown): PlatformEvent | null {
    if (typeof raw === "string") {
      return this.parseJson(raw);
    }

    if (raw instanceof ArrayBuffer) {
      return this.parseJson(new TextDecoder().decode(new Uint8Array(raw)));
    }

    return null;
  }

  private parseJson(raw: string): PlatformEvent | null {
    try {
      return JSON.parse(raw) as PlatformEvent;
    } catch {
      return null;
    }
  }
}
