import {
  ClientSideConnection,
  type Stream,
  type Agent,
  type Client,
  type InitializeRequest,
  type InitializeResponse,
  type NewSessionRequest,
  type NewSessionResponse,
  type PromptRequest,
  type PromptResponse,
  type CancelNotification,
  type CloseSessionRequest,
  type SessionNotification,
  type ClientCapabilities,
  type Implementation,
} from "@agentclientprotocol/sdk";
import type { HandlerCallbacks } from "./handler.js";
import { createHandler } from "./handler.js";

// ── Public types ────────────────────────────────────────────────────────────

export interface AcpClientOptions {
  /** Transport stream. */
  stream: Stream;
  /** Client capabilities advertised during initialize. */
  capabilities?: ClientCapabilities;
  /** Client info sent during initialize. */
  clientInfo?: Implementation;
  /**
   * Callbacks for agent-to-client requests (session/update notifications,
   * permission requests, terminal creation, file reads, etc.).
   * If omitted, a no-op / always-deny handler is used.
   */
  handler?: HandlerCallbacks;
}

export interface AcpSession {
  sessionId: string;
  close(): Promise<void>;
}

export interface PromptResult {
  /** All session/update notifications received during the prompt turn. */
  updates: SessionNotification[];
  /** The prompt response (stopReason, usage, etc.). */
  response: PromptResponse;
  /** Cancel the in-flight prompt turn (sends session/cancel). */
  cancel(): Promise<void>;
}

// ── AcpClient ───────────────────────────────────────────────────────────────

export class AcpClient {
  private conn: ClientSideConnection;
  private _closed = false;

  private _sessionListeners = new Map<
    string,
    Set<(update: SessionNotification) => void>
  >();

  constructor(opts: AcpClientOptions) {
    const userCallbacks = opts.handler ?? {};
    const userOnUpdate = userCallbacks.onSessionUpdate;
    const self = this;

    const wrappedCallbacks: HandlerCallbacks = {
      ...userCallbacks,
      onSessionUpdate(update: SessionNotification) {
        const listeners = self._sessionListeners.get(update.sessionId);
        if (listeners) {
          for (const fn of listeners) {
            try { fn(update); } catch { /* don't break other listeners */ }
          }
        }
        userOnUpdate?.(update);
      },
    };

    const handler = createHandler(wrappedCallbacks);
    const toClient = (_agent: Agent): Client => handler;
    this.conn = new ClientSideConnection(toClient, opts.stream);
  }

  // ── Internal ─────────────────────────────────────────────────────────────

  private _addListener(
    sessionId: string,
    fn: (update: SessionNotification) => void,
  ): () => void {
    let set = this._sessionListeners.get(sessionId);
    if (!set) {
      set = new Set();
      this._sessionListeners.set(sessionId, set);
    }
    set.add(fn);
    return () => {
      set?.delete(fn);
      if (set && set.size === 0) this._sessionListeners.delete(sessionId);
    };
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  async initialize(params?: Partial<InitializeRequest>): Promise<InitializeResponse> {
    return this.conn.initialize({
      protocolVersion: 1,
      clientInfo: { name: "acp-client", version: "0.1.0" },
      ...params,
    } as InitializeRequest);
  }

  async newSession(
    params: NewSessionRequest,
  ): Promise<AcpSession & { capabilities?: Record<string, unknown> }> {
    const res: NewSessionResponse = await this.conn.newSession(params);
    return {
      sessionId: res.sessionId,
      capabilities: (res as Record<string, unknown>).capabilities as
        | Record<string, unknown>
        | undefined,
      close: () => this.closeSession(res.sessionId),
    };
  }

  // ── Prompting ────────────────────────────────────────────────────────────

  /**
   * Send a prompt to a session. Collects all session/update notifications
   * that arrive during the turn and returns them with the response.
   *
   * For streaming, use the handler's `onSessionUpdate` callback to receive
   * updates as they arrive.
   */
  async prompt(
    sessionId: string,
    opts: Omit<PromptRequest, "sessionId">,
  ): Promise<PromptResult> {
    const updates: SessionNotification[] = [];
    const unsub = this._addListener(sessionId, (update) => updates.push(update));

    try {
      const response = await this.conn.prompt({
        sessionId,
        ...opts,
      } as PromptRequest);

      return { updates, response, cancel: () => this.cancel(sessionId) };
    } finally {
      unsub();
    }
  }

  // ── Session management ───────────────────────────────────────────────────

  async cancel(sessionId: string): Promise<void> {
    await this.conn.cancel({ sessionId } as CancelNotification);
  }

  async closeSession(sessionId: string): Promise<void> {
    await this.conn.closeSession({ sessionId } as CloseSessionRequest);
    this._sessionListeners.delete(sessionId);
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    await this.conn.setSessionMode({ sessionId, modeId });
  }

  // ── Connection ───────────────────────────────────────────────────────────

  get signal(): AbortSignal {
    return (this.conn as unknown as { signal: AbortSignal }).signal;
  }

  get closed(): Promise<void> {
    return (this.conn as unknown as { closed: Promise<void> }).closed;
  }

  get isClosed(): boolean {
    return this._closed;
  }
}
