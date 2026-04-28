import { type Env } from "../env";

// ── Constants ────────────────────────────────────────────────────────────────
const EXECUTION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
const CONNECTING_TIMEOUT_MS = 30 * 1000; // 30 seconds
const STALE_HEARTBEAT_MS = 60 * 1000; // 1 minute
const MAX_MESSAGES = 1000;

// ── Types ────────────────────────────────────────────────────────────────────
interface ProcessingMessage {
  id: string;
  author_id: string;
  started_at: number;
}

interface SandboxState {
  id?: string;
  status: "pending" | "spawning" | "connecting" | "ready" | "running" | "stale" | "stopped" | "failed";
  last_heartbeat: number;
  last_activity: number;
}

// ── SessionDO ────────────────────────────────────────────────────────────────
export class SessionDO implements DurableObject {
  private ctx: DurableObjectState;
  private sql: SqlStorage;
  private lastActivity: number;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.lastActivity = Date.now();

    this.initSchema();
    this.initKeepalive();
  }

  // ── Schema ────────────────────────────────────────────────────────────────

  private initSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        started_at INTEGER,
        error_message TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ws_client_mapping (
        ws_id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS sandbox_state (
        id TEXT PRIMARY KEY DEFAULT 'default',
        status TEXT NOT NULL DEFAULT 'pending',
        modal_sandbox_id TEXT,
        last_heartbeat INTEGER DEFAULT 0,
        last_activity INTEGER DEFAULT 0
      )
    `);

    // Ensure default sandbox row exists
    this.sql.exec(`
      INSERT OR IGNORE INTO sandbox_state (id, status, last_heartbeat, last_activity)
      VALUES ('default', 'pending', 0, 0)
    `);
  }

  // ── Keepalive (hibernation-safe) ──────────────────────────────────────────

  private initKeepalive(): void {
    // Respond to client pings automatically so the DO can hibernate
    // without needing JS to wake up just for a pong.
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  // ── fetch() — HTTP entry ──────────────────────────────────────────────────

  async fetch(request: Request): Promise<Response> {
    this.lastActivity = Date.now();

    if (request.headers.get("upgrade") === "websocket") {
      return this.handleWebSocketUpgrade(request);
    }
    return this.handleHttpRequest(request);
  }

  // ── WebSocket upgrade ─────────────────────────────────────────────────────

  private handleWebSocketUpgrade(request: Request): Response {
    const url = new URL(request.url);
    const type = url.searchParams.get("type") ?? "client";
    const wsId = crypto.randomUUID();

    const pair = new WebSocketPair();
    const server = pair[1];

    if (type === "sandbox") {
      // Tag with [type, sandbox-id, wsId] for hibernation recovery
      this.ctx.acceptWebSocket(server, ["sandbox", wsId]);
      // Schedule a connecting timeout alarm
      this.scheduleAlarm(Date.now() + CONNECTING_TIMEOUT_MS);
    } else {
      // Tag with [type, wsId] for hibernation recovery
      this.ctx.acceptWebSocket(server, ["client", wsId]);
    }

    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // ── webSocketMessage() — event bus ────────────────────────────────────────

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.lastActivity = Date.now();
    const tags = this.ctx.getTags(ws);

    if (tags.includes("sandbox")) {
      const event = JSON.parse(message as string);

      // Update sandbox heartbeat on any message
      this.updateSandboxHeartbeat();

      // Handle specific sandbox events
      switch (event.type) {
        case "heartbeat":
          break; // heartbeat already captured above
        case "execution_complete":
          this.clearProcessingMessage();
          break;
        default:
          break;
      }
    } else {
      // Client message
      const data = JSON.parse(message as string);

      switch (data.type) {
        case "ping":
          ws.send(JSON.stringify({ type: "pong" }));
          break;
        case "subscribe":
          // Register participant mapping for hibernation recovery
          if (data.participant_id && data.client_id) {
            this.sql.exec(
              "INSERT OR REPLACE INTO ws_client_mapping (ws_id, participant_id, client_id) VALUES (?, ?, ?)",
              this.extractWsId(tags),
              data.participant_id,
              data.client_id,
            );
          }
          break;
        default:
          break;
      }
    }
  }

  // ── webSocketClose() — graceful drift ─────────────────────────────────────

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    const tags = this.ctx.getTags(ws);
    const wsId = this.extractWsId(tags);

    if (tags.includes("sandbox")) {
      // Remove ws_client_mapping entries for this sandbox
      this.sql.exec("DELETE FROM ws_client_mapping WHERE ws_id = ?", wsId);

      if (code === 1000 || code === 1001) {
        this.updateSandboxStatus("stopped");
      } else {
        // Abnormal close — schedule reconnect check
        this.scheduleAlarm(Date.now() + CONNECTING_TIMEOUT_MS);
      }
    } else {
      // Client disconnect
      this.sql.exec("DELETE FROM ws_client_mapping WHERE ws_id = ?", wsId);
    }
  }

  // ── webSocketError() — error handling ────────────────────────────────────

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const tags = this.ctx.getTags(ws);
    const wsId = this.extractWsId(tags);
    this.sql.exec("DELETE FROM ws_client_mapping WHERE ws_id = ?", wsId);
  }

  // ── alarm() — the watchdog ────────────────────────────────────────────────

  async alarm(alarmInfo?: AlarmInvocationInfo): Promise<void> {
    const now = Date.now();
    const sandbox = this.getSandboxState();

    // 1. Stuck-message guard (defense in depth)
    const proc = this.getProcessingMessage();
    if (proc && now - proc.started_at > EXECUTION_TIMEOUT_MS) {
      this.markMessageFailed(proc.id, "execution timeout");
      this.broadcastToClients({
        type: "execution_complete",
        success: false,
        reason: "timeout",
      });
    }

    // 2. Connecting timeout — sandbox bridge never showed up
    if (sandbox.status === "connecting" && now - sandbox.last_activity > CONNECTING_TIMEOUT_MS) {
      this.updateSandboxStatus("failed");
    }

    // 3. Heartbeat staleness
    if (
      sandbox.last_heartbeat > 0 &&
      now - sandbox.last_heartbeat > STALE_HEARTBEAT_MS
    ) {
      this.updateSandboxStatus("stale");
    }

    // 4. Inactivity → cleanup old messages
    if (!this.isProcessing() && now - this.lastActivity > INACTIVITY_MS) {
      this.cleanupOldMessages();
    }

    // 5. Reschedule for the *next* deadline
    const nextDeadline = this.calculateNextDeadline(now, sandbox, proc);
    if (nextDeadline) {
      this.scheduleAlarm(nextDeadline);
    }
  }

  // ── HTTP handlers ─────────────────────────────────────────────────────────

  private async handleHttpRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const segments = url.pathname.split("/").filter(Boolean);

    try {
      switch (request.method) {
        case "GET": {
          if (segments.length === 1 && segments[0] === "messages") {
            return this.listMessages();
          }
          if (segments.length === 2 && segments[0] === "messages") {
            return this.getMessage(segments[1]);
          }
          return new Response("Not found", { status: 404 });
        }
        case "POST": {
          if (segments.length === 1 && segments[0] === "messages") {
            const body = await request.json<{
              author_id: string;
              content: string;
            }>();
            return this.createMessage(body);
          }
          return new Response("Not found", { status: 404 });
        }
        default:
          return new Response("Method not allowed", { status: 405 });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return new Response(JSON.stringify({ error: message }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  private async listMessages(): Promise<Response> {
    const stmt = this.sql.exec(
      "SELECT id, author_id, content, status, started_at, error_message, created_at FROM messages ORDER BY created_at ASC",
    );
    const rows = [...stmt];
    return new Response(JSON.stringify(rows), {
      headers: { "Content-Type": "application/json" },
    });
  }

  private async getMessage(id: string): Promise<Response> {
    const stmt = this.sql.exec(
      "SELECT id, author_id, content, status, started_at, error_message, created_at FROM messages WHERE id = ?",
      id,
    );
    const row = [...stmt][0];
    if (!row) {
      return new Response(JSON.stringify({ error: "Message not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(row), {
      headers: { "Content-Type": "application/json" },
    });
  }

  private async createMessage(body: {
    author_id: string;
    content: string;
  }): Promise<Response> {
    if (!body.author_id || !body.content) {
      return new Response(
        JSON.stringify({ error: "author_id and content are required" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    const id = crypto.randomUUID();
    this.sql.exec(
      "INSERT INTO messages (id, author_id, content) VALUES (?, ?, ?)",
      id,
      body.author_id,
      body.content,
    );

    // Enforce storage limit after insert
    this.cleanupOldMessages();

    const stmt = this.sql.exec(
      "SELECT id, author_id, content, status, started_at, error_message, created_at FROM messages WHERE id = ?",
      id,
    );
    const row = [...stmt][0];

    return new Response(JSON.stringify(row), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }

  // ── Alarm helpers ─────────────────────────────────────────────────────────

  private scheduleAlarm(timestamp: number): void {
    this.ctx.storage.setAlarm(timestamp);
  }

  private getProcessingMessage(): ProcessingMessage | null {
    const stmt = this.sql.exec(
      "SELECT id, author_id, started_at FROM messages WHERE status = 'processing' LIMIT 1",
    );
    const rows = [...stmt];
    if (rows.length === 0) return null;

    const row = rows[0];
    return {
      id: String(row.id),
      author_id: String(row.author_id),
      started_at: Number(row.started_at),
    };
  }

  private isProcessing(): boolean {
    return this.getProcessingMessage() !== null;
  }

  private markMessageFailed(id: string, errorMessage: string): void {
    this.sql.exec(
      "UPDATE messages SET status = 'failed', error_message = ? WHERE id = ?",
      errorMessage,
      id,
    );
  }

  private clearProcessingMessage(): void {
    this.sql.exec(
      "UPDATE messages SET status = 'completed' WHERE status = 'processing'",
    );
  }

  private getSandboxState(): SandboxState {
    const stmt = this.sql.exec(
      "SELECT status, last_heartbeat, last_activity FROM sandbox_state WHERE id = 'default'",
    );
    const rows = [...stmt];
    if (rows.length === 0) {
      return {
        status: "pending",
        last_heartbeat: 0,
        last_activity: 0,
      };
    }
    const row = rows[0];
    return {
      status: String(row.status) as SandboxState["status"],
      last_heartbeat: Number(row.last_heartbeat),
      last_activity: Number(row.last_activity),
    };
  }

  private updateSandboxStatus(status: SandboxState["status"]): void {
    this.sql.exec(
      "UPDATE sandbox_state SET status = ? WHERE id = 'default'",
      status,
    );
  }

  private updateSandboxHeartbeat(): void {
    const now = Date.now();
    this.sql.exec(
      "UPDATE sandbox_state SET last_heartbeat = ?, last_activity = ? WHERE id = 'default'",
      now,
      now,
    );
  }

  private broadcastToClients(message: object): void {
    const payload = JSON.stringify(message);
    const clientSockets = this.ctx.getWebSockets("client");
    for (const ws of clientSockets) {
      try {
        ws.send(payload);
      } catch {
        // Socket may be closed — ignore
      }
    }
  }

  private calculateNextDeadline(
    now: number,
    sandbox: SandboxState,
    proc: ProcessingMessage | null,
  ): number | null {
    const deadlines: number[] = [];

    // Processing deadline (stuck message guard)
    if (proc) {
      deadlines.push(proc.started_at + EXECUTION_TIMEOUT_MS);
    }

    // Heartbeat deadline
    if (sandbox.last_heartbeat > 0) {
      deadlines.push(sandbox.last_heartbeat + STALE_HEARTBEAT_MS);
    }

    // Inactivity deadline
    if (!this.isProcessing()) {
      deadlines.push(this.lastActivity + INACTIVITY_MS);
    }

    if (deadlines.length === 0) return null;

    // Return the nearest future deadline
    const futureDeadlines = deadlines.filter((d) => d > now);
    if (futureDeadlines.length === 0) return null;

    return Math.min(...futureDeadlines);
  }

  private extractWsId(tags: string[]): string {
    return tags[1] ?? "unknown";
  }

  private cleanupOldMessages(): void {
    this.sql.exec(`
      DELETE FROM messages WHERE id NOT IN (
        SELECT id FROM messages ORDER BY created_at DESC LIMIT ?
      )
    `, MAX_MESSAGES);

    const staleThreshold = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);
    this.sql.exec(
      "DELETE FROM ws_client_mapping WHERE created_at < ?",
      staleThreshold,
    );
  }
}
