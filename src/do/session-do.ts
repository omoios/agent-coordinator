import { type Env } from "../env";
import { getPgDb } from "../db/pg/pool";
import { withPgDb } from "../db/pg/client";
import { agentRuns, agentRunEvents, environmentProfile, environmentProfileVersion } from "../db/pg/schema";
import { eq, and, desc } from "drizzle-orm";
import { isRepoEntitled } from "../lib/repo-entitlement";
import { providerUsage } from "../db/pg/app-schema";
import { createSecretRepo, type AccessPrincipal } from "../lib/secret-repo";
import { createAuditLogger, buildSandboxStartedAudit } from "../lib/audit";
import { member } from "../db/pg/auth-schema";
import {
  owner as ownerRole,
  admin as adminRole,
  member as memberRole,
} from "../lib/permissions";
import { SecretError } from "../lib/crypto";
import { stripProviderSecrets } from "../lib/litellm";
import { selectModelGateway } from "../lib/model-gateway";
import {
  resolveInstallationToken,
  type GitHubAppCredentials,
  type TokenResolutionContext,
} from "../lib/github-token-resolver";
import { modalEndpointUrl } from "../lib/modal";
import { generateModalToken } from "../lib/modal-auth";
import { correlationHeaderRecord, type CorrelationContext } from "../lib/correlation";
import { createLogger, type Logger } from "../lib/logger";
import { redactSnippet } from "../lib/redact-snippet";
import { isProductionBlockedDebugAction } from "../lib/debug-action-gate";
import { pushOrgEvent } from "../lib/push-org-event";
import { EventTypes } from "../schemas/platform-event";

import type { DoAgentController } from "../lib/controller/controller-impl";
import { buildControllerRuntime } from "../lib/controller/create-controller";
import {
  createAcpDoRuntime,
  createAcpDoSandboxRuntime,
  type AcpDoRuntime,
} from "../lib/controller/create-acp-do-runtime";
import { CfWsFrameTransport } from "../lib/sandbox/local-bridge/cf-ws-frame-transport";
import { createDoSqlExecutor } from "../lib/controller/do-sql-executor";
import type { SqlExecutor } from "../lib/controller/sql-executor";
import { DoSqliteSessionState } from "../lib/session/do-sqlite-session-state";
import { BridgeSandboxFiles, type BridgeFileChannel } from "../lib/sandbox/bridge-sandbox-files";
import { injectResolvedSecretsIntoSandbox } from "../lib/secrets/inject-secrets";
import type { SandboxHandle } from "../lib/sandbox/provider";
import type { AgentEvent } from "../lib/agent/coding-agent";
import { parseRunContract } from "../contracts/agent-run-contract";
import type { AgentRunContract } from "../contracts/agent-run-contract";


// ── Constants ────────────────────────────────────────────────────────────────
const EXECUTION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
const CONNECTING_TIMEOUT_MS = 30 * 1000; // 30 seconds
const STALE_HEARTBEAT_MS = 60 * 1000; // 1 minute
const MAX_MESSAGES = 1000;

// Capability grants by role, derived from the single RBAC source of truth in
// lib/permissions.ts. Mirrors the ROLE_STATEMENTS map in src/index.ts so the
// DO-side runtime-secret gate matches the route-side requireCapability gates.
const ROLE_STATEMENTS: Record<string, Record<string, readonly string[]>> = {
  owner: ownerRole.statements,
  admin: adminRole.statements,
  member: memberRole.statements,
};

// Reserved system keys that cannot be overridden by user secrets
export const RESERVED_SYSTEM_KEYS = new Set([
  "SANDBOX_ID",
  "CONTROL_PLANE_URL",
  "SANDBOX_AUTH_TOKEN",
  "REPO_OWNER",
  "REPO_NAME",
  "PYTHONUNBUFFERED",
  // Phase 5: environment-profile fields are set only via the verified-profile
  // gate (buildEnvironmentSpawnFields), never user secrets. Reserve them so a
  // same-named tenant secret is dropped here and logged via secrets.repo_override
  // rather than smuggling code-executing setup commands into the sandbox.
  "ENVIRONMENT_SETUP_COMMANDS",
  "ENVIRONMENT_BASE_IMAGE",
  // Internal control-plane preference, not a secret and not a sandbox env var.
  // Persisted as an org-scoped tenant_secret by PUT /api/models/defaults (see
  // MODEL_DEFAULT_SECRET_KEY in src/index.ts). Reserve it so the org-scope row is
  // DROPPED here rather than leaking a literal __MODEL_DEFAULT__ var into every
  // sandbox the org spawns. (No system var supplies it, so it's simply removed.)
  "__MODEL_DEFAULT__",
  // Authenticated run owner, injected at spawn from the session's actor_user_id
  // (prod) / contract.principal.userId (local). RESERVED so a tenant secret can
  // never spoof the run owner — the sandbox/agent NEVER derives userId.
  "RUN_USER_ID",
]);

/**
 * Pure system-var merge (privilege-escalation closure). User secrets are applied
 * first, but any key in RESERVED_SYSTEM_KEYS is dropped from the user set so the
 * system value ALWAYS wins — re-ordering this re-opens a privilege-escalation
 * path (see .opencode/rules/multi-tenant-invariants.md). Returns the merged vars
 * plus the reserved keys a user tried to set (for logging). Exported (with
 * RESERVED_SYSTEM_KEYS) so the invariant can be unit-tested directly, off the DO.
 */
export function mergeSandboxEnvVars(
  userSecrets: Record<string, string>,
  systemVars: Record<string, string>,
): { envVars: Record<string, string>; overriddenKeys: string[] } {
  const envVars: Record<string, string> = {};
  const overriddenKeys: string[] = [];
  for (const [key, value] of Object.entries(userSecrets)) {
    if (!RESERVED_SYSTEM_KEYS.has(key)) {
      envVars[key] = value;
    } else {
      overriddenKeys.push(key);
    }
  }
  for (const [key, value] of Object.entries(systemVars)) {
    envVars[key] = value;
  }
  return { envVars, overriddenKeys };
}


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
  auth_token_hash: string | null;
  modal_sandbox_id: string | null;

}

// ── SessionDO ────────────────────────────────────────────────────────────────
export class SessionDO implements DurableObject {
  private ctx: DurableObjectState;
  private sql: SqlStorage;
  private lastActivity: number;

  private env: Env;

  // In-memory flush telemetry — the observation seam for the run-flush tests,
  // which can't reach Postgres from the Workers pool (RUN_FLUSH_DISABLED=1). Lets
  // a test assert which terminal/reclamation transition actually invoked the
  // durable flush. Resets on DO restart; never authoritative — pure diagnostics.
  private flushAttempts = 0;
  private lastFlushStatus: string | null = null;

  // ── Controller-mode runtime ──────────────────────────────────────────────
  // When SANDBOX_RUNTIME === "controller", the message loop routes through a
  // DoAgentController with in-memory fakes instead of a real Modal sandbox.
  // Prod path is untouched (the flag is absent in production).
  private controllerRuntime: DoAgentController | null = null;
  private disruptionSeams: Set<string> = new Set();
  // DO-SQLite adapter for the SqlExecutor port — configured once from this.sql
  // (Drizzle-style factory) and reused by every consumer needing the DO's
  // private SQLite (the durable SqlEventSink now; SessionState next). Lazily
  // memoized because this.sql is assigned in the constructor body.
  private sqlExecutor: SqlExecutor | null = null;

  // DO-SQLite adapter for the SessionStateLog port — configured once from
  // this.sql, same memoization pattern as sqlExecutor. Reused by the controller
  // for durable session state (status, queue, event log) across hibernation.
  private sessionState: DoSqliteSessionState | null = null;
  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.lastActivity = Date.now();

    this.initSchema();
    // Additive column for DOs created before entitlement landed (initSchema's
    // CREATE TABLE IF NOT EXISTS won't add columns to an existing table, and the
    // DO has no migration runner). Safe to fail if the column already exists.
    try {
      this.sql.exec("ALTER TABLE session ADD COLUMN installation_id INTEGER");
    } catch {
      /* column already present */
    }
    // Attribution columns (T1 durable run record): the human + api-key that
    // initiated the run, threaded from POST /api/sessions → DO /init. Additive
    // for DOs created before T1; the run flush reads them.
    try {
      this.sql.exec("ALTER TABLE session ADD COLUMN actor_user_id TEXT");
    } catch {
      /* column already present */
    }
    try {
      this.sql.exec("ALTER TABLE session ADD COLUMN api_key_id TEXT");
    } catch {
      /* column already present */
    }
    // Scope columns for the generalized secret resolver (Phase 4 follow-up): the
    // run's team + environment, threaded from /init → spawn → getEffectiveSecrets.
    // Additive for DOs created before they landed.
    try {
      this.sql.exec("ALTER TABLE session ADD COLUMN team_id TEXT");
    } catch {
      /* column already present */
    }
    try {
      this.sql.exec("ALTER TABLE session ADD COLUMN environment_profile_id TEXT");
    } catch {
      /* column already present */
    }
    // Run-scoped LiteLLM virtual key (T5). Stored so it can be revoked on
    // stop/cleanup; deliberately NOT selected by getSandboxState so it never
    // leaks via ?action=state. Additive for DOs created before T5.
    try {
      this.sql.exec("ALTER TABLE sandbox_state ADD COLUMN litellm_virtual_key TEXT");
    } catch {
      /* column already present */
    }
    // Persistence-layer ack dedup: a bridge that re-sends a critical event after a
    // missed ack must NOT write a second `events` row. ackId ("<type>:<messageId>")
    // is deterministic per critical event, so a partial-unique index + INSERT OR
    // IGNORE in persistEvent makes the persisted history idempotent. Additive +
    // idempotent for DOs created before ack dedup landed.
    try {
      this.sql.exec("ALTER TABLE events ADD COLUMN ack_id TEXT");
    } catch {
      /* column already present */
    }
    this.sql.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS events_ack_id_uidx ON events (ack_id) WHERE ack_id IS NOT NULL",
    );
    this.initKeepalive();
  }

  // ── Schema ────────────────────────────────────────────────────────────────

  private initSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS session (
        id TEXT PRIMARY KEY,
        session_name TEXT,
        title TEXT,
        repo_owner TEXT,
        repo_name TEXT,
        repo_id TEXT,
        installation_id INTEGER,
        organization_id TEXT,
        actor_user_id TEXT,
        api_key_id TEXT,
        team_id TEXT,
        environment_profile_id TEXT,
        base_branch TEXT DEFAULT 'main',
        branch_name TEXT,
        base_sha TEXT,
        current_sha TEXT,
        opencode_session_id TEXT,
        model TEXT,
        reasoning_effort TEXT,
        status TEXT DEFAULT 'created',
        parent_session_id TEXT,
        spawn_source TEXT,
        spawn_depth INTEGER DEFAULT 0,
        code_server_enabled INTEGER DEFAULT 0,
        total_cost REAL DEFAULT 0,
        sandbox_settings TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond')),
        updated_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        scm_user_id TEXT,
        scm_login TEXT,
        scm_email TEXT,
        scm_name TEXT,
        role TEXT DEFAULT 'member',
        scm_access_token_encrypted TEXT,
        scm_refresh_token_encrypted TEXT,
        ws_auth_token TEXT,
        joined_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT DEFAULT 'web',
        model TEXT,
        reasoning_effort TEXT,
        attachments TEXT,
        callback_context TEXT,
        status TEXT DEFAULT 'pending',
        error_message TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond')),
        started_at INTEGER,
        completed_at INTEGER
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        data TEXT,
        message_id TEXT,
        ack_id TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_run_events (
        run_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        seq INTEGER NOT NULL,
        created_at INTEGER DEFAULT (unixepoch('subsecond')),
        UNIQUE(run_id, seq)
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        url TEXT,
        metadata TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS sandbox_state (
        id TEXT PRIMARY KEY DEFAULT 'default',
        status TEXT NOT NULL DEFAULT 'pending',
        modal_sandbox_id TEXT,
        modal_object_id TEXT,
        snapshot_id TEXT,
        snapshot_image_id TEXT,
        auth_token_hash TEXT,
        git_sync_status TEXT,
        last_heartbeat INTEGER DEFAULT 0,
        last_activity INTEGER DEFAULT 0,
        last_spawn_error TEXT,
        spawn_failure_count INTEGER DEFAULT 0,
        total_cost REAL DEFAULT 0,
        code_server_url TEXT,
        code_server_password TEXT,
        tunnel_urls TEXT,
        ttyd_url TEXT,
        ttyd_token TEXT,
        litellm_virtual_key TEXT,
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
      INSERT OR IGNORE INTO sandbox_state (id, status, last_heartbeat, last_activity)
      VALUES ('default', 'pending', 0, 0)
    `);
  }

  // ── Controller-mode gate ─────────────────────────────────────────────────


  // Controller-mode override (test-only; set via __set_runtime_mode).
  // When true, controller branches activate even without the env flag,
  // so a single test can drive controller mode without affecting the
  // whole vitest pool.
  #forceControllerMode = false;
  // ACP mode (T2): the agent is driven via the REAL ACP stack (AcpClient over the
  // durable transport). Gate/dev uses an in-DO echo router; prod swaps in a real
  // sandbox WS. Flag-gated like controller mode; production path untouched.
  #forceAcpMode = false;
  #acpRuntime?: AcpDoRuntime;
  // The DO-side durable transport over the sandbox WS (acp mode only). Built on the
  // first sandbox connect, `rebind`ed on reconnect, fed from webSocketMessage. When
  // set, the ACP runtime is sandbox-backed; when absent, it falls back to in-DO echo.
  #acpTransport?: CfWsFrameTransport;

  private isControllerMode(): boolean {
    return this.env.SANDBOX_RUNTIME === "controller" || this.#forceControllerMode;
  }

  private isAcpMode(): boolean {
    return this.env.SANDBOX_RUNTIME === "acp" || this.#forceAcpMode;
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
    this.captureCorrelation(request);

    if (request.headers.get("upgrade") === "websocket") {
      return await this.handleWebSocketUpgrade(request);
    }
    return this.handleHttpRequest(request);
  }

  /** Capture inbound trace correlation so outbound Modal calls can join the trace. */
  private captureCorrelation(request: Request): void {
    const sessionId = request.headers.get("x-session-id");
    const sandboxId = request.headers.get("x-sandbox-id");
    if (sessionId) this.sessionId = sessionId;
    if (sandboxId) this.sandboxId = sandboxId;

    const traceId = request.headers.get("x-trace-id");
    if (!traceId) return;
    this.correlation = {
      trace_id: traceId,
      request_id: request.headers.get("x-request-id") ?? "",
      session_id: sessionId ?? undefined,
      sandbox_id: sandboxId ?? undefined,
    };
  }

  /** Build `x-*` correlation headers for an outbound Modal call. */
  private modalCorrelationHeaders(extra: {
    session_id?: string;
    sandbox_id?: string;
  }): Record<string, string> {
    const base: CorrelationContext = this.correlation ?? {
      trace_id: crypto.randomUUID(),
      request_id: "",
    };
    return correlationHeaderRecord({
      ...base,
      ...(extra.session_id ? { session_id: extra.session_id } : {}),
      ...(extra.sandbox_id ? { sandbox_id: extra.sandbox_id } : {}),
    });
  }

  // ── WebSocket upgrade ─────────────────────────────────────────────────────

  private async handleWebSocketUpgrade(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const type = url.searchParams.get("type") ?? "client";
    const wsId = crypto.randomUUID();

    const pair = new WebSocketPair();
    const server = pair[1];

    if (type === "sandbox") {
      const authHeader = request.headers.get("Authorization") ?? "";
      const token = authHeader.replace("Bearer ", "");
      const sandboxId = request.headers.get("X-Sandbox-ID") ?? "";

      const sandbox = this.getSandboxState();

      if (!token || !sandboxId) {
        return new Response(JSON.stringify({ error: "Missing authorization" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }

      const tokenHash = await this.sha256(token);
      if (tokenHash !== sandbox.auth_token_hash) {
        return new Response(JSON.stringify({ error: "Invalid token" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (sandbox.status === "stopped" || sandbox.status === "stale") {
        return new Response(JSON.stringify({ error: "Sandbox terminated" }), {
          status: 410,
          headers: { "Content-Type": "application/json" },
        });
      }

      this.ctx.acceptWebSocket(server, ["sandbox", sandboxId, wsId]);
      this.scheduleAlarm(Date.now() + CONNECTING_TIMEOUT_MS);
      this.sandboxId = sandboxId;
      this.log.info("sandbox.connected", { ws_id: wsId });

      // ACP mode: route this sandbox WS through the durable transport. First
      // connect builds it; a reconnect re-binds the new socket (OD-4 — the DO
      // re-accepts, the sandbox owns reconnect/replay). The ACP runtime is built
      // lazily on the first prompt, so it never races the sandbox's own setup.
      if (this.isAcpMode()) {
        if (this.#acpTransport) {
          this.#acpTransport.rebind(server);
          this.log.info("acp.sandbox.rebind", { ws_id: wsId });
        } else {
          this.#acpTransport = new CfWsFrameTransport(server);
        }
      }

      this.processMessageQueue();
    } else {
      this.ctx.acceptWebSocket(server, ["client", wsId]);
    }

    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private async sha256(input: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(input);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  private readonly CRITICAL_EVENT_TYPES = new Set([
    "execution_complete",
    "error",
    "snapshot_ready",
    "push_complete",
    "push_error",
  ]);

  private pendingAcks = new Map<string, Record<string, unknown>>();

  // Most recent inbound trace correlation, captured from forwarded requests so
  // outbound Modal calls can carry the same trace_id (whole-stack tracing).
  private correlation?: CorrelationContext;

  // Durable identity for structured logs, learned from forwarded headers / state.
  private sessionId?: string;
  private sandboxId?: string;
  private baseLog = createLogger("session-do");

  /** Identity + current-trace context stamped on every structured log line. */
  private traceContext(): Record<string, unknown> {
    const ctx: Record<string, unknown> = {};
    if (this.sessionId) ctx.session_id = this.sessionId;
    if (this.sandboxId) ctx.sandbox_id = this.sandboxId;
    if (this.correlation) {
      ctx.trace_id = this.correlation.trace_id;
      ctx.request_id = this.correlation.request_id;
    }
    return ctx;
  }

  /** Structured logger bound to this session's identity and the active trace. */
  private get log(): Logger {
    return this.baseLog.child(this.traceContext());
  }

  // Outstanding file_put requests waiting for bridge ACK. Keyed by requestId.
  private pendingFileOps = new Map<
    string,
    { resolve: (v: FilePutResult) => void; timer: number }
  >();

  // Outstanding file_get requests waiting for bridge ACK. Keyed by requestId.
  private pendingFileGets = new Map<
    string,
    { resolve: (v: FileGetResult) => void; timer: number }
  >();

  // Outstanding smoke test requests waiting for bridge response.
  private pendingSmokeTests = new Map<
    string,
    { resolve: (v: SmokeTestBridgeResult) => void; timer: ReturnType<typeof setTimeout> }
  >();

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.lastActivity = Date.now();
    const tags = this.ctx.getTags(ws);

    if (tags.includes("sandbox")) {
      // ACP mode: the sandbox speaks ACP over the durable envelope — pump the raw
      // frame into the transport (it dedupes + delivers to the AcpClient). Keep it
      // OFF the legacy custom-protocol path below.
      if (this.isAcpMode() && this.#acpTransport) {
        this.updateSandboxHeartbeat();
        this.#acpTransport.feed(message as string);
        return;
      }

      const event = JSON.parse(message as string) as Record<string, unknown>;

      this.updateSandboxHeartbeat();

      // Bridge → DO ack for a file_put we sent earlier. Resolve the
      // pending HTTP request that's waiting on it.
      if (event.type === "file_put_ack") {
        const requestId = String(event.requestId ?? "");
        const ackPath = typeof event.path === "string" ? event.path : "";
        const pending = this.pendingFileOps.get(requestId);
        if (pending) {
          this.pendingFileOps.delete(requestId);
          clearTimeout(pending.timer);
          if (!event.success && (ackPath.includes("auth.json") || ackPath.includes("credentials.json"))) {
            this.log.info("auth_json.cleanup", {
              path: ackPath,
              reason: "write_failed",
            });
          }
          pending.resolve({
            success: event.success === true,
            error: typeof event.error === "string" ? event.error : undefined,
            bytes: typeof event.bytes === "number" ? event.bytes : undefined,
            path: ackPath,
          });
        }
        return;
      }

      // Bridge → DO ack for a file_get we sent earlier. Resolve the pending read.
      if (event.type === "file_get_ack") {
        const requestId = String(event.requestId ?? "");
        const pending = this.pendingFileGets.get(requestId);
        if (pending) {
          this.pendingFileGets.delete(requestId);
          clearTimeout(pending.timer);
          pending.resolve({
            success: event.success === true,
            content: typeof event.content === "string" ? event.content : null,
            error: typeof event.error === "string" ? event.error : undefined,
          });
        }
        return;
      }

      await this.processSandboxEvent(event, ws);
    } else {
      const data = JSON.parse(message as string);

      switch (data.type) {
        case "ping":
          ws.send(JSON.stringify({ type: "pong" }));
          break;
        case "subscribe":
          if (data.participant_id && data.client_id) {
            this.sql.exec(
              "INSERT OR REPLACE INTO ws_client_mapping (ws_id, participant_id, client_id) VALUES (?, ?, ?)",
              this.extractWsId(tags),
              data.participant_id,
              data.client_id,
            );
          }
          break;
        case "start": {
          // Client requests sandbox spawning
          // The session config is passed via the session DB row — no extra payload needed
          ws.send(JSON.stringify({ type: "status", status: "spawning" }));
          // Fire and forget — don't await so WS handler returns immediately
          this.spawnSandbox(this.env).catch((err) => {
            this.log.error("sandbox.spawn.error", { error: err });
            ws.send(JSON.stringify({ type: "error", error: String(err) }));
          });
          break;
        }
        case "prompt": {
          const content = String(data.content || "");
          const authorId = String(data.author_id || "ws-client");
          if (!content) {
            ws.send(JSON.stringify({ type: "error", error: "content is required" }));
            break;
          }
          const msgId = crypto.randomUUID();
          this.sql.exec(
            "INSERT INTO messages (id, author_id, content) VALUES (?, ?, ?)",
            msgId,
            authorId,
            content,
          );
          this.log.info("message.enqueue", { message_id: msgId, author_id: authorId, source: "ws" });
          this.persistEvent({
            type: "user_message",
            messageId: msgId,
            authorId,
            content,
          });
          this.broadcastToClients({
            type: "prompt_queued",
            messageId: msgId,
            position: 0,
          });
          ws.send(JSON.stringify({ type: "prompt_created", messageId: msgId }));
          this.processMessageQueue();
          break;
        }
        default:
          break;
      }
    }
  }

  private async processSandboxEvent(
    event: Record<string, unknown>,
    ws: WebSocket,
  ): Promise<void> {
    const eventType = String(event.type || "unknown");
    const isCritical = this.CRITICAL_EVENT_TYPES.has(eventType);
    const messageId = event.messageId as string | undefined;

    if (isCritical && messageId && !event.ackId) {
      event.ackId = `${eventType}:${messageId}`;
    }

    this.persistEvent(event);

    // Wrap bridge-originated events so clients can distinguish them from DO control messages
    this.broadcastToClients({ type: "sandbox_event", event: event });

    if (isCritical && event.ackId) {
      this.pendingAcks.set(event.ackId as string, event);
      ws.send(JSON.stringify({ type: "ack", ackId: event.ackId }));
    }

    switch (eventType) {
      case "heartbeat":
        break;

      case "ready":
        // The sandbox is up and its bridge can service file commands. Deliver the
        // run's effective secrets as a dotenv file on the fly (control-plane ->
        // sandbox HOST), so git/shell/tools can source them. Best-effort and
        // capability-gated; never blocks the ready path. Legacy-bridge path only
        // (ACP events short-circuit before this switch).
        this.ctx.waitUntil(this.injectSecretsOnReady());
        break;

      case "token":
        // Assistant text delta — already persisted + broadcast above
        break;

      case "reasoning":
        // Chain-of-thought delta from the bridge (message.part.delta →
        // "reasoning"). Handled identically to "token": the generic
        // persistEvent + broadcastToClients above forward it to clients.
        // Explicit case kept in parity with the bridge wire contract
        // (see packages/sandbox-runtime/.../bridge.py and its DEVIATIONS.md).
        break;

      case "tool_call": {
        // Tool execution — already persisted + broadcast above
        break;
      }

      case "tool_result":
        // Tool result — already persisted + broadcast above
        break;

      case "step_finish":
        this.addSessionCost(event);
        this.log.info("prompt.run", {
          message_id: (event.messageId as string) ?? null,
          cost: event.cost ?? 0,
          provider: (event.provider as string) ?? null,
          model: (event.model as string) ?? null,
        });
        this.recordProviderUsage(event);
        break;

      case "artifact": {
        const artifactId = crypto.randomUUID();
        this.sql.exec(
          "INSERT INTO artifacts (id, type, url, metadata) VALUES (?, ?, ?, ?)",
          artifactId,
          String(event.artifact_type || "unknown"),
          String(event.url || ""),
          event.metadata ? JSON.stringify(event.metadata) : null,
        );
        break;
      }

      case "push_complete": {
        // A pushed PR is a durable, queryable artifact. push_complete is a
        // critical event (the bridge re-sends until acked), so key the row on the
        // deterministic ackId and INSERT OR IGNORE — a re-send collapses to the
        // same row, mirroring the events_ack_id_uidx dedup.
        const prUrl = typeof event.prUrl === "string" ? event.prUrl : "";
        if (prUrl) {
          const artifactId =
            (event.ackId as string | undefined) ??
            `push_complete:${String(event.messageId ?? crypto.randomUUID())}`;
          this.sql.exec(
            "INSERT OR IGNORE INTO artifacts (id, type, url, metadata) VALUES (?, ?, ?, ?)",
            artifactId,
            "pull_request",
            prUrl,
            event.branchName ? JSON.stringify({ branchName: event.branchName }) : null,
          );
        }
        break;
      }

      case "snapshot_ready":
        // Store snapshot info
        this.sql.exec(
          "UPDATE sandbox_state SET snapshot_id = ? WHERE id = 'default'",
          String(event.opencodeSessionId || ""),
        );
        break;

      case "execution_complete": {
        const execSuccess = event.success !== false;
        this.log.info("execution.complete", {
          message_id: (event.messageId as string) ?? null,
          success: execSuccess,
        });
        if (!execSuccess) {
          this.log.warn("prompt.provider_error", {
            message_id: (event.messageId as string) ?? null,
            error: (event.error as string) ?? "execution failed",
          });
        }
        this.clearProcessingMessage();
        // Broadcast that processing is complete so connected clients know
        this.broadcastToClients({
          type: "processing_status",
          isProcessing: false,
          messageId: event.messageId as string || null,
        });
        this.reconcileSessionStatusAfterExecution(execSuccess);
        this.scheduleInactivityCheck();
        // Durable run snapshot on a terminal transition. waitUntil keeps the DO
        // alive until the flush settles without blocking the event ack/broadcast.
        this.ctx.waitUntil(
          this.flushRunToPostgres(execSuccess ? "completed" : "failed"),
        );
        // Live platform event so other tabs/clients see the terminal status
        // without polling. Fire-and-forget; never blocks the ack/broadcast.
        this.ctx.waitUntil(
          this.pushRunStatusChanged(execSuccess ? "completed" : "failed", {
            messageId: (event.messageId as string) ?? null,
          }),
        );
        break;
      }

      case "ack":
        this.handleAck(event);
        break;

      case "smoke_test":
        this.log.info("smoke_test.run", {
          message_id: (event.messageId as string) ?? null,
          result: (event.result as string) ?? "unknown",
        });
        this.handleSmokeTestResult(event);
        break;

      default:
        break;
    }
  }

  private persistEvent(event: Record<string, unknown>): void {
    const id = crypto.randomUUID();
    const eventType = String(event.type || "unknown");
    const messageId = event.messageId as string | null;
    // ackId is set on critical events in processSandboxEvent; null otherwise.
    // OR IGNORE + the partial-unique events_ack_id_uidx index dedups a re-sent
    // critical event (same ackId) to a single persisted row. Non-critical events
    // (ack_id NULL) are never constrained, so they always persist.
    const ackId = (event.ackId as string | undefined) ?? null;

    this.sql.exec(
      "INSERT OR IGNORE INTO events (id, type, data, message_id, ack_id) VALUES (?, ?, ?, ?, ?)",
      id,
      eventType,
      JSON.stringify(event),
      messageId,
      ackId,
    );
  }

  /**
   * Fatal-error report from the in-sandbox supervisor (the previously-dead
   * POST /sandbox/:id/error path, now /api/sessions/:id/sandbox-error). Sandbox-
   * authenticated via the bridge token hash. Persists + broadcasts the error so
   * a supervisor-level failure surfaces to the client instead of being lost.
   * Lifecycle status is left to the WS-close / alarm watchdog.
   */
  private async handleSandboxError(request: Request): Promise<Response> {
    const token = (request.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const sandbox = this.getSandboxState();
    if (!token || (await this.sha256(token)) !== sandbox.auth_token_hash) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    const body = await request
      .json<{ error?: string; fatal?: boolean }>()
      .catch(() => ({}) as { error?: string; fatal?: boolean });
    const message =
      typeof body.error === "string" ? body.error : "unknown sandbox error";
    const fatal = body.fatal === true;
    this.persistEvent({ type: "error", error: message, fatal, source: "supervisor" });
    this.broadcastToClients({
      type: "sandbox_event",
      event: { type: "error", error: message, fatal, source: "supervisor" },
    });
    this.log.error("sandbox.fatal_reported", { error: message, fatal });
    return new Response(JSON.stringify({ recorded: true }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  private handleAck(event: Record<string, unknown>): void {
    const ackId = event.ackId as string | undefined;
    if (ackId) {
      this.pendingAcks.delete(ackId);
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

      // ACP mode: a drop is transient by contract — the sandbox re-dials and the
      // DO re-accepts (rebind). Notify the durable transport (it keeps the ACP
      // stream open across the gap) and do NOT mark the sandbox stopped. A truly
      // dead sandbox is reaped by the heartbeat-stale / inactivity alarms.
      if (this.isAcpMode() && this.#acpTransport) {
        // Pass the closing socket: if the sandbox already re-dialed (rebind landed
        // first), this close is for the OLD socket and must be ignored.
        this.#acpTransport.notifyClose(code, ws);
        return;
      }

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

    // 4. Inactivity → snapshot if sandbox is alive, else cleanup
    if (now - this.lastActivity > INACTIVITY_MS) {
      const sbState = this.getSandboxState();
      if (sbState.status === "ready" || sbState.status === "running") {
        const sandboxSockets = this.ctx.getWebSockets("sandbox");
        for (const ws of sandboxSockets) {
          try {
            ws.send(JSON.stringify({ type: "snapshot" }));
          } catch { /* ignore */ }
        }
        this.sql.exec(
          "UPDATE sandbox_state SET status = 'snapshotting' WHERE id = 'default'",
        );
      } else if (!this.isProcessing()) {
        // Durable run event-sink: the inactivity watchdog is the ONLY path that
        // reclaims a run that never reached a clean terminal transition (the
        // sandbox died/went stale, no execution_complete / stop / delete ever
        // fired). Without a flush here the run's metadata + event log die in DO
        // SQLite when this DO is reclaimed and are never queryable — defeating
        // "survives DO reclamation". Flush BEFORE cleanupOldMessages, which
        // prunes the in-DO history. waitUntil keeps the DO alive until the flush
        // settles; the flush is idempotent and best-effort (no-ops without
        // Hyperdrive / when there is no session row).
        this.ctx.waitUntil(this.flushRunToPostgres("reclaimed"));
        this.cleanupOldMessages();
      }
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
      const action = url.searchParams.get("action");

      // Test/debug-only `__`-prefixed actions are hard-gated to local/dev. The
      // /ws routes forward the raw query string to this DO, so without this gate
      // an authenticated tenant could reach __init (and rewrite their session's
      // organization_id + auth_token_hash) in production.
      if (isProductionBlockedDebugAction(action, this.env)) {
        return new Response("Not found", { status: 404 });
      }

      switch (request.method) {
        case "GET": {
          if (segments.length === 1 && segments[0] === "messages") {
            return this.listMessages();
          }
          if (segments.length === 2 && segments[0] === "messages") {
            return this.getMessage(segments[1]);
          }
          if (segments.length === 3 && segments[0] === "messages" && segments[2] === "events") {
            return this.getMessageEvents(segments[1]);
          }
          if (segments.length === 1 && segments[0] === "artifacts") {
            return this.listArtifacts();
          }
          if (action === "state") {
            return this.getSandboxStateJson();
          }
          if (segments.length === 1 && segments[0] === "files") {
            return this.handleFileGet(request);
          }
          return new Response("Not found", { status: 404 });
        }
        case "POST": {
          // Check action-based routes first (test/debug endpoints)
          if (action === "state") {
            return this.getSandboxStateJson();
          }
          if (action === "__init") {
            return this.handleInit(request);
          }
          if (action === "__trigger_alarm") {
            // Optional `idle_ms` backdates lastActivity in the SAME request,
            // right before alarm() — fetch() resets lastActivity on entry, so a
            // separate request can't drive the inactivity branch. Lets a test
            // exercise the inactivity-reclamation flush path deterministically.
            const idleMs = Number(url.searchParams.get("idle_ms"));
            if (Number.isFinite(idleMs) && idleMs > 0) {
              this.lastActivity = Date.now() - idleMs;
            }
            await this.alarm();
            return new Response(JSON.stringify({ success: true }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__set_processing_time") {
            const body = await request.json<{
              message_id?: string;
              started_at?: number;
            }>();
            if (body.message_id && body.started_at !== undefined) {
              // Set both status='processing' and started_at so the alarm
              // watchdog can detect the timeout
              this.sql.exec(
                "UPDATE messages SET status = 'processing', started_at = ? WHERE id = ?",
                body.started_at,
                body.message_id,
              );
            }
            return new Response(JSON.stringify({ success: true }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__set_sandbox_status") {
            // Dev/test-only (hard-gated to local). Forces the sandbox lifecycle
            // status so a test can put the DO in the "sandbox not alive" state
            // the inactivity-reclamation branch requires.
            const body = await request
              .json<{ status?: string }>()
              .catch(() => ({}) as { status?: string });
            if (typeof body.status === "string") {
              this.sql.exec(
                "UPDATE sandbox_state SET status = ? WHERE id = 'default'",
                body.status,
              );
            }
            return new Response(JSON.stringify({ success: true }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__set_sandbox_state") {
            // Dev/test-only (hard-gated to local). Sets the sandbox lifecycle
            // status AND last_activity together. The connecting→failed watchdog
            // branch (alarm: status==='connecting' && now-last_activity >
            // CONNECTING_TIMEOUT_MS) needs a stale last_activity, which
            // __set_sandbox_status alone cannot produce.
            const body = await request
              .json<{ status?: string; last_activity?: number }>()
              .catch(() => ({}) as { status?: string; last_activity?: number });
            if (typeof body.status === "string") {
              this.sql.exec(
                "UPDATE sandbox_state SET status = ? WHERE id = 'default'",
                body.status,
              );
            }
            if (typeof body.last_activity === "number") {
              this.sql.exec(
                "UPDATE sandbox_state SET last_activity = ? WHERE id = 'default'",
                body.last_activity,
              );
            }
            return new Response(JSON.stringify({ success: true }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__litellm_key") {
            // Dev/test-only (hard-gated to local). Seeds (when `key` is given) and
            // reads back the run-scoped LiteLLM virtual key column, so a test can
            // prove revokeModelKey() clears it on teardown without exposing the
            // secret through any client-facing surface.
            const body = await request
              .json<{ key?: string }>()
              .catch(() => ({}) as { key?: string });
            if (typeof body.key === "string") {
              this.sql.exec(
                "UPDATE sandbox_state SET litellm_virtual_key = ? WHERE id = 'default'",
                body.key,
              );
            }
            const keyRow = [
              ...this.sql.exec(
                "SELECT litellm_virtual_key FROM sandbox_state WHERE id = 'default'",
              ),
            ][0];
            return new Response(
              JSON.stringify({ litellm_virtual_key: keyRow?.litellm_virtual_key ?? null }),
              { headers: { "Content-Type": "application/json" } },
            );
          }
          if (action === "__flush_preview") {
            // Dev/test-only (hard-gated to local by the check at the top of this
            // method). Returns the exact run record buildRunRecord would flush,
            // WITHOUT touching Postgres — the observation seam for the run-flush
            // unit test, which can't reach pg0 from the Workers pool.
            const status = url.searchParams.get("status") ?? "completed";
            const record = this.buildRunRecord(status);
            if (!record) {
              return new Response(JSON.stringify({ error: "no session to snapshot" }), {
                status: 404,
                headers: { "Content-Type": "application/json" },
              });
            }
            return new Response(JSON.stringify(record), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__flush_stats") {
            // Dev/test-only (hard-gated to local). Exposes the in-memory flush
            // telemetry so a test can assert that a given transition (e.g. the
            // inactivity-reclamation path) actually invoked the durable flush,
            // even though the Postgres write itself no-ops under RUN_FLUSH_DISABLED.
            return new Response(
              JSON.stringify({
                flushAttempts: this.flushAttempts,
                lastFlushStatus: this.lastFlushStatus,
              }),
              { headers: { "Content-Type": "application/json" } },
            );
          }
          if (action === "__spawn_config_preview") {
            // Dev/test-only (hard-gated to local). Returns the environment fields
            // buildEnvironmentSpawnFields derives for a given profile row WITHOUT
            // touching Postgres — the observation seam for the Phase 5 unit test,
            // which can't reach Hyperdrive from the Workers pool. The verified-only
            // gate is the pure mapping itself, so this faithfully exercises it.
            const profile = await request
              .json<{
                validationStatus?: string | null;
                baseImage?: string | null;
                setupCommands?: string | null;
              } | null>()
              .catch(() => null);
            const fields = this.buildEnvironmentSpawnFields(profile);
            return new Response(JSON.stringify(fields), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__merged_env") {
            // Dev/test-only (hard-gated to local). Returns the exact `user_env_vars`
            // map a spawn would hand the sandbox: the REAL tenant-secret resolve +
            // REAL reserved-key merge (resolveEffectiveTenantSecrets +
            // buildSandboxEnvVars), WITHOUT spawning or minting a model key. The
            // observation seam proving a front-end secret change reaches the sandbox
            // env, and that reserved keys (e.g. RUN_USER_ID) can't be shadowed.
            // modelEnv is omitted here (no gateway mint); the gateway creds are
            // proven separately by revoke-model-key.test.ts.
            const mergedSession = this.getSession();
            if (!mergedSession) {
              return new Response(JSON.stringify({ error: "no session" }), {
                status: 404,
                headers: { "Content-Type": "application/json" },
              });
            }
            const { secrets: mergedSecrets, canUseRuntime: mergedCanUse } =
              await this.resolveEffectiveTenantSecrets(this.env, mergedSession);
            const mergedUserEnv = this.buildSandboxEnvVars(
              mergedSecrets,
              this.buildAuthoritativeSandboxEnv(mergedSession, {}),
            );
            return new Response(
              JSON.stringify({ user_env_vars: mergedUserEnv, can_use_runtime: mergedCanUse }),
              { headers: { "Content-Type": "application/json" } },
            );
          }
          if (action === "__set_disruption") {
            // Dev/test-only (hard-gated to local). Records which seams
            // the controller-mode factory should wrap with Disrupting*
            // wrappers. Parse a JSON body like:
            //   { seams: ["provider.create", "sink.append"] }
            const body = await request
              .json<{ seams?: string[] }>()
              .catch(() => ({}) as { seams?: string[] });
            if (Array.isArray(body.seams)) {
              this.disruptionSeams = new Set(body.seams);
            } else {
              this.disruptionSeams = new Set();
            }
            return new Response(JSON.stringify({ success: true, seams: [...this.disruptionSeams] }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__set_runtime_mode") {
            // Dev/test-only (hard-gated to local). Toggles controller mode
            // at the DO level so a single test can drive the controller
            // path without setting SANDBOX_RUNTIME globally in vitest bindings.
            const body = await request
              .json<{ mode?: string }>()
              .catch(() => ({}) as { mode?: string });
            this.#forceControllerMode = body.mode === "controller";
            this.#forceAcpMode = body.mode === "acp";
            return new Response(JSON.stringify({
              success: true,
              mode: this.#forceAcpMode ? "acp" : this.#forceControllerMode ? "controller" : "modal",
            }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (action === "__controller_events") {
            // Dev/test-only (hard-gated to local). Reads back BOTH event stores
            // so a test can prove controller events persist durably in
            // agent_run_events (the S2 EventSink rung, written via the DO
            // SqlExecutor) AND still land in the legacy `events` table (the
            // source buildRunRecord flushes to PG and getMessageEvents serves).
            // Exercises the DO SqlExecutor read path against real DO SQLite.
            const durable = [
              ...this.sql.exec(
                "SELECT run_id, type, seq FROM agent_run_events ORDER BY seq ASC",
              ),
            ].map((r) => ({
              runId: String(r.run_id),
              type: String(r.type),
              seq: Number(r.seq),
            }));
            const maxRow = [
              ...this.sql.exec("SELECT max(seq) as maxSeq FROM agent_run_events"),
            ][0];
            const legacyTypes = [
              ...this.sql.exec(
                "SELECT type FROM events ORDER BY created_at ASC, rowid ASC",
              ),
            ].map((r) => String(r.type));
            return new Response(
              JSON.stringify({
                durable,
                durableMaxSeq: maxRow?.maxSeq != null ? Number(maxRow.maxSeq) : -1,
                legacyTypes,
              }),
              { headers: { "Content-Type": "application/json" } },
            );
          }
          if (action === "__session_state_test") {
            // Dev/test-only (hard-gated to local). Exercises the
            // DoSqliteSessionState adapter through its full contract surface
            // and returns the results so the conformance test can assert on
            // them without embedding test logic in the DO.
            const state = this.sessionState ?? new DoSqliteSessionState(
              this.sqlExecutor ?? createDoSqlExecutor(this.sql),
            );
            const body = await request.json<{
              op: string;
              tenantId?: string;
              type?: string;
              data?: Record<string, unknown>;
              cursor?: number;
              prompt?: string;
              status?: string;
            }>();

            let result: unknown;
            switch (body.op) {
              case "append": {
                if (!body.tenantId || !body.type)
                  return new Response('{"error":"tenantId + type required"}', { status: 400 });
                result = await state.append(body.tenantId, {
                  type: body.type,
                  data: body.data ?? {},
                });
                break;
              }
              case "readSince": {
                if (!body.tenantId || body.cursor == null)
                  return new Response('{"error":"tenantId + cursor required"}', { status: 400 });
                result = await state.readSince(body.tenantId, body.cursor);
                break;
              }
              case "enqueue": {
                if (!body.tenantId || !body.prompt)
                  return new Response('{"error":"tenantId + prompt required"}', { status: 400 });
                await state.enqueue(body.tenantId, body.prompt);
                result = null;
                break;
              }
              case "queueDepth": {
                if (!body.tenantId)
                  return new Response('{"error":"tenantId required"}', { status: 400 });
                result = await state.queueDepth(body.tenantId);
                break;
              }
              case "updateStatus": {
                if (!body.tenantId || !body.status)
                  return new Response('{"error":"tenantId + status required"}', { status: 400 });
                await state.updateStatus(
                  body.tenantId,
                  body.status as "active" | "spawning" | "running" | "stopped" | "failed",
                );
                result = null;
                break;
              }
              case "status": {
                if (!body.tenantId)
                  return new Response('{"error":"tenantId required"}', { status: 400 });
                result = await state.status(body.tenantId);
                break;
              }
              default:
                return new Response(`{"error":"unknown op: ${body.op}"}`, { status: 400 });
            }

            return new Response(
              JSON.stringify({ result }),
              { headers: { "Content-Type": "application/json" } },
            );
          }
          // Standard POST routes (only if no action param matched above)
          if (segments.length === 1 && segments[0] === "messages") {
            const body = await request.json<{
              author_id: string;
              content: string;
            }>();
            return this.createMessage(body);
          }
          if (segments.length === 1 && segments[0] === "stop") {
            return this.stopExecution();
          }
          if (segments.length === 1 && segments[0] === "flush") {
            // Final durable snapshot before the session is deleted. The Worker
            // forwards this (best-effort) so a run captured at delete time is
            // still queryable. Idempotent with the terminal-transition flushes.
            await this.flushRunToPostgres("deleted");
            // Session is going away — revoke the run-scoped model key now rather
            // than waiting for the inactivity teardown.
            await this.revokeModelKey();
            return new Response(JSON.stringify({ flushed: true }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          if (segments.length === 1 && segments[0] === "files") {
            return this.handleFilePut(request);
          }
          if (segments.length === 1 && segments[0] === "init") {
            return this.handleSessionInit(request);
          }
          if (segments.length === 1 && segments[0] === "start") {
            return this.handleStart();
          }
          if (segments.length === 1 && segments[0] === "sandbox-error") {
            return this.handleSandboxError(request);
          }
          if (segments.length === 1 && segments[0] === "smoke-test") {
            return this.handleSmokeTest(request);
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

  private async listArtifacts(): Promise<Response> {
    const rows = [
      ...this.sql.exec(
        "SELECT id, type, url, metadata, created_at FROM artifacts ORDER BY created_at ASC",
      ),
    ];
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

  // ── Lifecycle helpers ─────────────────────────────────────────────────────

  private addSessionCost(event: Record<string, unknown>): void {
    const cost = event.cost as number | undefined;
    if (cost !== undefined && cost > 0) {
      this.sql.exec(
        "UPDATE sandbox_state SET total_cost = COALESCE(total_cost, 0) + ? WHERE id = 'default'",
        cost,
      );
    }
  }

  /** Non-blocking provider usage record. Persists cost data from step_finish. */
  private recordProviderUsage(event: Record<string, unknown>): void {
    const cost = event.cost as number | undefined;
    if (cost === undefined || cost <= 0) return;

    const session = this.getSession();
    if (!session) return;

    this.log.info("cost.provider_recorded", {
      organization_id: session.organization_id,
      session_id: session.id,
      sandbox_id: this.sandboxId ?? null,
      provider: (event.provider as string) ?? null,
      model: (event.model as string) ?? null,
      amount: cost,
      message_id: (event.messageId as string) ?? null,
    });

    try {
      const db = getPgDb(this.env.HYPERDRIVE?.connectionString ?? "");
      void db.insert(providerUsage).values({
        id: crypto.randomUUID(),
        organizationId: session.organization_id,
        sessionId: session.id,
        sandboxId: this.sandboxId ?? null,
        provider: (event.provider as string) ?? "unknown",
        model: (event.model as string) ?? "unknown",
        amount: cost,
        messageId: (event.messageId as string) ?? null,
      }).catch(() => {});
    } catch {
      // Non-blocking — never let cost persistence fail the prompt path
    }
  }

  // ── Durable run record (T1) ────────────────────────────────────────────────
  // The per-DO SQLite is authoritative-but-ephemeral: when the DO hibernates or
  // is reclaimed the run's metadata + event log are gone. On every terminal
  // transition we snapshot a run row + its events into Postgres so they survive
  // and become queryable per tenant. Run == session (1:1) — see the ADR in
  // src/db/pg/schema.ts.
  /**
   * Build the durable run record from the DO's authoritative SQLite state.
   * Pure read — no Postgres, no mutation — so it is unit-testable and reused by
   * the flush. Returns null when there is no session row to snapshot.
   */
  private buildRunRecord(status: string): {
    run: typeof agentRuns.$inferInsert;
    events: (typeof agentRunEvents.$inferInsert)[];
  } | null {
    const session = this.getSession();
    if (!session) return null;

    const meta = [
      ...this.sql.exec(
        "SELECT actor_user_id, api_key_id, created_at, base_branch FROM session WHERE id = ?",
        session.id,
      ),
    ][0];

    const costRow = [
      ...this.sql.exec("SELECT total_cost FROM sandbox_state WHERE id = 'default'"),
    ][0];
    const modelSpendUsd =
      costRow && costRow.total_cost != null ? Number(costRow.total_cost) : 0;

    // created_at is unixepoch('subsecond') — seconds with a fractional part.
    const createdAtSec =
      meta && meta.created_at != null ? Number(meta.created_at) : Date.now() / 1000;
    const nowMs = Date.now();
    const runtimeMs = Math.max(0, Math.round(nowMs - createdAtSec * 1000));

    const eventRows = [
      ...this.sql.exec(
        "SELECT type, data, created_at FROM events ORDER BY created_at ASC, rowid ASC",
      ),
    ];

    // Best-effort enrichment from the event stream: a PR url and a tests status
    // if the run produced them. Both are real fields off the wire — never
    // fabricated — and stay null when absent.
    let prUrl: string | null = null;
    let testsStatus: string | null = null;
    for (const row of eventRows) {
      const raw = typeof row.data === "string" ? row.data : null;
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const candidate = parsed.prUrl ?? parsed.pr_url;
        if (typeof candidate === "string" && candidate.length > 0) prUrl = candidate;
        if (parsed.type === "smoke_test" && typeof parsed.result === "string") {
          testsStatus = parsed.result;
        }
      } catch {
        /* non-JSON event payload — skip enrichment for this row */
      }
    }

    const tenantId = session.organization_id || "";
    const run: typeof agentRuns.$inferInsert = {
      runId: session.id,
      tenantId,
      repoOwner: session.repo_owner || null,
      repoName: session.repo_name || null,
      baseBranch: meta && meta.base_branch ? String(meta.base_branch) : session.base_branch,
      actorUserId: meta && meta.actor_user_id ? String(meta.actor_user_id) : null,
      apiKeyId: meta && meta.api_key_id ? String(meta.api_key_id) : null,
      status,
      prUrl,
      testsStatus,
      runtimeMs,
      modelSpendUsd,
      sandboxProvider: "modal",
      traceId: this.correlation?.trace_id ?? null,
      createdAt: new Date(Math.round(createdAtSec * 1000)),
      updatedAt: new Date(nowMs),
    };

    const events: (typeof agentRunEvents.$inferInsert)[] = eventRows.map((row, i) => ({
      runId: session.id,
      tenantId,
      type: String(row.type),
      data: typeof row.data === "string" ? row.data : null,
      seq: i,
      createdAt:
        row.created_at != null ? new Date(Math.round(Number(row.created_at) * 1000)) : new Date(nowMs),
    }));

    return { run, events };
  }

  /**
   * Snapshot the run + its events into Postgres. Best-effort and non-blocking:
   * any failure (no Hyperdrive binding, connection error, partial DO state) is
   * logged and swallowed so it can NEVER block or fail the live run. Idempotent
   * — re-flushing the same run upserts the row and replaces its events.
   */
  private async flushRunToPostgres(status: string): Promise<void> {
    try {
      // Telemetry seam (see field decls): record the transition that drove this
      // flush only when there is a session to snapshot, so the count reflects
      // real durability attempts — not no-op flushes on empty DOs.
      if (this.getSession()) {
        this.flushAttempts += 1;
        this.lastFlushStatus = status;
      }
      // Ops/test kill-switch: when set, skip the Postgres write entirely (the
      // run already happened — durability is best-effort). Set in the vitest
      // pool so the suite never opens real pg connections (per-flush connection
      // churn against the locally-emulated Hyperdrive exhausts ephemeral ports
      // and destabilizes the runtime); the real write is verified via acdev.
      if (this.env.RUN_FLUSH_DISABLED === "1") return;
      const connectionString = this.env.HYPERDRIVE?.connectionString;
      if (!connectionString) {
        // No Postgres configured (e.g. pre-PG deploy) — skip.
        return;
      }
      const record = this.buildRunRecord(status);
      if (!record) return;
      const { run, events } = record;

      await withPgDb(connectionString, async (db) => {
        await db.transaction(async (tx) => {
          await tx
            .insert(agentRuns)
            .values(run)
            .onConflictDoUpdate({
              target: agentRuns.runId,
              set: {
                tenantId: run.tenantId,
                repoOwner: run.repoOwner,
                repoName: run.repoName,
                baseBranch: run.baseBranch,
                actorUserId: run.actorUserId,
                apiKeyId: run.apiKeyId,
                status: run.status,
                prUrl: run.prUrl,
                testsStatus: run.testsStatus,
                runtimeMs: run.runtimeMs,
                modelSpendUsd: run.modelSpendUsd,
                sandboxProvider: run.sandboxProvider,
                traceId: run.traceId,
                updatedAt: run.updatedAt,
              },
            });
          // Replace the event log so re-flushes don't duplicate rows.
          await tx.delete(agentRunEvents).where(eq(agentRunEvents.runId, run.runId));
          if (events.length > 0) {
            await tx.insert(agentRunEvents).values(events);
          }
        });
      });

      this.log.info("run.flushed", {
        run_id: run.runId,
        status,
        events: events.length,
        model_spend_usd: run.modelSpendUsd,
      });
    } catch (err) {
      // Never propagate — the run already happened; durability is best-effort.
      this.log.error("run.flush.error", {
        status,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Push a `run.status_changed` platform event to the org's OrgEventsDO on a
   * terminal run transition. Best-effort: the run already happened, so this
   * never blocks or fails the execution path. No-ops when ORG_EVENTS is unbound.
   */
  private async pushRunStatusChanged(
    status: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const session = this.getSession();
    const organizationId = session?.organization_id;
    if (!organizationId) return;
    await pushOrgEvent(this.env, {
      type: EventTypes.RunStatusChanged,
      orgId: organizationId,
      data: {
        sessionId: session?.id ?? null,
        runId: session?.id ?? null,
        status,
        ...extra,
      },
      timestamp: new Date().toISOString(),
    });
  }

  private async notifyToolCall(event: Record<string, unknown>): Promise<void> {
    // Placeholder for external webhook notification (Slack/Linear).
    // In a future iteration, this would POST to a configurable callback URL.
    const toolName = String(event.tool || "unknown");
    const callId = String(event.callId || "unknown");
  }

  private reconcileSessionStatusAfterExecution(success: boolean): void {
    const stmt = this.sql.exec(
      "SELECT COUNT(*) as cnt FROM messages WHERE status = 'pending'",
    );
    const row = [...stmt][0];
    const hasPending = row && Number(row.cnt) > 0;

    if (hasPending) {
      // More messages queued — processMessageQueue() called from clearProcessingMessage will dispatch
      return;
    }

    if (!success) {
      this.sql.exec(
        "UPDATE sandbox_state SET status = 'failed' WHERE id = 'default'",
      );
      this.broadcastToClients({ type: "sandbox_status", status: "failed" });
    } else {
      this.sql.exec(
        "UPDATE sandbox_state SET status = 'ready' WHERE id = 'default'",
      );
    }
  }

  private scheduleInactivityCheck(): void {
    const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
    this.scheduleAlarm(Date.now() + INACTIVITY_MS);
  }

  private async getMessageEvents(messageId: string): Promise<Response> {
    const stmt = this.sql.exec(
      "SELECT id, type, data, created_at FROM events WHERE message_id = ? ORDER BY created_at ASC, rowid ASC",
      messageId,
    );
    const rows = [...stmt];
    const events = rows.map((r) => ({
      id: String(r.id),
      type: String(r.type),
      data: r.data ? JSON.parse(String(r.data)) : null,
      created_at: Number(r.created_at),
    }));
    return new Response(JSON.stringify(events), {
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
    this.log.info("message.enqueue", { message_id: id, author_id: body.author_id, source: "http" });

    this.cleanupOldMessages();

    const stmt = this.sql.exec(
      "SELECT id, author_id, content, status, started_at, error_message, created_at FROM messages WHERE id = ?",
      id,
    );
    const row = [...stmt][0];

    // NEW: Insert user_message event for the event stream
    this.persistEvent({
      type: "user_message",
      messageId: id,
      authorId: body.author_id,
      content: body.content,
    });

    // NEW: Broadcast that a new prompt is queued
    this.broadcastToClients({
      type: "prompt_queued",
      messageId: id,
      position: 0,
    });

    this.processMessageQueue();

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
      "UPDATE messages SET status = 'completed', completed_at = unixepoch('subsecond') WHERE status = 'processing'",
    );
    // After clearing, try to dispatch the next pending message (FIFO drain)
    this.processMessageQueue();
  }


  // ── Controller-mode runtime ──────────────────────────────────────────────

  /**
   * Build a DoAgentController wired to in-memory fakes, optionally wrapped
   * with Disrupting* wrappers for the seams recorded via __set_disruption.
   */
  /**
   * Build the AgentRunContract for controller-mode runs from the session row.
   * Single source for #ensureControllerRun's startRun (the contract must be
   * built identically wherever the controller needs one).
   */
  #buildContract(session: SessionInfo): AgentRunContract {
    return parseRunContract({
      tenantId: session.organization_id || "local",
      workspaceId: `${session.repo_owner || "local"}/${session.repo_name || "workspace"}`,
      runId: session.id,
      repo: {
        id: `${session.repo_owner}/${session.repo_name}`,
        fullName: `${session.repo_owner}/${session.repo_name}`,
        baseBranch: session.base_branch || "main",
        workingBranch: `agent/${session.id}`,
      },
      environment: {
        id: session.environment_profile_id || "local-env",
        name: "local",
        profileId: session.environment_profile_id || "local-profile",
      },
      model: {
        gateway: "litellm" as const,
        baseUrl: "http://localhost:4000",
        defaultRoute: session.model || "openai/gpt-4o",
        allowedRoutes: [session.model || "openai/gpt-4o"],
      },
      policy: {
        maxRuntimeSeconds: 3600,
        maxSpendCents: null,
      },
      observability: {
        traceId: this.correlation?.trace_id ?? `local-${session.id}`,
      },
    });
  }

  #buildController(): DoAgentController {
    // Configure the DO-SQLite executor once (the factory injects the
    // connection), then reuse it — the durable SqlEventSink writes the DO's
    // private SQLite through this port.
    this.sqlExecutor ??= createDoSqlExecutor(this.sql);

    // S3: Configure the DO-SQLite session state adapter once, reusing the
    // same SqlExecutor port SqlEventSink (S2) uses. One SqlExecutor, two
    // adapters — SqlEventSink for events, DoSqliteSessionState for session
    // state. Both depend on the port, never on SqlStorage.
    this.sessionState ??= new DoSqliteSessionState(this.sqlExecutor!);

    return buildControllerRuntime({
      persist: (e) => this.persistEvent(e),
      broadcast: (m) => this.broadcastToClients(m),
      db: this.sqlExecutor,
      sessionState: this.sessionState,
      disruptionSeams: this.disruptionSeams,
    });
  }

  /**
   * Idempotent run-init for the controller. Survives hibernation: if the
   * controller was lost (in-memory #runs empty), rebuild it and re-run
   * startRun — the FakeProvider is idempotent and the new handle replaces
   * the old one. The event sink is fresh each time (not persisted), so a
   * true eviction loses the event log; in practice miniflare never evicts
   * (tested at the constructor level), so this is a defense against a
   * production edge case that would require a snapshot-restore relay anyway.
   */
  async #ensureControllerRun(): Promise<DoAgentController> {
    if (!this.controllerRuntime) {
      this.controllerRuntime = this.#buildController();
      const session = this.getSession();
      if (!session) throw new Error("no session for run start");
      const contract = this.#buildContract(session);
      await this.controllerRuntime.startRun(contract);
    }
    return this.controllerRuntime;
  }

  /**
   * Async prompt drain for controller mode. Pumps a pending message through
   * the controller's agent → sink → broadcast pipeline.
   *
   * Launched via ctx.waitUntil from the sync processMessageQueue guard;
   * the isProcessing() single-flight guard prevents concurrent drains.
   */
  async #drainControllerPrompt(
    messageId: string,
    content: string,
    session: SessionInfo,
  ): Promise<void> {
    try {
      const ctrl = await this.#ensureControllerRun();
      this.log.info("controller.prompt.start", {
        message_id: messageId,
        model: session.model ?? null,
      });

      // controller.prompt() streams AgentEvents into the sink, which the
      // DoEventBroadcaster relays onto the DO's persist+broadcast path.
      // The for-await drains the entire stream before returning.
      await ctrl.prompt(session.id, content, session.model ?? null);

      this.log.info("controller.prompt.complete", { message_id: messageId });
      this.clearProcessingMessage();
      this.reconcileSessionStatusAfterExecution(true);
      this.broadcastToClients({
        type: "processing_status",
        isProcessing: false,
        messageId,
      });
      // Durable run snapshot + platform event (mirrors processSandboxEvent
      // execution_complete path). Best-effort; waitUntil keeps the DO alive
      // until the flush settles, never blocks the event stream.
      this.ctx.waitUntil(this.flushRunToPostgres("completed"));
      this.ctx.waitUntil(this.pushRunStatusChanged("completed", {
        messageId,
      }));
    } catch (err) {
      this.log.error("controller.prompt.failed", {
        message_id: messageId,
        error: err instanceof Error ? err.message : String(err),
      });
      this.markMessageFailed(messageId,
        err instanceof Error ? err.message : "controller prompt failed");
      this.broadcastToClients({
        type: "execution_complete",
        success: false,
        reason: "error",
        messageId,
      });
      this.broadcastToClients({
        type: "processing_status",
        isProcessing: false,
        messageId,
      });
      // Durable run snapshot on failure too (mirrors the execution_complete
      // branch in processSandboxEvent).
      this.ctx.waitUntil(this.flushRunToPostgres("failed"));
      this.ctx.waitUntil(this.pushRunStatusChanged("failed", {
        messageId,
      }));
      this.processMessageQueue();
    }
  }
  /**
   * Build the ACP runtime once (survives hibernation by rebuild). Sandbox-backed
   * when a real sandbox WS is connected (drives the AcpClient over the durable
   * transport — initialize/newSession round-trip with the sandbox); otherwise the
   * in-DO echo router (no-infra path). Built lazily on the first prompt, so the
   * sandbox is fully wired before the DO sends `initialize`.
   */
  async #ensureAcpRuntime(): Promise<AcpDoRuntime> {
    if (this.#acpRuntime) return this.#acpRuntime;
    if (this.#acpTransport) {
      this.#acpRuntime = await createAcpDoSandboxRuntime({
        transport: this.#acpTransport,
        broadcast: (m) => this.broadcastToClients(m),
        persist: (e) => this.persistEvent(e),
      });
    } else {
      this.#acpRuntime = await createAcpDoRuntime({
        broadcast: (m) => this.broadcastToClients(m),
        persist: (e) => this.persistEvent(e),
      });
    }
    return this.#acpRuntime;
  }

  /**
   * ACP prompt drain — mirrors #drainControllerPrompt but drives the real ACP
   * stack. Tokens stream via the runtime's broadcast; the terminal is emitted
   * here as an execution_complete sandbox_event (same path the sandbox uses).
   */
  async #drainAcpPrompt(messageId: string, content: string, _session: SessionInfo): Promise<void> {
    try {
      const runtime = await this.#ensureAcpRuntime();
      this.log.info("acp.prompt.start", { message_id: messageId });
      const { stopReason } = await runtime.prompt(messageId, content);

      const event = { type: "execution_complete", success: true, stopReason, messageId };
      this.persistEvent(event);
      this.broadcastToClients({ type: "sandbox_event", event });

      this.log.info("acp.prompt.complete", { message_id: messageId });
      this.clearProcessingMessage();
      this.reconcileSessionStatusAfterExecution(true);
      this.broadcastToClients({ type: "processing_status", isProcessing: false, messageId });
      this.ctx.waitUntil(this.flushRunToPostgres("completed"));
      this.ctx.waitUntil(this.pushRunStatusChanged("completed", { messageId }));
    } catch (err) {
      this.log.error("acp.prompt.failed", {
        message_id: messageId,
        error: err instanceof Error ? err.message : String(err),
      });
      this.markMessageFailed(messageId, err instanceof Error ? err.message : "acp prompt failed");
      this.broadcastToClients({ type: "execution_complete", success: false, reason: "error", messageId });
      this.broadcastToClients({ type: "processing_status", isProcessing: false, messageId });
      this.ctx.waitUntil(this.flushRunToPostgres("failed"));
      this.ctx.waitUntil(this.pushRunStatusChanged("failed", { messageId }));
      this.processMessageQueue();
    }
  }

  // ── FIFO Message Queue ──────────────────────────────────────────────────

  /**
   * Dispatch the next pending message to the sandbox, FIFO order.
   * Only one message can be "processing" at a time.
   * Called after: message creation, execution_complete, sandbox connect.
   */
  private processMessageQueue(): void {
    // Skip if already processing a message
    if (this.isProcessing()) {
      return;
    }

    // Skip if no sandbox socket connected — unless in controller mode,
    // where the controller IS the sandbox and no WS is expected.
    let sandboxSockets: WebSocket[] = [];
    if (!this.isControllerMode() && !this.isAcpMode()) {
      sandboxSockets = this.ctx.getWebSockets("sandbox");
      if (sandboxSockets.length === 0) {
        return;
      }
    }

    // Get the oldest pending message (FIFO — ORDER BY created_at ASC LIMIT 1)
    const stmt = this.sql.exec(
      "SELECT id, author_id, content FROM messages WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1",
    );
    const rows = [...stmt];
    if (rows.length === 0) {
      return;
    }

    const row = rows[0];
    const messageId = String(row.id);
    const content = String(row.content);
    const authorId = String(row.author_id);

    // Mark as processing with timestamp
    this.sql.exec(
      "UPDATE messages SET status = 'processing', started_at = unixepoch('subsecond') WHERE id = ?",
      messageId,
    );

    // Persist queue event
    this.persistEvent({
      type: "prompt_dispatched",
      messageId,
      authorId,
    });
    this.log.info("message.dispatch", { message_id: messageId, author_id: authorId });

    // Broadcast processing status
    this.broadcastToClients({
      type: "processing_status",
      isProcessing: true,
      messageId,
    });

    // Get the session for model info (both controller + sandbox paths need it)
    const session = this.getSession();

    // ── Controller-mode dispatch ──────────────────────────────────────
    // Route through DoAgentController with fakes instead of the sandbox WS.
    // waitUntil keeps the DO alive until the async prompt drain completes;
    // the isProcessing() guard prevents a second concurrent drain.
    if (this.isControllerMode() && session) {
      this.log.info("controller.dispatch", {
        message_id: messageId,
        author_id: authorId,
      });
      this.ctx.waitUntil(
        this.#drainControllerPrompt(messageId, content, session),
      );
      return;
    }

    // ── ACP-mode dispatch ─────────────────────────────────────────────
    // Drive the prompt through the REAL ACP stack (AcpClient over the durable
    // transport). Same broadcast/persist path; agent is the in-DO echo router
    // (gate) or a real sandbox WS (prod).
    if (this.isAcpMode() && session) {
      this.log.info("acp.dispatch", { message_id: messageId, author_id: authorId });
      this.ctx.waitUntil(this.#drainAcpPrompt(messageId, content, session));
      return;
    }

    // ── Sandbox-mode dispatch (production path) ────────────────────────
    this.log.info("prompt.start", {
      message_id: messageId,
      author_id: authorId,
      model: session?.model ?? null,
      provider: session?.model?.includes("/") ? session.model.split("/")[0] : null,
    });

    const promptPayload: Record<string, unknown> = {
      type: "prompt",
      messageId,
      content,
      authorId,
    };
    // Include the session's model config so the bridge knows which model to use
    if (session?.model) {
      promptPayload.model = session.model;
    }
    // Include reasoning effort if configured on the session
    if (session?.reasoning_effort) {
      promptPayload.reasoningEffort = session.reasoning_effort;
    }

    for (const ws of sandboxSockets) {
      try {
        ws.send(JSON.stringify(promptPayload));
      } catch {
        // Socket may be closed — ignore
      }
    }

    // Schedule execution timeout alarm
    this.scheduleAlarm(Date.now() + EXECUTION_TIMEOUT_MS);
  }

  private stopExecution(): Response {
    const proc = this.getProcessingMessage();
    if (!proc) {
      return new Response(
        JSON.stringify({ error: "no message is processing" }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );
    }

    this.markMessageFailed(proc.id, "cancelled by user");

    this.broadcastToClients({
      type: "execution_complete",
      success: false,
      reason: "cancelled",
      messageId: proc.id,
    });

    const sandboxSockets = this.ctx.getWebSockets("sandbox");
    for (const ws of sandboxSockets) {
      try {
        ws.send(JSON.stringify({ type: "stop" }));
      } catch {
        // Socket may be closed
      }
    }

    // Durable run snapshot on user stop. Best-effort; never blocks the response.
    this.ctx.waitUntil(this.flushRunToPostgres("stopped"));

    return new Response(JSON.stringify({ stopped: true, messageId: proc.id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  private getSandboxState(): SandboxState {
    const stmt = this.sql.exec(
      "SELECT status, last_heartbeat, last_activity, auth_token_hash, modal_sandbox_id FROM sandbox_state WHERE id = 'default'",
    );
    const rows = [...stmt];
    if (rows.length === 0) {
      return {
        status: "pending",
        last_heartbeat: 0,
        last_activity: 0,
        auth_token_hash: null,
        modal_sandbox_id: null,
      };
    }
    const row = rows[0];
    return {
      status: String(row.status) as SandboxState["status"],
      last_heartbeat: Number(row.last_heartbeat),
      last_activity: Number(row.last_activity),
      auth_token_hash: row.auth_token_hash ? String(row.auth_token_hash) : null,
      modal_sandbox_id: row.modal_sandbox_id ? String(row.modal_sandbox_id) : null,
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

  private isSpawningSandbox = false;
  private circuitBreakerFailures = 0;
  private readonly CIRCUIT_BREAKER_THRESHOLD = 3;
  private readonly CIRCUIT_BREAKER_RESET_MS = 5 * 60 * 1000;
  private circuitBreakerLastFailure = 0;

  private isCircuitBreakerOpen(): boolean {
    if (this.circuitBreakerFailures >= this.CIRCUIT_BREAKER_THRESHOLD) {
      const timeSinceLastFailure = Date.now() - this.circuitBreakerLastFailure;
      if (timeSinceLastFailure < this.CIRCUIT_BREAKER_RESET_MS) {
        return true;
      }
      this.circuitBreakerFailures = 0;
    }
    return false;
  }

  private incrementCircuitBreakerFailure(): void {
    this.circuitBreakerFailures++;
    this.circuitBreakerLastFailure = Date.now();
  }

  private resetCircuitBreaker(): void {
    this.circuitBreakerFailures = 0;
  }
  /**
   * Build environment variables for sandbox spawn.
   * Merge order: user vars first, system vars override reserved keys.
   * This prevents malicious user secrets from shadowing system-critical keys.
   */
  private buildSandboxEnvVars(
    userSecrets: Record<string, string>,
    systemVars: Record<string, string>,
  ): Record<string, string> {
    const { envVars, overriddenKeys } = mergeSandboxEnvVars(userSecrets, systemVars);
    if (overriddenKeys.length > 0) {
      this.log.info("secrets.repo_override", {
        keys: overriddenKeys,
        count: overriddenKeys.length,
      });
    }
    return envVars;
  }

  /**
   * Fetch and decrypt the effective tenant secrets for a run, resolving across
   * the generalized scope model (org → team → repo → environment → user → run,
   * later wins on key collision). The `target` selects which scopes apply; the
   * resolver applies per-row exclusions and per-secret access policies, where
   * `initiatingUserId` is the principal whose access-policy/role grants govern
   * which secrets are visible.
   *
   * Provider key decryption failures propagate (throw) to halt spawn.
   * Non-provider key failures are silently skipped.
   * Supports ENCRYPTION_KEY_PREVIOUS for key rotation fallback.
   */
  private async fetchTenantSecrets(
    env: Env,
    organizationId: string,
    target: {
      repoOwner?: string;
      repoName?: string;
      environmentId?: string;
      teamId?: string;
      userId?: string;
      runId?: string;
      principals?: readonly AccessPrincipal[];
    } = {},
  ): Promise<Record<string, string>> {
    if (!organizationId || !env.ENCRYPTION_KEY) {
      if (!env.ENCRYPTION_KEY && organizationId) {
        this.log.info("secrets.fallback_used", {
          organization_id: organizationId,
          reason: "no_encryption_key",
        });
      }
      return {};
    }

    try {
      const db = getPgDb(env.HYPERDRIVE?.connectionString ?? "");
      const secretRepo = createSecretRepo(db, {
        previousKey: env.ENCRYPTION_KEY_PREVIOUS,
        logger: this.log,
      });

      // The resolver runs as the initiating principal so per-secret access
      // policies (allowlist narrowing) and role grants are evaluated against
      // the user who created the run, not a synthetic "system" identity.
      const ctx = {
        userId: target.userId ?? "system",
        organizationId,
      };

      this.log.info("secrets.effective_fetch", {
        organization_id: organizationId,
        repo_owner: target.repoOwner ?? null,
        repo_name: target.repoName ?? null,
        environment_id: target.environmentId ?? null,
        team_id: target.teamId ?? null,
        run_id: target.runId ?? null,
      });

      return await secretRepo.getEffectiveSecrets(
        ctx,
        env.ENCRYPTION_KEY,
        {
          repoOwner: target.repoOwner,
          repoName: target.repoName,
          environmentId: target.environmentId,
          teamId: target.teamId,
          userId: target.userId,
          runId: target.runId,
          principals: target.principals,
        },
        env.ENCRYPTION_KEY_PREVIOUS,
      );
    } catch (error) {
      if (error instanceof SecretError) {
        // Provider-key decryption failure: surface it for observability (key
        // names/reason only, never values), then halt spawn — the caller
        // treats a thrown SecretError as fatal.
        this.log.error("secrets.decrypt_failed", {
          organization_id: organizationId,
          reason: "provider_key_decrypt_failed",
        });
        throw error;
      }
      this.log.error("secrets.decrypt_failed", {
        error,
        organization_id: organizationId,
      });
      this.log.error("secrets.fetch.error", { error });
      this.log.warn("secrets.fallback_used", {
        organization_id: organizationId,
        reason: "decrypt_failed",
      });
      return {};
    }
  }

  /**
   * Whether the initiating principal holds `secret:use_runtime` — the
   * capability required to inject org/tenant secrets into a run. Mirrors the
   * route-side requireCapability gate, but evaluated DO-side at spawn against
   * the run's actor. Fails closed: no actor, no membership, unknown role, or a
   * role whose grant lacks `secret:use_runtime` => false (no secrets injected).
   * Per-secret access policies (allowlist narrowing) are applied separately by
   * the resolver via the initiating principal threaded into getEffectiveSecrets.
   */
  private async resolveRuntimeSecretPrincipal(
    env: Env,
    organizationId: string,
    actorUserId: string | null,
    teamId: string | null,
  ): Promise<{ canUseRuntime: boolean; principals: AccessPrincipal[] }> {
    if (!actorUserId || !organizationId) return { canUseRuntime: false, principals: [] };
    try {
      const db = getPgDb(env.HYPERDRIVE?.connectionString ?? "");
      const membership = await db.query.member.findFirst({
        where: and(
          eq(member.organizationId, organizationId),
          eq(member.userId, actorUserId),
        ),
      });
      const grants = membership ? ROLE_STATEMENTS[membership.role] : undefined;
      const canUseRuntime = !!grants && grants.secret?.includes("use_runtime") === true;
      // Principals the access-policy allowlist is evaluated against: the actor
      // (user), their org role, and the run's team (when carried).
      const principals: AccessPrincipal[] = [{ type: "user", id: actorUserId }];
      if (membership) principals.push({ type: "role", id: membership.role });
      if (teamId) principals.push({ type: "team", id: teamId });
      return { canUseRuntime, principals };
    } catch (err) {
      this.log.warn("secrets.capability_check_failed", {
        organization_id: organizationId,
        reason: "membership_lookup_error",
        error: err instanceof Error ? err.message : String(err),
      });
      return { canUseRuntime: false, principals: [] };
    }
  }

  /**
   * Resolve the effective tenant secrets for this run: gate on the actor's
   * `secret:use_runtime` capability, then fetch + decrypt across the scope model
   * (org → team → repo → environment → user → run). Returns {} (and logs the
   * denial) when the actor lacks the capability. Shared by spawnSandbox (real
   * injection) and the __merged_env observation seam so the seam can never drift
   * from the real resolution. A provider-key decrypt failure propagates (fatal).
   */
  private async resolveEffectiveTenantSecrets(
    env: Env,
    session: SessionInfo,
  ): Promise<{ secrets: Record<string, string>; canUseRuntime: boolean }> {
    const { canUseRuntime, principals } = await this.resolveRuntimeSecretPrincipal(
      env,
      session.organization_id,
      session.actor_user_id,
      session.team_id,
    );
    if (!canUseRuntime) {
      this.log.warn("secrets.use_runtime_denied", {
        organization_id: session.organization_id,
        run_id: session.id,
        actor_user_id: session.actor_user_id ?? null,
        reason: "principal_lacks_secret_use_runtime",
      });
      return { secrets: {}, canUseRuntime: false };
    }
    const secrets = await this.fetchTenantSecrets(env, session.organization_id, {
      repoOwner: session.repo_owner,
      repoName: session.repo_name,
      teamId: session.team_id ?? undefined,
      environmentId: session.environment_profile_id ?? undefined,
      userId: session.actor_user_id ?? undefined,
      runId: session.id,
      principals,
    });
    return { secrets, canUseRuntime: true };
  }

  /**
   * The authoritative system env that must ride into the sandbox's
   * `user_env_vars`, because Modal maps that field into the sandbox process env
   * (unlike SANDBOX_ID / REPO_* which travel as dedicated createConfig fields).
   * Carries the run owner (RUN_USER_ID — read by the sandbox runtime and stamped
   * onto the agent's ACP _meta) plus the gateway model creds. The merge applies
   * these AFTER stripping reserved keys from the user set, so a tenant secret can
   * never shadow RUN_USER_ID (it is in RESERVED_SYSTEM_KEYS).
   */
  private buildAuthoritativeSandboxEnv(
    session: SessionInfo,
    modelEnv: Record<string, string>,
  ): Record<string, string> {
    return {
      ...modelEnv,
      ...(session.actor_user_id ? { RUN_USER_ID: session.actor_user_id } : {}),
    };
  }



  async spawnSandbox(env: Env): Promise<void> {
    if (this.isSpawningSandbox) {
      return;
    }

    if (this.isCircuitBreakerOpen()) {
      this.broadcastToClients({
        type: "sandbox_error",
        error: "too many failures",
      });
      return;
    }

    await this.doSpawn(env);
  }

  /**
   * Phase 5 — environment-profile → spawn config (the verified-only gate).
   *
   * Pure mapping: given an environment_profile row (or null), return the two
   * fields the Modal create-sandbox config carries — but ONLY when the profile
   * is `verified`. An unverified/missing profile yields an empty object so the
   * sandbox spawns on the default base image with no injected setup commands.
   *
   * `setup_commands` is JSON text in Postgres (mirrors the prior D1 shape); it
   * is parsed defensively to a string[] — a malformed value degrades to no
   * setup commands rather than throwing. Kept pure (no PG, no `this` state) so
   * the verified-only contract is observable via the __spawn_config_preview
   * test action without a Hyperdrive connection.
   */
  private buildEnvironmentSpawnFields(
    profile: {
      validationStatus?: string | null;
      baseImage?: string | null;
      setupCommands?: string | null;
      providerImageId?: string | null;
    } | null,
  ): { environment_base_image?: string | null; environment_setup_commands?: string[]; environment_repo_image_id?: string | null } {
    if (!profile || profile.validationStatus !== "verified") {
      return {};
    }
    let setupCommands: string[] = [];
    if (profile.setupCommands) {
      try {
        const parsed = JSON.parse(profile.setupCommands);
        if (Array.isArray(parsed)) {
          setupCommands = parsed.filter((c): c is string => typeof c === "string");
        }
      } catch {
        // Malformed JSON → no setup commands (never abort the spawn over this).
        setupCommands = [];
      }
    }
    const fields: {
      environment_base_image?: string | null;
      environment_setup_commands?: string[];
      environment_repo_image_id?: string | null;
    } = {
      environment_base_image: profile.baseImage ?? null,
      environment_repo_image_id: profile.providerImageId ?? null,
    };
    if (setupCommands.length > 0) {
      fields.environment_setup_commands = setupCommands;
    }
    return fields;
  }

  /**
   * Load the session's bound environment profile from Postgres, tenant-scoped
   * (tenantId == session.organization_id — a row from another tenant can never
   * be returned). Best-effort: any failure (no Hyperdrive, connection error,
   * absent row) logs and returns null so a profile-load error NEVER aborts the
   * spawn. Returns null when the session has no environment_profile_id.
   */
  private async loadVerifiedEnvironmentProfile(
    env: Env,
    session: SessionInfo,
  ): Promise<{
    validationStatus: string | null;
    baseImage: string | null;
    setupCommands: string | null;
    providerImageId: string | null;
  } | null> {
    const profileId = session.environment_profile_id;
    if (!profileId) return null;
    const connectionString = env.HYPERDRIVE?.connectionString;
    if (!connectionString) return null;
    try {
      const row = await withPgDb(connectionString, async (db) => {
        const rows = await db
          .select({
            validationStatus: environmentProfile.validationStatus,
            baseImage: environmentProfile.baseImage,
            setupCommands: environmentProfile.setupCommands,
          })
          .from(environmentProfile)
          .where(
            and(
              eq(environmentProfile.id, profileId),
              // Tenant isolation by construction — never load another org's profile.
              eq(environmentProfile.tenantId, session.organization_id),
            ),
          )
          .limit(1);
        return rows[0] ?? null;
      });
      if (!row) return null;
      // Best-effort: load providerImageId from the latest version row. A miss
      // (no row, no Hyperdrive, any error) leaves providerImageId null and the
      // spawn falls through to the base_image path — never blocks spawn.
      let providerImageId: string | null = null;
      try {
        await withPgDb(connectionString, async (db) => {
          const versions = await db
            .select({ providerImageId: environmentProfileVersion.providerImageId })
            .from(environmentProfileVersion)
            .where(
              and(
                eq(environmentProfileVersion.profileId, profileId),
                eq(environmentProfileVersion.tenantId, session.organization_id),
              ),
            )
            .orderBy(desc(environmentProfileVersion.version))
            .limit(1);
          providerImageId = versions[0]?.providerImageId ?? null;
        });
      } catch {
        // Best-effort — a miss doesn't block spawn.
      }
      return { ...row, providerImageId };
    } catch (err) {
      this.log.warn("environment.profile_load_failed", {
        organization_id: session.organization_id,
        environment_profile_id: profileId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  private async doSpawn(env: Env): Promise<void> {
    this.isSpawningSandbox = true;

    try {
      const session = this.getSession();
      if (!session) {
        return;
      }

      // ── Controller-mode spawn ────────────────────────────────────────
      // When SANDBOX_RUNTIME === "controller", skip Modal entirely and
      // use the in-process DoAgentController with fakes. No network, no
      // sandbox, no credentials — pure local feedback loop.
      if (this.isControllerMode()) {
        this.sql.exec(
          "UPDATE sandbox_state SET status = 'spawning', created_at = unixepoch('subsecond') WHERE id = 'default'",
        );
        this.broadcastToClients({ type: "sandbox_status", status: "spawning" });

        await this.#ensureControllerRun();

        this.sql.exec(
          "UPDATE sandbox_state SET status = 'ready' WHERE id = 'default'",
        );
        this.broadcastToClients({ type: "sandbox_status", status: "ready" });

        this.log.info("sandbox.spawn.controller_ready", {
          session_id: session.id,
        });
        this.processMessageQueue();
        return;
      }

      const now = Date.now();
      const authTok = crypto.randomUUID() + crypto.randomUUID();
      const authHash = await this.sha256(authTok);
      const sbxId = `sandbox-${session.repo_owner}-${session.repo_name}-${now}`;
      this.sandboxId = sbxId;
      if (!this.sessionId) this.sessionId = session.id;
      this.log.info("sandbox.spawn.start", {
        repo_owner: session.repo_owner,
        repo_name: session.repo_name,
      });

      this.sql.exec(
        `UPDATE sandbox_state SET
          status = 'spawning',
          auth_token_hash = ?,
          modal_sandbox_id = ?,
          created_at = ?
        WHERE id = 'default'`,
        authHash,
        sbxId,
        now,
      );

      this.broadcastToClients({ type: "sandbox_status", status: "spawning" });

      // ── Resolve git clone token ──────────────────────────────────────────────
      // Primary: a hardcoded clone PAT (GITHUB_CLONE_TOKEN), the pre-GitHub-App
      // path — bypasses the App entirely so cloning works without an installation.
      // Fallback: the GitHub App installation token (server-side, never the user's
      // OAuth token). The App path is retained for when we circle back to it.
      let cloneToken: string | undefined;
      if (env.GITHUB_CLONE_TOKEN) {
        cloneToken = env.GITHUB_CLONE_TOKEN;
        this.log.info("github.clone_token.hardcoded", {
          sandbox_id: sbxId,
          source: "GITHUB_CLONE_TOKEN", // name only — never the value
        });
      } else if (env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY) {
        // Defense-in-depth entitlement re-check. Only for sessions bound to an
        // installation at create (installation_id present). The binding may have
        // been revoked between create and /start. Grandfathered sessions
        // (installation_id null) keep today's by-repo behavior — reversible.
        const enforced = env.ENTITLEMENT_ENFORCE === "enforce";
        const hasRealRepo =
          !!session.repo_owner &&
          session.repo_owner !== "null" &&
          !!session.repo_name &&
          session.repo_name !== "null";
        // Re-check entitlement when the session is bound to an installation, OR
        // (in enforce mode) whenever a real repo is present. The enforce-mode
        // branch fail-closes shadow-era sessions (installation_id null because
        // entitlement was denied at create) that are spawned AFTER an operator
        // flips ENTITLEMENT_ENFORCE=enforce — otherwise they would mint a token
        // via the repo-based lookup with no entitlement check (review ENT-1).
        if (hasRealRepo && (session.installation_id != null || enforced)) {
          const ent = await isRepoEntitled(
            getPgDb(env.HYPERDRIVE?.connectionString ?? ""),
            session.organization_id,
            session.repo_owner,
            session.repo_name,
          );
          if (!ent.allowed) {
            this.log.warn("entitlement.spawn_recheck_failed", {
              organization_id: session.organization_id,
              repo: `${session.repo_owner}/${session.repo_name}`,
              enforced,
            });
            if (enforced) {
              this.sql.exec(
                "UPDATE sandbox_state SET status = 'failed' WHERE id = 'default'",
              );
              this.broadcastToClients({
                type: "sandbox_error",
                error: "Organization is not entitled to this repository; spawn refused.",
              });
              return;
            }
          }
        }
        try {
          const credentials: GitHubAppCredentials = {
            appId: env.GITHUB_APP_ID,
            privateKey: env.GITHUB_APP_PRIVATE_KEY,
          };
          const context: TokenResolutionContext = {
            owner: session.repo_owner,
            repo: session.repo_name,
            // Mint via the org's bound installation (never an arbitrary repo lookup)
            // when known. Falls back to repo-based lookup for grandfathered sessions.
            installationId: session.installation_id ?? undefined,
          };
          const resolved = await resolveInstallationToken(credentials, context);
          cloneToken = resolved.token;
        } catch (tokenError) {
          // Log but don't fail - Modal may have fallback token mechanism
          this.log.warn("github.token.error", { error: tokenError });
        }
      }
      // Fetch the effective tenant secrets for injection, resolved across the
      // generalized scope model (org → team → repo → environment → user → run).
      // Gate on secret:use_runtime against the initiating principal: if the run's
      // actor lacks that capability, inject NO tenant secrets (fail-closed on
      // secrets only — the run still spawns with system/model env). The resolver
      // additionally narrows per-secret via access policies for that principal.
      const { secrets: tenantSecrets } = await this.resolveEffectiveTenantSecrets(
        env,
        session,
      );

      // Build system vars (reserved keys)
      const systemVars: Record<string, string> = {
        SANDBOX_ID: sbxId,
        CONTROL_PLANE_URL: env.CONTROL_PLANE_URL || "",
        SANDBOX_AUTH_TOKEN: authTok,
        REPO_OWNER: session.repo_owner,
        REPO_NAME: session.repo_name,
        PYTHONUNBUFFERED: "1",
      };

      // ── Model credential path (T5) ────────────────────────────────────────
      // When the LiteLLM gateway is configured, mint a short-lived, run-scoped
      // virtual key and inject it (as OPENAI_API_KEY) + OPENAI_BASE_URL. Raw
      // provider keys are stripped ONLY when LITELLM_STRIP_BYOK="1" — the no-raw-
      // key end-state. Until the gateway's route table actually serves the
      // session's model, stripping would leave the agent with no working
      // credential, so by default we KEEP BYOK (the model still runs) while the
      // gateway env rides alongside for gateway-routed models.
      // Fail-closed: a mint failure throws (the outer catch fails the spawn).
      let sandboxSecrets = tenantSecrets;
      const modelEnv: Record<string, string> = {};
      const gateway = selectModelGateway(env);
      if (gateway.isConfigured()) {
        const minted = await gateway.mintRunKey({
          runId: session.id,
          tenantId: session.organization_id,
          traceId: this.correlation?.trace_id ?? null,
        });
        // Column stores the REVOKE REF (LiteLLM: == the key; Bifrost: the VK id),
        // not necessarily the secret. revokeModelKey() reads it back.
        this.sql.exec(
          "UPDATE sandbox_state SET litellm_virtual_key = ? WHERE id = 'default'",
          minted.ref,
        );
        let stripped: string[] = [];
        if (env.LITELLM_STRIP_BYOK === "1") {
          const result = stripProviderSecrets(tenantSecrets);
          sandboxSecrets = result.sanitized;
          stripped = result.stripped;
        }
        modelEnv.OPENAI_BASE_URL = gateway.sandboxBaseUrl() ?? "";
        modelEnv.OPENAI_API_KEY = minted.secret;
        this.log.info("model.gateway.key_minted", {
          sandbox_id: sbxId,
          run_id: session.id,
          organization_id: session.organization_id,
          gateway: gateway.name,
          base_url: modelEnv.OPENAI_BASE_URL,
          injected: ["OPENAI_BASE_URL", "OPENAI_API_KEY"],
          byok_stripped: env.LITELLM_STRIP_BYOK === "1",
          stripped_provider_keys: stripped, // names only, never values
        });
      } else {
        this.log.warn("model.gateway.not_configured", {
          sandbox_id: sbxId,
          organization_id: session.organization_id,
          message:
            "LITELLM_BASE_URL/LITELLM_MASTER_KEY unset — legacy raw-BYOK path; set the gateway to remove provider keys from the sandbox",
        });
      }

      // Log tenant secret injection for observability (key names only, never values)
      const secretKeys = Object.keys(sandboxSecrets);
      if (secretKeys.length > 0) {
        this.log.info("secrets.injected", {
          count: secretKeys.length,
          keys: secretKeys,
          sandbox_id: sbxId,
          organization_id: session.organization_id,
          repo_owner: session.repo_owner,
          repo_name: session.repo_name,
          scope: (session.repo_owner && session.repo_name) ? "repo" : "org",
        });
      }

      const excludedKeys = Object.keys(sandboxSecrets).filter((k) =>
        RESERVED_SYSTEM_KEYS.has(k),
      );
      if (excludedKeys.length > 0) {
        this.log.info("secrets.excluded", {
          count: excludedKeys.length,
          keys: excludedKeys,
          sandbox_id: sbxId,
          organization_id: session.organization_id,
        });
      }

      // Merge sanitized tenant secrets (user vars) with the gateway model env
      // (system vars — authoritative, cannot be shadowed by user secrets).
      const mergedUserEnvVars = this.buildSandboxEnvVars(
        sandboxSecrets,
        this.buildAuthoritativeSandboxEnv(session, modelEnv),
      );

      // Log provider derivation for multi-tenant observability
      const canonicalModel = session.model;
      const derivedProvider =
        canonicalModel && canonicalModel.includes("/")
          ? canonicalModel.split("/")[0]
          : null;
      this.log.info("model.provider_selected", {
        model: canonicalModel,
        provider: derivedProvider,
        sandbox_id: sbxId,
        organization_id: session.organization_id,
      });
      // ── Environment profile → base image + setup commands (Phase 5) ───────
      // If the session is bound to a VERIFIED environment profile, thread its
      // base image + setup commands into the create-sandbox config. Best-effort:
      // a load failure logs and yields no fields (default base image, no setup
      // commands) — it must never abort the spawn.
      const environmentProfileRow = await this.loadVerifiedEnvironmentProfile(env, session);
      const environmentFields = this.buildEnvironmentSpawnFields(environmentProfileRow);
      if (environmentFields.environment_base_image !== undefined) {
        this.log.info("environment.profile_applied", {
          sandbox_id: sbxId,
          organization_id: session.organization_id,
          environment_profile_id: session.environment_profile_id,
          base_image: environmentFields.environment_base_image,
          setup_command_count: environmentFields.environment_setup_commands?.length ?? 0,
        });
      }

      // Modal's pydantic schema for /api_create_sandbox expects snake_case keys.
      const createConfig = {
        session_id: session.session_name || session.id,
        sandbox_id: sbxId,
        repo_owner: session.repo_owner,
        repo_name: session.repo_name,
        branch: session.base_branch,
        control_plane_url: env.CONTROL_PLANE_URL || "",
        sandbox_auth_token: authTok,
        provider: derivedProvider,
        model: canonicalModel,
        user_env_vars:
          Object.keys(mergedUserEnvVars).length > 0 ? mergedUserEnvVars : undefined,
        clone_token: cloneToken, // GitHub App installation token (server-side, cached with TTL)
        // Only present for a VERIFIED profile; omitted (undefined) otherwise.
        ...environmentFields,
        // Modal's create_sandbox priority chain expects repo_image_id (not the
        // environment_repo_image_id key from environmentFields). Map explicitly
        // so the pre-built composite image is picked up by manager.py.
        repo_image_id: environmentFields.environment_repo_image_id ?? undefined,
      };

      const result = await this.callModalCreateSandbox(createConfig, env);

      if (result.providerObjectId) {
        this.sql.exec(
          "UPDATE sandbox_state SET modal_object_id = ? WHERE id = 'default'",
          result.providerObjectId,
        );
      }

      if (result.codeServerUrl) {
        this.sql.exec(
          `UPDATE sandbox_state SET
            code_server_url = ?,
            code_server_password = ?
          WHERE id = 'default'`,
          result.codeServerUrl,
          result.codeServerPassword || "",
        );
      }

      if (result.ttydUrl) {
        this.sql.exec(
          "UPDATE sandbox_state SET ttyd_url = ? WHERE id = 'default'",
          result.ttydUrl,
        );
      }

      this.sql.exec(
        "UPDATE sandbox_state SET status = 'connecting' WHERE id = 'default'",
      );
      this.broadcastToClients({ type: "sandbox_status", status: "connecting" });

      this.log.info("sandbox.spawn.ok", {
        provider_object_id: result.providerObjectId ?? null,
      });

      // Audit the sandbox start. Non-blocking (logAsync swallows). The gate +
      // no-leak metadata live in buildSandboxStartedAudit (pure, unit-tested):
      // it returns null for an api-key-only run (actor null) or a sandbox:*
      // smoke session (no org), which would FK-violate audit_log.user_id.
      const sandboxStarted = buildSandboxStartedAudit({
        session,
        sandboxId: this.sandboxId,
        providerObjectId: result.providerObjectId,
      });
      if (sandboxStarted) {
        createAuditLogger(getPgDb(env.HYPERDRIVE?.connectionString ?? "")).logAsync(sandboxStarted);
      }

      this.scheduleAlarm(now + CONNECTING_TIMEOUT_MS);
      this.resetCircuitBreaker();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const now = Date.now();

      this.sql.exec(
        `UPDATE sandbox_state SET
          status = 'failed',
          last_spawn_error = ?,
          spawn_failure_count = spawn_failure_count + 1
        WHERE id = 'default'`,
        errorMessage,
      );

      this.incrementCircuitBreakerFailure();
      this.broadcastToClients({ type: "sandbox_error", error: errorMessage });
      this.log.error("sandbox.spawn.error", { error: errorMessage });
    } finally {
      this.isSpawningSandbox = false;
    }
  }

  private getSession(): SessionInfo | null {
    const stmt = this.sql.exec(
      "SELECT id, session_name, repo_owner, repo_name, base_branch, model, reasoning_effort, current_sha, organization_id, installation_id, actor_user_id, team_id, environment_profile_id FROM session LIMIT 1"
    );
    const rows = [...stmt];
    if (rows.length === 0) return null;
    const row = rows[0];
    
    // If organization_id is not stored, extract it from DO ID
    let organizationId = row.organization_id ? String(row.organization_id) : null;
    if (!organizationId) {
      const doId = this.ctx.id.toString();
      const parts = doId.split(":");
      if (parts.length >= 2) {
        organizationId = parts[0];
        // Update the stored organization_id for future use
        this.sql.exec(
          "UPDATE session SET organization_id = ? WHERE id = ?",
          organizationId,
          row.id
        );
      }
    }
    
    return {
      id: String(row.id),
      session_name: row.session_name ? String(row.session_name) : null,
      repo_owner: String(row.repo_owner),
      repo_name: String(row.repo_name),
      base_branch: String(row.base_branch),
      model: row.model ? String(row.model) : null,
      reasoning_effort: row.reasoning_effort ? String(row.reasoning_effort) : null,
      current_sha: row.current_sha ? String(row.current_sha) : "",
      organization_id: organizationId || "",
      installation_id:
        row.installation_id != null && row.installation_id !== ""
          ? Number(row.installation_id)
          : null,
      actor_user_id: row.actor_user_id ? String(row.actor_user_id) : null,
      team_id: row.team_id ? String(row.team_id) : null,
      environment_profile_id: row.environment_profile_id
        ? String(row.environment_profile_id)
        : null,
    };

  }

  private async callModalCreateSandbox(
    config: Record<string, unknown>,
    env: Env,
  ): Promise<{ providerObjectId?: string; codeServerUrl?: string; codeServerPassword?: string; ttydUrl?: string }> {
    const modalApiUrl = env.MODAL_API_URL;
    if (!modalApiUrl) {
      throw new Error("Modal API not configured");
    }

    const authToken = await generateModalToken(env.MODAL_API_SECRET);

    const response = await fetch(modalEndpointUrl(modalApiUrl, "api_create_sandbox"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authToken,
        ...this.modalCorrelationHeaders({
          session_id: typeof config.session_id === "string" ? config.session_id : undefined,
          sandbox_id: typeof config.sandbox_id === "string" ? config.sandbox_id : undefined,
        }),
      },
      body: JSON.stringify(config),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Modal API error: ${response.status} ${errorText}`);
    }

    const result = await response.json<{ data?: Record<string, unknown> }>();
    return {
      providerObjectId: result.data?.modal_object_id as string | undefined,
      codeServerUrl: result.data?.code_server_url as string | undefined,
      codeServerPassword: result.data?.code_server_password as string | undefined,
      ttydUrl: result.data?.ttyd_url as string | undefined,
    };
  }

  private async handleSmokeTest(request: Request): Promise<Response> {
    const session = this.getSession();
    if (!session) {
      return new Response(
        JSON.stringify({ error: "session not initialized" }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );
    }

    let body: { model?: string };
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const model = body.model || session.model;
    if (!model) {
      return new Response(
        JSON.stringify({
          success: false,
          error_class: "no_model",
          message: "No model specified and session has no default model",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    const provider = model.includes("/") ? model.split("/")[0] : null;
    const traceId = request.headers.get("x-trace-id") ?? crypto.randomUUID();

    // Resolve which env var name this provider needs
    const providerKeyMap: Record<string, string> = {
      "anthropic": "ANTHROPIC_API_KEY",
      "openai": "OPENAI_API_KEY",
      "fireworks-ai": "FIREWORKS_API_KEY",
      "gemini": "GEMINI_API_KEY",
      "groq": "GROQ_API_KEY",
      "openrouter": "OPENROUTER_API_KEY",
      "deepseek": "DEEPSEEK_API_KEY",
      "together": "TOGETHER_API_KEY",
      "zai": "ZAI_API_KEY",
    };
    const expectedSecret = provider ? providerKeyMap[provider] : null;

    // Check if the provider key exists in tenant secrets
    let tenantSecrets: Record<string, string>;
    try {
      tenantSecrets = await this.fetchTenantSecrets(
        this.env,
        session.organization_id,
        {
          repoOwner: session.repo_owner,
          repoName: session.repo_name,
          userId: session.actor_user_id ?? undefined,
          runId: session.id,
        },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return new Response(
        JSON.stringify({
          success: false,
          provider: provider ?? "unknown",
          error_class: "secret_error",
          message,
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }

    if (expectedSecret && !tenantSecrets[expectedSecret]) {
      this.log.info("smoke_test.missing_key", {
        trace_id: traceId,
        organization_id: session.organization_id,
        provider,
        model,
        expected_secret: expectedSecret,
      });
      return new Response(
        JSON.stringify({
          success: false,
          provider: provider ?? "unknown",
          expected_secret: expectedSecret,
          error_class: "missing_provider_key",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      );
    }

    // Attempt smoke test via connected sandbox bridge
    const sandboxSockets = this.ctx.getWebSockets("sandbox");
    if (sandboxSockets.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          provider: provider ?? "unknown",
          model,
          error_class: "sandbox_not_connected",
          message: "No sandbox is running for this session. Start a sandbox first.",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );
    }

    const ws = sandboxSockets[0];
    const requestId = crypto.randomUUID();
    const SMOKE_TIMEOUT_MS = 30_000;
    const startedAt = Date.now();

    const bridgeResult = await new Promise<SmokeTestBridgeResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingSmokeTests.delete(requestId);
        resolve({
          success: false,
          error_class: "timeout",
          message: "Smoke test timed out waiting for bridge response",
        });
      }, SMOKE_TIMEOUT_MS);
      this.pendingSmokeTests.set(requestId, { resolve, timer });

      try {
        ws.send(JSON.stringify({
          type: "smoke_test",
          requestId,
          model,
        }));
      } catch (e) {
        clearTimeout(timer);
        this.pendingSmokeTests.delete(requestId);
        resolve({
          success: false,
          error_class: "bridge_error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    });

    const latencyMs = Date.now() - startedAt;

    this.log.info("smoke_test.run", {
      trace_id: traceId,
      organization_id: session.organization_id,
      provider: provider ?? "unknown",
      model,
      result: bridgeResult.success ? "pass" : bridgeResult.error_class ?? "fail",
      latency_ms: latencyMs,
    });

    if (!bridgeResult.success) {
      const isAuthFailure = bridgeResult.error_class === "provider_auth_failure"
        || (bridgeResult.status && [401, 403].includes(bridgeResult.status));

      if (isAuthFailure) {
        return new Response(
          JSON.stringify({
            success: false,
            provider: provider ?? "unknown",
            model,
            status: bridgeResult.status,
            error_class: "provider_auth_failure",
            remediation: `Verify your ${expectedSecret ?? "API key"} is correct and has not expired`,
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          success: false,
          provider: provider ?? "unknown",
          model,
          error_class: bridgeResult.error_class ?? "unknown",
          message: bridgeResult.message ?? "Smoke test failed",
        }),
        { status: 502, headers: { "Content-Type": "application/json" } },
      );
    }

    const snippet = redactSnippet(bridgeResult.response_snippet ?? "", 200);

    return new Response(
      JSON.stringify({
        success: true,
        provider: provider ?? "unknown",
        model,
        latency_ms: latencyMs,
        response_snippet: snippet,
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  private handleSmokeTestResult(event: Record<string, unknown>): void {
    const requestId = String(event.requestId ?? "");
    if (!requestId) return;
    const pending = this.pendingSmokeTests.get(requestId);
    if (!pending) return;

    this.pendingSmokeTests.delete(requestId);
    clearTimeout(pending.timer);

    pending.resolve({
      success: event.success === true,
      response_snippet: typeof event.response_snippet === "string" ? event.response_snippet : undefined,
      status: typeof event.status === "number" ? event.status : undefined,
      error_class: typeof event.error_class === "string" ? event.error_class : undefined,
      message: typeof event.message === "string" ? event.message : undefined,
    });
  }

  async stopSandbox(env: Env): Promise<void> {
    const sandbox = this.getSandboxState();

    if (!sandbox.modal_sandbox_id || sandbox.status === "stopped") {
      return;
    }

    try {
      const modalApiUrl = env.MODAL_API_URL;
      if (modalApiUrl && env.MODAL_API_SECRET) {
        const authToken = await generateModalToken(env.MODAL_API_SECRET);
        await fetch(modalEndpointUrl(modalApiUrl, "api_sandbox_lifecycle"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: authToken,
            ...this.modalCorrelationHeaders({
              sandbox_id: sandbox.modal_sandbox_id,
            }),
          },
          body: JSON.stringify({ action: "stop", sandbox_id: sandbox.modal_sandbox_id }),
        });
      }
    } catch (error) {
      this.log.error("sandbox.stop.error", { error });
    }

    // Revoke the run-scoped LiteLLM virtual key (best-effort) — the model
    // credential must not outlive the sandbox it was minted for.
    await this.revokeModelKey();

    this.sql.exec(
      "UPDATE sandbox_state SET status = 'stopped' WHERE id = 'default'",
    );
    this.broadcastToClients({ type: "sandbox_status", status: "stopped" });
}

  /**
   * Revoke + clear the run-scoped LiteLLM virtual key, if one was minted.
   * Best-effort and idempotent (a second call is a no-op once the column is
   * cleared); never throws — revocation is hygiene, not part of the live path.
   */
  private async revokeModelKey(): Promise<void> {
    try {
      const row = [
        ...this.sql.exec("SELECT litellm_virtual_key FROM sandbox_state WHERE id = 'default'"),
      ][0];
      const key = row?.litellm_virtual_key;
      if (typeof key !== "string" || key.length === 0) return;
      const ok = await selectModelGateway(this.env).revokeKey(key);
      this.sql.exec("UPDATE sandbox_state SET litellm_virtual_key = NULL WHERE id = 'default'");
      this.log.info("model.gateway.key_revoked", { ok });
    } catch (err) {
      this.log.error("model.gateway.revoke_error", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

// ── Test / debug helpers ──────────────────────────────────────────────────

private async getSandboxStateJson(): Promise<Response> {
  const sandbox = this.getSandboxState();
  const session = this.getSession();
  // auth_token_hash is the internal bridge-handshake credential and has no
  // client-facing use. Omit it from the response so the session owner cannot
  // read it via GET/POST /ws?action=state.
  const { auth_token_hash: _authTokenHash, ...sandboxPublic } = sandbox;
  return new Response(JSON.stringify({ sandbox: sandboxPublic, session }), {
    headers: { "Content-Type": "application/json" },
  });
}

private async handleInit(request: Request): Promise<Response> {
  try {
    const body = await request.json<{
      repo_owner?: string;
      repo_name?: string;
      base_branch?: string;
      sandbox_auth_token?: string;
      organization_id?: string;
      model?: string;
      // actor_user_id/team_id seed the secret-resolution principal so the
      // __merged_env seam and controller paths can exercise the real
      // capability gate + scope resolution (prod uses handleSessionInit).
      actor_user_id?: string | null;
      team_id?: string | null;
    }>();

    const repoOwner = body.repo_owner || "test-owner";
    const repoName = body.repo_name || "test-repo";
    const authToken = body.sandbox_auth_token || "test-token";
    const orgId = body.organization_id || "test-org";
    const model = body.model || null;

    // Hash the auth token
    const authHash = await this.sha256(authToken);

    // Populate session
    this.sql.exec(`
      INSERT OR REPLACE INTO session (id, session_name, repo_owner, repo_name, base_branch, current_sha, organization_id, model, actor_user_id, team_id)
      VALUES ('test-session', 'e2e-test', ?, ?, ?, 'HEAD', ?, ?, ?, ?)
    `, repoOwner, repoName, body.base_branch || "main", orgId, model, body.actor_user_id ?? null, body.team_id ?? null);

    // Populate sandbox_state with auth token hash
    this.sql.exec(`
      UPDATE sandbox_state SET status = 'ready', auth_token_hash = ?
      WHERE id = 'default'
    `, authHash);

    return new Response(JSON.stringify({
      success: true,
      auth_token_hash: authHash,
      raw_token: authToken,
      session_id: "test-session",
    }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
}

// Production session init — seeds the per-DO `session` row with config
// the worker received in POST /api/sessions. Idempotent (INSERT OR REPLACE)
// so repeat calls overwrite rather than collide.
private async handleSessionInit(request: Request): Promise<Response> {
  try {
    const body = await request.json<{
      session_id: string;
      organization_id: string;
      title?: string;
      repo_owner?: string;
      repo_name?: string;
      base_branch?: string;
      model?: string | null;
      reasoning_effort?: string | null;
      installation_id?: number | null;
      actor_user_id?: string | null;
      api_key_id?: string | null;
      team_id?: string | null;
      environment_profile_id?: string | null;
    }>();

    if (!body.session_id || !body.organization_id) {
      return new Response(
        JSON.stringify({ error: "session_id and organization_id are required" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // installation_id is trusted ONLY from /init (the Worker already authorized
    // the org and ran the entitlement check). It must never come from a WS frame
    // or query param.
    this.sql.exec(
      `INSERT OR REPLACE INTO session
        (id, session_name, title, repo_owner, repo_name, base_branch,
         organization_id, model, reasoning_effort, installation_id,
         actor_user_id, api_key_id, team_id, environment_profile_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created')`,
      body.session_id,
      body.session_id,
      body.title ?? null,
      body.repo_owner ?? null,
      body.repo_name ?? null,
      body.base_branch ?? "main",
      body.organization_id,
      body.model ?? null,
      body.reasoning_effort ?? null,
      body.installation_id ?? null,
      body.actor_user_id ?? null,
      body.api_key_id ?? null,
      body.team_id ?? null,
      body.environment_profile_id ?? null,
    );

    this.sessionId = body.session_id;
    this.log.info("do.init", {
      organization_id: body.organization_id,
      repo_owner: body.repo_owner ?? null,
      repo_name: body.repo_name ?? null,
    });

    return new Response(JSON.stringify({ success: true, session_id: body.session_id }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
}

// Drop a file into the running sandbox's /workspace tree.
// Body: { path: string, content: string, encoding?: "utf-8" | "base64" }
// Behavior: locates the connected sandbox WS, sends a file_put command
// with a requestId, and waits for the bridge's file_put_ack.
private async handleFilePut(request: Request): Promise<Response> {
  let body: {
    path?: string;
    content?: string;
    encoding?: "utf-8" | "base64";
  };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!body.path || typeof body.path !== "string") {
    return new Response(JSON.stringify({ error: "path is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (typeof body.content !== "string") {
    return new Response(JSON.stringify({ error: "content must be a string" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  // 5 MB inline cap. Larger uploads should chunk or use object storage.
  if (body.content.length > 5 * 1024 * 1024) {
    return new Response(JSON.stringify({ error: "content too large (>5MB)" }), {
      status: 413,
      headers: { "Content-Type": "application/json" },
    });
  }

  const result = await this.sendFilePut(body.path, body.content, body.encoding ?? "utf-8");
  return new Response(JSON.stringify(result), {
    status: result.success ? 200 : result.error === "sandbox not connected" ? 409 : 502,
    headers: { "Content-Type": "application/json" },
  });
}

// Read a file from the running sandbox's /workspace tree.
// Query: ?path=<sandbox-relative path>. Sends a file_get command and waits
// for the bridge's file_get_ack. A missing file resolves content: null.
private async handleFileGet(request: Request): Promise<Response> {
  const path = new URL(request.url).searchParams.get("path") ?? "";
  if (!path) {
    return new Response(JSON.stringify({ error: "path is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const result = await this.sendFileGet(path);
  return new Response(JSON.stringify(result), {
    status: result.success ? 200 : result.error === "sandbox not connected" ? 409 : 502,
    headers: { "Content-Type": "application/json" },
  });
}

// Send a file_put command over the sandbox WS and resolve on file_put_ack.
// The reusable core shared by the HTTP handler and the BridgeSandboxFiles cloud
// adapter (the on-the-fly file-delivery seam). A control-plane -> sandbox HOST
// operation: it lands whether or not an agent prompt is in flight.
private sendFilePut(
  path: string,
  content: string,
  encoding: "utf-8" | "base64" = "utf-8",
): Promise<FilePutResult> {
  const sandboxSockets = this.ctx.getWebSockets("sandbox");
  if (sandboxSockets.length === 0) {
    return Promise.resolve({ success: false, error: "sandbox not connected" });
  }
  const ws = sandboxSockets[0];
  const requestId = crypto.randomUUID();
  const FILE_PUT_TIMEOUT_MS = 30_000;
  return new Promise<FilePutResult>((resolve) => {
    const timer = setTimeout(() => {
      this.pendingFileOps.delete(requestId);
      resolve({ success: false, error: "bridge ack timed out" });
    }, FILE_PUT_TIMEOUT_MS) as unknown as number;
    this.pendingFileOps.set(requestId, { resolve, timer });

    if (path.includes("auth.json") || path.includes("credentials.json")) {
      this.log.info("auth_json.write", {
        path,
        sandbox_id: this.sandboxId ?? null,
        session_id: this.sessionId ?? null,
      });
    }

    try {
      ws.send(JSON.stringify({ type: "file_put", requestId, path, content, encoding }));
    } catch (e) {
      clearTimeout(timer);
      this.pendingFileOps.delete(requestId);
      resolve({ success: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}

// Send a file_get command over the sandbox WS and resolve on file_get_ack.
// Symmetric to sendFilePut; backs BridgeSandboxFiles.getFile. A missing file
// resolves { success: true, content: null } (not an error).
private sendFileGet(path: string): Promise<FileGetResult> {
  const sandboxSockets = this.ctx.getWebSockets("sandbox");
  if (sandboxSockets.length === 0) {
    return Promise.resolve({ success: false, error: "sandbox not connected" });
  }
  const ws = sandboxSockets[0];
  const requestId = crypto.randomUUID();
  const FILE_GET_TIMEOUT_MS = 30_000;
  return new Promise<FileGetResult>((resolve) => {
    const timer = setTimeout(() => {
      this.pendingFileGets.delete(requestId);
      resolve({ success: false, error: "bridge ack timed out" });
    }, FILE_GET_TIMEOUT_MS) as unknown as number;
    this.pendingFileGets.set(requestId, { resolve, timer });

    try {
      ws.send(JSON.stringify({ type: "file_get", requestId, path }));
    } catch (e) {
      clearTimeout(timer);
      this.pendingFileGets.delete(requestId);
      resolve({ success: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}

// Build the cloud SandboxFiles delivery channel from the DO's bridge file
// commands. The narrow seam BridgeSandboxFiles depends on; the DO owns one
// sandbox, so the handle is informational (commands target this DO's sandbox WS).
private bridgeFileChannel(): BridgeFileChannel {
  return {
    putFile: (_handle, path, content, encoding) => this.sendFilePut(path, content, encoding),
    getFile: (_handle, path) => this.sendFileGet(path),
  };
}

// On-the-fly secret injection when the sandbox signals ready. Resolves the run's
// effective secrets through the capability-gated resolver (NOT a raw store) and
// delivers them as a dotenv via the bridge file channel. Best-effort: failures
// are logged, never thrown — injection must not wedge a healthy sandbox.
private async injectSecretsOnReady(): Promise<void> {
  const session = this.getSession();
  if (!session) return;
  try {
    const { secrets, canUseRuntime } = await this.resolveEffectiveTenantSecrets(
      this.env,
      session,
    );
    if (!canUseRuntime) return;
    if (Object.keys(secrets).length === 0) return;
    const sandboxId = this.sandboxId ?? session.id;
    const handle: SandboxHandle = {
      provider: "bridge",
      sandboxId,
      providerObjectId: sandboxId,
    };
    const files = new BridgeSandboxFiles(this.bridgeFileChannel());
    const result = await injectResolvedSecretsIntoSandbox({ files, handle, secrets });
    this.log.info("secrets.inject_on_ready", {
      session_id: session.id,
      path: result.path,
      count: result.injected.length,
    });
  } catch (err) {
    this.log.warn("secrets.inject_on_ready.failed", {
      session_id: session.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// HTTP-triggered sandbox spawn. Mirrors the WS `start` event but is
// callable from server-to-server clients (e.g. an email-service) that
// don't want to open a WebSocket just to send one frame.
private async handleStart(): Promise<Response> {
  const session = this.getSession();
  if (!session) {
    return new Response(
      JSON.stringify({ error: "session not initialized — call /init first" }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    );
  }
  if (!session.repo_owner || !session.repo_name) {
    return new Response(
      JSON.stringify({ error: "session missing repo_owner/repo_name" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // Fire-and-forget: spawnSandbox can take several seconds to call Modal.
  // Returning early lets the caller proceed to POST /messages without timing
  // out; sandbox readiness is observable via GET ?action=state.
  this.spawnSandbox(this.env).catch((err) => {
    this.log.error("sandbox.spawn.error", { error: err });
  });

  return new Response(JSON.stringify({ success: true, status: "spawning" }), {
    headers: { "Content-Type": "application/json" },
  });
}
}
// ── Additional Types ─────────────────────────────────────────────────────────
interface FilePutResult {
  success: boolean;
  error?: string;
  bytes?: number;
  path?: string;
}

interface FileGetResult {
  success: boolean;
  content?: string | null;
  error?: string;
}

interface SessionInfo {
  id: string;
  session_name: string | null;
  repo_owner: string;
  repo_name: string;
  base_branch: string;
  model: string | null;
  reasoning_effort: string | null;
  current_sha: string;
  organization_id: string;
  installation_id: number | null;
  /** The initiating principal (user) who created this run. Drives secret:use_runtime. */
  actor_user_id: string | null;
  /** Run's team scope (null until team-context threading lands). */
  team_id: string | null;
  /** environment_profile.id for environment-scoped secret resolution, if any. */
  environment_profile_id: string | null;
}

interface SmokeTestBridgeResult {
  success: boolean;
  response_snippet?: string;
  status?: number;
  error_class?: string;
  message?: string;
}

