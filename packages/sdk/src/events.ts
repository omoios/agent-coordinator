const RECONNECT_DELAY_MS = 3000;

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

export class EventsClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<ListenerKey, Set<EventHandler>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private url = "";
  private apiKey = "";
  private connected = false;
  private mockMode = false;

  /**
   * Connect to the platform events websocket.
   *
   * URL is the control plane base URL (for example http://localhost:8789).
   * The method upgrades to WS on /api/events/ws with ?key= authentication.
   */
  connect(url: string, apiKey: string): void {
    const normalizedUrl = this.normalizeBaseUrl(url);
    const shouldReconnect =
      this.url !== normalizedUrl || this.apiKey !== apiKey || this.mockMode;

    this.url = normalizedUrl;
    this.apiKey = apiKey;
    this.mockMode = false;

    if (!shouldReconnect && (this.ws || this.reconnectTimer || this.connected)) {
      return;
    }

    this.doConnect();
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
    this.clearReconnectTimer();

    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.onopen = null;
      this.ws.close();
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

  private doConnect(): void {
    this.disconnect();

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
      };
      ws.onmessage = (message: MessageEvent) => {
        const parsed = this.parseEvent(message.data);
        if (parsed) {
          this.dispatch(parsed);
        }
      };
      ws.onclose = () => {
        this.ws = null;
        this.connected = false;
        this.scheduleReconnect();
      };
      ws.onerror = () => {
        this.connected = false;
      };
    } catch {
      this.ws = null;
      this.connected = false;
      this.scheduleReconnect();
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

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.mockMode || !this.url || !this.apiKey) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.doConnect();
    }, RECONNECT_DELAY_MS);
  }

  private clearReconnectTimer(): void {
    if (!this.reconnectTimer) {
      return;
    }

    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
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

    if (typeof Blob !== "undefined" && raw instanceof Blob) {
      return null;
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
