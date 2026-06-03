/**
 * Expected control-plane surface — the machine-checkable "definition of done".
 *
 * This is the single source of truth the integration tests assert reality against
 * (see test/integration/surface-contract.test.ts) and the structured companion to
 * the prose spec in docs/platform-definition-of-done.md.
 *
 * Drift protection by construction: the scope taxonomy and audit-action names are
 * IMPORTED from src/ — if someone renames a scope or an action, this file (and the
 * tests that consume it) break at compile/run time rather than silently going stale.
 *
 * When a CAVEAT below is resolved (e.g. the public /v1 API lands, or entitlement
 * flips to enforce), the corresponding tripwire test in surface-contract.test.ts
 * flips RED on purpose — update this fixture when that happens.
 */
import { KNOWN_SCOPES, DEFAULT_SCOPES, type KnownScope } from "../../src/lib/require-scope";
import { AuditActions } from "../../src/lib/audit";

export { KNOWN_SCOPES, DEFAULT_SCOPES };
export type { KnownScope };

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type AuthMode = "public" | "authed";

export interface RouteSpec {
  method: HttpMethod;
  /** Path with `:param` placeholders, as registered in src/index.ts. */
  path: string;
  /** `public` = no requireAuth; `authed` = requireAuth runs first (anon → 401). */
  auth: AuthMode;
  /** requireScope(...) args — the api-key least-privilege gate. Humans bypass. */
  scope?: KnownScope[];
  /** requireCapability(resource, action) — the RBAC role gate (member.role). */
  capability?: { resource: string; action: string };
  /** api-key principals are refused 403 ("requires a browser session"). */
  humanOnly?: boolean;
  /** Owner role required (beyond scope) — currently only /api/audit. */
  ownerOnly?: boolean;
  /** Returns 404 outside local dev. */
  devOnly?: boolean;
  /** Authenticated by GitHub HMAC signature, not requireAuth. */
  hmac?: boolean;
  /** WebSocket upgrade route — excluded from the plain-fetch anon/scope sweeps. */
  websocket?: boolean;
  /**
   * Session sub-resource that forwards to the DO via resolveSessionAndDo, which
   * resolves (and 404s) the session id before the scope check. Excluded from the
   * scope-negative sweep (a fake id can 404 before requireScope fires); still
   * covered by the anon sweep (requireAuth is first).
   */
  subResource?: boolean;
  /** Happy-path success status for a well-formed authorized request. */
  success: number;
  notes?: string;
}

/**
 * Every route registered in src/index.ts, with its guards. Verified against the
 * source 2026-06-03 (line refs in notes are advisory, not asserted).
 */
export const ROUTES: readonly RouteSpec[] = [
  // ── Public / liveness ───────────────────────────────────────────────────
  { method: "GET", path: "/", auth: "public", success: 200, notes: "service banner" },
  { method: "GET", path: "/health", auth: "public", success: 200, notes: '{status:"ok"}' },
  { method: "GET", path: "/api/config", auth: "public", success: 200, notes: "sign-in capability probe" },
  { method: "GET", path: "/health/db", auth: "public", devOnly: true, success: 200, notes: "404 in prod" },
  { method: "POST", path: "/api/inject-test-session", auth: "public", devOnly: true, success: 200, notes: "404 in prod" },
  { method: "GET", path: "/accept-invitation/:id", auth: "public", success: 200, notes: "HTML; login-required for the action itself" },
  { method: "POST", path: "/api/webhooks/github", auth: "public", hmac: true, success: 200, notes: "always 200 ack; side effects gated on HMAC" },

  // ── Identity ────────────────────────────────────────────────────────────
  { method: "GET", path: "/api/me", auth: "authed", success: 200, notes: "{userId, organizationId}" },
  { method: "POST", path: "/api/me/api-key", auth: "authed", scope: ["keys:mint"], success: 200, notes: "raw key shown once" },

  // ── GitHub sub-API (human-only: api-key → 403) ───────────────────────────
  { method: "GET", path: "/api/me/github", auth: "authed", success: 200, notes: "link-status probe; no token returned" },
  { method: "GET", path: "/api/me/github/token", auth: "authed", humanOnly: true, success: 200, notes: "404 if not linked" },
  { method: "GET", path: "/api/me/github/repos", auth: "authed", humanOnly: true, success: 200, notes: "404 if not linked" },
  { method: "POST", path: "/api/me/github/repos", auth: "authed", humanOnly: true, success: 201 },
  { method: "GET", path: "/api/github/setup", auth: "authed", humanOnly: true, success: 302, notes: "installation bind; 409 cross-org relink guard" },

  // ── Sessions (CRUD) ──────────────────────────────────────────────────────
  { method: "POST", path: "/api/sessions", auth: "authed", scope: ["sessions:write"], capability: { resource: "session", action: "create" }, success: 201 },
  { method: "GET", path: "/api/sessions", auth: "authed", scope: ["sessions:read"], success: 200 },
  { method: "GET", path: "/api/sessions/:id", auth: "authed", scope: ["sessions:read"], success: 200, notes: "cross-org → 404" },
  { method: "PATCH", path: "/api/sessions/:id", auth: "authed", scope: ["sessions:write"], success: 200 },
  { method: "DELETE", path: "/api/sessions/:id", auth: "authed", scope: ["sessions:stop"], success: 204 },

  // ── Sessions (DO sub-resources) ──────────────────────────────────────────
  { method: "POST", path: "/api/sessions/:id/start", auth: "authed", scope: ["sessions:write"], subResource: true, success: 200 },
  { method: "POST", path: "/api/sessions/:id/stop", auth: "authed", scope: ["sessions:stop"], capability: { resource: "session", action: "stop" }, subResource: true, success: 200 },
  { method: "POST", path: "/api/sessions/:id/smoke-test", auth: "authed", scope: ["sessions:write"], subResource: true, success: 200 },
  { method: "POST", path: "/api/sessions/:id/files", auth: "authed", scope: ["sessions:write"], subResource: true, success: 200, notes: "409 if no sandbox" },
  { method: "POST", path: "/api/sessions/:id/messages", auth: "authed", scope: ["sessions:write"], subResource: true, success: 201 },
  { method: "GET", path: "/api/sessions/:id/messages", auth: "authed", scope: ["sessions:read"], subResource: true, success: 200 },
  { method: "GET", path: "/api/sessions/:id/messages/:messageId", auth: "authed", scope: ["sessions:read"], subResource: true, success: 200 },
  { method: "GET", path: "/api/sessions/:id/messages/:messageId/events", auth: "authed", scope: ["sessions:read"], subResource: true, success: 200 },
  { method: "GET", path: "/api/sessions/:id/ws", auth: "authed", capability: { resource: "session", action: "read" }, websocket: true, subResource: true, success: 101, notes: "browser client↔sandbox" },
  { method: "POST", path: "/api/sessions/:id/ws", auth: "authed", scope: ["sessions:connect"], websocket: true, subResource: true, success: 101, notes: "sandbox-bridge handshake" },

  // ── Runs ─────────────────────────────────────────────────────────────────
  { method: "GET", path: "/api/runs", auth: "authed", scope: ["runs:read"], capability: { resource: "run", action: "read" }, success: 200, notes: "Postgres/Hyperdrive; 503 if unbound" },
  { method: "GET", path: "/api/runs/:id", auth: "authed", scope: ["runs:read"], capability: { resource: "run", action: "read" }, success: 200 },
  { method: "POST", path: "/api/runs/:id/approval", auth: "authed", scope: ["runs:write"], success: 201, notes: "decision ∈ {approved,changes_requested,discarded}" },

  // ── Audit ────────────────────────────────────────────────────────────────
  { method: "GET", path: "/api/audit", auth: "authed", scope: ["audit:read"], ownerOnly: true, success: 200, notes: "owner-role gated (403 otherwise); last 50" },

  // ── Secrets ──────────────────────────────────────────────────────────────
  { method: "GET", path: "/api/secrets", auth: "authed", scope: ["secrets:read"], capability: { resource: "secret", action: "read_metadata" }, success: 200, notes: "names only" },
  { method: "PUT", path: "/api/secrets/:key", auth: "authed", scope: ["secrets:write"], capability: { resource: "secret", action: "create" }, success: 200 },
  { method: "DELETE", path: "/api/secrets/:key", auth: "authed", scope: ["secrets:write"], capability: { resource: "secret", action: "delete" }, success: 204 },

  // ── Environments ─────────────────────────────────────────────────────────
  { method: "GET", path: "/api/environments", auth: "authed", scope: ["environments:read"], capability: { resource: "environment", action: "read" }, success: 200 },
  { method: "POST", path: "/api/environments", auth: "authed", scope: ["environments:write"], capability: { resource: "environment", action: "create" }, success: 201, notes: "409 on dup" },
  { method: "GET", path: "/api/environments/:id", auth: "authed", scope: ["environments:read"], capability: { resource: "environment", action: "read" }, success: 200 },
  { method: "PUT", path: "/api/environments/:id", auth: "authed", scope: ["environments:write"], capability: { resource: "environment", action: "update" }, success: 200 },
  { method: "DELETE", path: "/api/environments/:id", auth: "authed", scope: ["environments:write"], capability: { resource: "environment", action: "delete" }, success: 204 },
  { method: "GET", path: "/api/environments/:id/secret-status", auth: "authed", scope: ["environments:read", "secrets:read"], capability: { resource: "secret", action: "read_metadata" }, success: 200, notes: "{required,present,missing} names only" },
];

/**
 * The audit actions that actually WRITE a row today (13 of ~30 defined). The rest
 * of the AuditActions enum emits structured logs only — do not assert audit rows
 * for them. See the Caveats in docs/platform-definition-of-done.md.
 */
export const WIRED_AUDIT_ACTIONS: readonly string[] = [
  AuditActions.KEY_CREATED,
  AuditActions.KEY_RESTRICTION_DENIED,
  AuditActions.APPROVAL_GRANTED,
  AuditActions.ENTITLEMENT_DENIED,
  AuditActions.RUN_CREATED,
  AuditActions.SECRET_UPDATED,
  AuditActions.SECRET_DELETED,
  AuditActions.ENVIRONMENT_CREATED,
  AuditActions.ENVIRONMENT_UPDATED,
  AuditActions.ENVIRONMENT_DELETED,
  AuditActions.INSTALLATION_LINKED,
  AuditActions.INSTALLATION_RELINK_BLOCKED,
  AuditActions.SANDBOX_STARTED,
];

/** Sandbox state machine (sandbox_state.status), in healthy order. */
export const SANDBOX_FSM = ["pending", "spawning", "connecting", "ready", "running", "stale", "stopped", "failed"] as const;

/** Session lifecycle FSM (session.status). */
export const SESSION_STATUS_FSM = ["created", "active", "completed", "failed"] as const;

/** FIFO message-queue row states — exactly 0 or 1 row may be `processing`. */
export const MESSAGE_QUEUE_STATES = ["pending", "processing", "completed", "failed"] as const;

/**
 * Env vars the system always controls — user secrets are filtered of these BEFORE
 * system values are applied, so system wins. Reordering re-opens privilege
 * escalation (see .opencode/rules/multi-tenant-invariants.md). Mirror of
 * RESERVED_SYSTEM_KEYS in src/do/session-do.ts.
 */
export const RESERVED_SYSTEM_KEYS = [
  "SANDBOX_ID",
  "CONTROL_PLANE_URL",
  "SANDBOX_AUTH_TOKEN",
  "REPO_OWNER",
  "REPO_NAME",
  "PYTHONUNBUFFERED",
] as const;

/**
 * Spec-promised behaviors that are NOT wired today. Each has a tripwire test in
 * surface-contract.test.ts that flips RED when the gap closes — the signal to
 * update this fixture. Distinguishes "design target" from "observable today".
 */
export interface Caveat {
  id: string;
  summary: string;
  evidence: string;
  tripwire?: string;
}

export const CAVEATS: readonly Caveat[] = [
  {
    id: "no-v1-public-api",
    summary: "No public /v1 API. Only internal /api/* exists; the 'spawn an agent via an API call' external surface is unbuilt.",
    evidence: "src/index.ts has no /v1/* routes; design pack docs/design/background-agent-platform/11-api-surface/ describes them.",
    tripwire: "GET /v1/agent-runs returns 404",
  },
  {
    id: "env-profiles-no-runtime-effect",
    summary: "Environment profiles have ZERO runtime effect. doSpawn never reads the profile row; base_image/setup/snapshot are not threaded. CRUD-only metadata.",
    evidence: "src/do/session-do.ts doSpawn/createConfig hardcode Modal args.",
    tripwire: "Creating a session with environment_profile_id still spawns with default config (cannot assert without a real spawn — documented only).",
  },
  {
    id: "entitlement-shadow-mode",
    summary: "Repo entitlement is shadow-mode: a denied repo is audit-logged (entitlement.denied) but still allowed to spawn.",
    evidence: "ENTITLEMENT_ENFORCE defaults to 'shadow' (src/do/session-do.ts).",
    tripwire: "Owner can create a session for a repo with NO installation → 201 (not blocked).",
  },
  {
    id: "warm-repo-image-cron-dead",
    summary: "Warm repo-image cron is dead. repo_images table does not exist; no scheduled handler is exported.",
    evidence: "No repo_images in src/db/app-schema.ts; src/index.ts default export is the app only (no { scheduled }).",
  },
  {
    id: "sandbox-provider-deferred",
    summary: "SandboxProvider abstraction is deferred; Modal is hardwired.",
    evidence: "callModalCreateSandbox in src/do/session-do.ts; the interface lives only in .claude/skills/provider-adapter-contract/.",
  },
  {
    id: "audit-partially-wired",
    summary: "17 of ~30 AuditActions emit structured logs only, not rows. audit_log has no trace_id column.",
    evidence: "src/lib/audit.ts AuditActions enum; WIRED_AUDIT_ACTIONS above is the writing subset.",
  },
  {
    id: "rbac-gaps-on-sessions-runs",
    summary: "requireCapability is wired only on secret/environment routes + session:stop. Session create/delete and run read have no role gate (any member).",
    evidence: "ROUTES above: capability is absent on POST/DELETE /api/sessions.",
  },
  {
    id: "api-key-restrictions-create-time-only",
    summary: "API-key restrictions are enforced only at session-create (checkRepoRestriction); no per-request/runtime enforcement, limits_json not enforced.",
    evidence: "checkRepoRestriction at session-create in src/index.ts.",
  },
  {
    id: "ack-no-persistence-dedup",
    summary: "Re-delivered critical events are NOT deduped at the persistence layer. The ackId (session-do.ts:534) drives the in-memory pendingAcks ack-back protocol (:544/:667), but persistEvent (:650) always INSERTs a fresh-UUID row with no ON CONFLICT on ackId. A bridge that re-sends after a missed ack therefore produces a DUPLICATE event row — the DoD 'deduped on ackId' is true for the in-flight ack map, not for persisted history.",
    evidence: "src/do/session-do.ts:534-545 (ackId + pendingAcks), :650 persistEvent always-insert (no ON CONFLICT).",
  },
  {
    id: "push-complete-no-artifacts-row",
    summary: "push_complete events do NOT write an artifacts row. Only the `artifact` event type inserts into artifacts (session-do.ts:587); push_complete is merely persisted + acked. There is also no DO read route for the artifacts table. The PR URL travels on the event stream, not via a queryable artifact.",
    evidence: "src/do/session-do.ts:383 (push_complete only in CRITICAL_EVENT_TYPES), :587 artifacts INSERT lives in the `artifact` case; grep shows no push_complete write and no GET /artifacts.",
  },
];
