import {
  pgTable,
  text,
  integer,
  bigserial,
  doublePrecision,
  timestamp,
  index,
} from "drizzle-orm/pg-core";

/**
 * Postgres (Neon + Hyperdrive) schema — authoritative, durable metadata store.
 *
 * This is the home for run records that must survive Durable Object hibernation
 * and reclamation. The per-session DO holds the authoritative-but-ephemeral run
 * data (session row, events, accumulated cost) in its private SQLite; on every
 * terminal transition (execution_complete / stop / delete) the DO flushes a
 * snapshot here so runs are queryable per tenant long after the DO is gone.
 *
 * ADR (v1 — Slice 4 / T1): run == session (1:1).
 *   The whole control plane is session-centric: a session owns the sandbox, the
 *   event log, the cost accumulator, the repo binding and the trace. Modelling a
 *   run as a session keeps the flush a single upsert and avoids inventing a run
 *   lifecycle that nothing produces yet. Message-level sub-runs (a "run" per
 *   prompt within a session) can be layered on later by adding a nullable
 *   `parent_run_id` + a synthetic run id without rewriting this table: existing
 *   rows keep `run_id == session id` and the 1:1 invariant degrades to "the
 *   session-level run". Recorded here so the next maintainer doesn't reverse it
 *   by accident. See docs/design/.../12-data-models/conceptual-schema.md.
 */

/**
 * One row per run (== session). Upserted on each terminal transition; `run_id`
 * is the session id so re-flushes are idempotent. Indexed on the columns the
 * accountability surface filters by: tenant, api key, trace.
 */
export const agentRuns = pgTable(
  "agent_runs",
  {
    /** = session id. Primary key → idempotent upsert from the DO flush. */
    runId: text("run_id").primaryKey(),
    /** organization_id — the tenant the run belongs to. Always set. */
    tenantId: text("tenant_id").notNull(),
    repoOwner: text("repo_owner"),
    repoName: text("repo_name"),
    baseBranch: text("base_branch"),
    /** The human who initiated the run (resolved user id), when known. */
    actorUserId: text("actor_user_id"),
    /** The API key that initiated the run, when created via an api-key principal. */
    apiKeyId: text("api_key_id"),
    /** completed | failed | stopped | deleted (terminal flush reason). */
    status: text("status").notNull(),
    prUrl: text("pr_url"),
    testsStatus: text("tests_status"),
    runtimeMs: integer("runtime_ms"),
    /** Accumulated model spend in USD (mirrors the DO's sandbox_state.total_cost). */
    modelSpendUsd: doublePrecision("model_spend_usd").default(0).notNull(),
    /** Hardwired to 'modal' until the SandboxProvider adapter lands (Slice 7). */
    sandboxProvider: text("sandbox_provider").default("modal").notNull(),
    /** Whole-stack trace id, for joining the run to its event/log trace. */
    traceId: text("trace_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    tenantIdx: index("agent_runs_tenant_idx").on(t.tenantId),
    apiKeyIdx: index("agent_runs_api_key_idx").on(t.apiKeyId),
    traceIdx: index("agent_runs_trace_idx").on(t.traceId),
  }),
);

/**
 * Append-only event log for a run, flushed alongside the run row. `data` is the
 * raw serialized DO event (JSON text). `seq` preserves DO-side ordering so a
 * reader can reconstruct the timeline without relying on `created_at` ties.
 */
export const agentRunEvents = pgTable(
  "agent_run_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => agentRuns.runId),
    tenantId: text("tenant_id").notNull(),
    type: text("type").notNull(),
    data: text("data"),
    seq: integer("seq").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    runIdx: index("agent_run_events_run_idx").on(t.runId),
    tenantIdx: index("agent_run_events_tenant_idx").on(t.tenantId),
  }),
);

/**
 * Review decisions on a run (T6 — the approval checkpoint / wow #9). Append-only
 * decision log: one row per approve / request-changes / discard action, so the
 * full review history is auditable. Tenant-scoped; the latest row is the run's
 * current review state. A run with no rows is "awaiting review".
 */
export const agentRunApprovals = pgTable(
  "agent_run_approvals",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => agentRuns.runId),
    tenantId: text("tenant_id").notNull(),
    /** The human reviewer (resolved user id), when a user principal decided. */
    reviewerUserId: text("reviewer_user_id"),
    /** The api-key that decided, when an api-key principal decided. */
    reviewerApiKeyId: text("reviewer_api_key_id"),
    /** approved | changes_requested | discarded */
    decision: text("decision").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    runIdx: index("agent_run_approvals_run_idx").on(t.runId),
    tenantIdx: index("agent_run_approvals_tenant_idx").on(t.tenantId),
  }),
);