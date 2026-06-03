import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Schema } from "../db/schema";
import { auditLog } from "../db/app-schema";

export type AuditEvent = {
  organizationId: string;
  userId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: string;
  /** Per-event trace id; overrides the logger-bound one when set. */
  traceId?: string | null;
};

/** Well-known audit action names for secret/multi-tenant operations. */
export const AuditActions = {
  SECRET_CREATED: "secret.created",
  SECRET_UPDATED: "secret.updated",
  SECRET_DELETED: "secret.deleted",
  SECRET_DECRYPT_FAILED: "secret.decrypt_failed",
  SECRET_INJECTED: "secret.injected",
  SECRET_EXCLUDED: "secret.excluded",
  SECRET_REPO_OVERRIDE: "secret.repo_override",
  SECRET_CONFLICT_SHARED: "secret.conflict_shared",
  SECRET_FALLBACK_USED: "secret.fallback_used",
  AUTH_JSON_WRITE: "auth_json.write",
  AUTH_JSON_CLEANUP: "auth_json.cleanup",
  PROVIDER_SELECTED: "model.provider_selected",
  PROMPT_EXECUTED: "prompt.executed",
  PROMPT_ERROR: "prompt.provider_error",
  SMOKE_TEST_RUN: "smoke_test.run",
  COST_RECORDED: "cost.provider_recorded",
  INSTALLATION_LINKED: "installation.linked",
  INSTALLATION_REMOVED: "installation.removed",
  INSTALLATION_SUSPENDED: "installation.suspended",
  INSTALLATION_RELINK_BLOCKED: "installation.relink_blocked",
  ENTITLEMENT_DENIED: "entitlement.denied",
  ENTITLEMENT_ALLOWED: "entitlement.allowed",
  ENVIRONMENT_CREATED: "environment.created",
  ENVIRONMENT_UPDATED: "environment.updated",
  ENVIRONMENT_DELETED: "environment.deleted",
  RUN_CREATED: "run.created",
  SANDBOX_STARTED: "sandbox.started",
  KEY_CREATED: "api_key.created",
  KEY_RESTRICTION_DENIED: "api_key.restriction_denied",
  APPROVAL_GRANTED: "run.approval_granted",
} as const;

export type AuditAction = (typeof AuditActions)[keyof typeof AuditActions];

/**
 * @param traceId optional whole-stack correlation id bound to every row this
 *   logger writes (pass `c.get("correlation")?.trace_id` at a request handler).
 *   A per-event `traceId` overrides it; both default to null.
 */
export function createAuditLogger(db: DrizzleD1Database<Schema>, traceId?: string | null) {
  return {
    async log(event: AuditEvent): Promise<void> {
      await db.insert(auditLog).values({
        id: crypto.randomUUID(),
        organizationId: event.organizationId,
        userId: event.userId,
        action: event.action,
        targetType: event.targetType,
        targetId: event.targetId,
        metadata: event.metadata ?? null,
        traceId: event.traceId ?? traceId ?? null,
      });
    },

    /** Log a secret/multi-tenant event without blocking the caller. */
    logAsync(event: AuditEvent): void {
      this.log(event).catch(() => {
        // Intentionally swallowed — audit persistence must not block or crash
        // the request path. The structured log line already emitted via the
        // logger provides a fallback record.
      });
    },
  };
}

/** Inputs the sandbox.started audit needs from the DO session + spawn result. */
export type SandboxStartedInput = {
  session: { id: string; organization_id?: string | null; actor_user_id?: string | null };
  sandboxId?: string | null;
  providerObjectId?: string | null;
};

/**
 * Build the `sandbox.started` audit event, or `null` when the row MUST be
 * skipped. Gated on a real org + actor because `audit_log.user_id` is NOT NULL
 * with an FK to `user.id`: an api-key-only run (actor_user_id null) or a
 * `sandbox:*` smoke session (no org) would FK-violate, so we drop the row
 * rather than attempt a doomed insert. The metadata carries only ids — never a
 * token or credential. Pure + exported so the gate and the no-leak shape are
 * unit-testable without driving a live sandbox spawn.
 */
export function buildSandboxStartedAudit(input: SandboxStartedInput): AuditEvent | null {
  const { session } = input;
  if (!session.organization_id || !session.actor_user_id) return null;
  return {
    organizationId: session.organization_id,
    userId: session.actor_user_id,
    action: AuditActions.SANDBOX_STARTED,
    targetType: "session",
    targetId: session.id,
    metadata: JSON.stringify({
      sandbox_id: input.sandboxId ?? null,
      provider_object_id: input.providerObjectId ?? null,
    }),
  };
}

/** Inputs the run.approval_granted audit needs from the approval route. */
export type ApprovalGrantedInput = {
  /** The recorded decision; one of RUN_DECISIONS. */
  decision: string;
  organizationId: string;
  userId: string;
  /** The run id being decided on. */
  runId: string;
  reviewerApiKeyId?: string | null;
};

/**
 * Build the `run.approval_granted` audit event, or `null` when the decision is
 * NOT an actual grant. `changes_requested` / `discarded` are recorded review
 * decisions but they are not approvals, so they emit no grant row. Pure +
 * exported so the approved-only gate is unit-testable without the Postgres-backed
 * approval route (which otherwise gates the only test of this invariant).
 */
export function buildApprovalGrantedAudit(input: ApprovalGrantedInput): AuditEvent | null {
  if (input.decision !== "approved") return null;
  return {
    organizationId: input.organizationId,
    userId: input.userId,
    action: AuditActions.APPROVAL_GRANTED,
    targetType: "run",
    targetId: input.runId,
    metadata: JSON.stringify({
      decision: input.decision,
      reviewerApiKeyId: input.reviewerApiKeyId ?? null,
    }),
  };
}
