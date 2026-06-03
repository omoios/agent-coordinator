import { DurableObject } from "cloudflare:workers";
import { createLogger } from "../lib/logger";
import {
  platformEventSchema,
  type PlatformEvent,
} from "../schemas/platform-event";
import type { Env } from "../env";

/**
 * Most recent events kept in memory and replayed to a client on connect, so a
 * tab that reconnects (or opens late) catches up on the last moments of activity
 * without a separate REST fetch. Bounded so a chatty org can't grow the buffer
 * unbounded.
 */
const EVENT_BUFFER_LIMIT = 50;

/**
 * OrgEventsDO — one Durable Object per organization (`org:${organizationId}`),
 * the live fan-out hub for that org's platform events.
 *
 * Responsibilities:
 *  - `GET` with an `Upgrade: websocket` header → accept a hibernation-safe client
 *    socket (tag `"client"`), replay the buffered events, and keep it open.
 *  - `POST /publish` → validate the incoming event, append it to the in-memory
 *    buffer, and broadcast it to every connected client.
 *
 * Tenant isolation is by construction: the DO is addressed by org name in the
 * route + every producer, so a socket here only ever receives its own org's
 * events. The DO never resolves orgs itself — it trusts the address it was
 * reached at and the producer-supplied `orgId`.
 *
 * Hibernation: sockets are accepted via `ctx.acceptWebSocket` and auto ping/pong
 * is enabled, so the DO can evict from memory while idle and the OS keeps the
 * connection alive. The event buffer is in-memory only (best-effort replay) — it
 * is intentionally NOT persisted, because platform events are advisory live
 * signals, not a durable log (the durable record is `agent_runs` / `audit_log`).
 */
export class OrgEventsDO extends DurableObject<Env> {
  private eventBuffer: PlatformEvent[] = [];
  private log = createLogger("org-events-do");

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Auto-respond to pings so hibernated client sockets stay alive without
    // waking the DO. Mirrors the SessionDO client-hub pattern.
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get("upgrade")?.toLowerCase();

    if (upgrade === "websocket") {
      return this.handleClientUpgrade();
    }

    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/publish") {
      return this.handlePublish(request);
    }

    return new Response("Not found", { status: 404 });
  }

  private handleClientUpgrade(): Response {
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // Hibernation-safe accept. The random tag lets us distinguish sockets if we
    // ever need per-socket addressing; "client" is the broadcast group.
    this.ctx.acceptWebSocket(server, ["client", crypto.randomUUID()]);

    // Replay buffered events so a freshly-connected (or reconnected) tab catches
    // up immediately.
    for (const event of this.eventBuffer) {
      try {
        server.send(JSON.stringify(event));
      } catch {
        // a dead socket on replay shouldn't fail the upgrade.
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  private async handlePublish(request: Request): Promise<Response> {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const parsed = platformEventSchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(
        JSON.stringify({ error: "Invalid platform event" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    const event = parsed.data;

    this.eventBuffer.push(event);
    if (this.eventBuffer.length > EVENT_BUFFER_LIMIT) {
      this.eventBuffer.shift();
    }

    const payload = JSON.stringify(event);
    const sockets = this.ctx.getWebSockets("client");
    let delivered = 0;
    for (const ws of sockets) {
      try {
        ws.send(payload);
        delivered += 1;
      } catch {
        // Drop unsendable sockets silently; the runtime reaps closed ones.
      }
    }

    this.log.info("org_event.published", {
      type: event.type,
      clients: delivered,
    });

    return new Response(JSON.stringify({ delivered }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    try {
      ws.close();
    } catch {
      // already closing.
    }
  }

  async webSocketError(_ws: WebSocket, _error: unknown): Promise<void> {
    // Client sockets are read-only consumers; nothing to recover. The runtime
    // removes the socket from getWebSockets() once it's gone.
  }
}
