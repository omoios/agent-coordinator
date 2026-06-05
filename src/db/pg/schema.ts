import {
  pgTable,
  text,
  integer,
  bigserial,
  doublePrecision,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
} from "drizzle-orm/pg-core";
import type {
  ApiKeyRestrictions,
  ApiKeyLimits,
} from "../../lib/api-key-restrictions";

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
    /** Resolved sandbox provider name (e.g. "modal"). Set explicitly by the run
     *  flush — no DB default (provider-neutrality: the column never assumes Modal). */
    sandboxProvider: text("sandbox_provider").notNull(),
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
    // (run_id, seq) — design-pack mandate (12-data-models/conceptual-schema.md):
    // a reader reconstructs a run's timeline by run, ordered by seq, in one index
    // scan without sorting on created_at ties. UNIQUE so the ingestion-time event
    // sink can append idempotently via ON CONFLICT (run_id, seq) (Slice 7 / G2).
    runIdx: uniqueIndex("agent_run_events_run_idx").on(t.runId, t.seq),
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

/**
 * Per-API-key governance sidecar. The apikey IDENTITY lives in D1 (Better Auth
 * `apikey`); this table is its POLICY, kept in Postgres so the spawn safety gate
 * can enforce limits against the same store that holds `agent_runs` (spend,
 * concurrency, attribution) in one place rather than straddling D1 + PG.
 *
 * Keyed by the Better Auth apikey id (no FK — that row lives in a different
 * database). A missing row means "no restrictions, no limits" (preserves the
 * pre-policy behaviour of existing keys); the spawn gate treats "no row" and
 * "empty policy" the same. `jsonb` over a column-per-field so the policy shape
 * can evolve without a migration each time; add a GIN index later if "which keys
 * allow repo X" becomes a hot query.
 *
 * The `restrictions`/`limits` JSON shapes are the canonical `ApiKeyRestrictions`
 * / `ApiKeyLimits` from src/lib/api-key-restrictions.ts — the single definition
 * shared by the validator, normalizer, and spawn-gate enforcement.
 *
 * See docs/design/background-agent-platform/03-api-keys/key-scopes-and-restrictions.md.
 */
export const apiKeyPolicy = pgTable(
  "api_key_policy",
  {
    /** = Better Auth `apikey.id` (lives in D1). No cross-db FK. */
    apiKeyId: text("api_key_id").primaryKey(),
    /** organization_id — the tenant the key belongs to. Always set. */
    tenantId: text("tenant_id").notNull(),
    /** Declarative restrictions; null == unrestricted. */
    restrictions: jsonb("restrictions").$type<ApiKeyRestrictions>(),
    /** Quantitative caps; null == uncapped. */
    limits: jsonb("limits").$type<ApiKeyLimits>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    tenantIdx: index("api_key_policy_tenant_idx").on(t.tenantId),
  }),
);

/**
 * Environment profiles — reusable, repo-bound execution environments (base
 * image, package manager, command sets, declared secret keys). Postgres is the
 * authoritative store (moved here from D1). Tenant-scoped by `tenant_id` (=
 * organization_id); `team_id` is a logical reference to a D1 team (no cross-db
 * FK). Command/services/policy columns hold JSON text — the repo (de)serializes
 * them, mirroring the prior D1 shape; a jsonb migration is a later cleanup.
 *
 * `environment_profile.id` is the `scope_id` an environment-scoped secret binds
 * to (secrets live in D1; the binding is by id, validated against this table).
 */
export const environmentProfile = pgTable(
  "environment_profile",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    teamId: text("team_id"),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    name: text("name").notNull(), // e.g. 'staging', 'production', 'default'
    baseImage: text("base_image"),
    packageManager: text("package_manager"),
    installCommands: text("install_commands"), // JSON array
    setupCommands: text("setup_commands"), // JSON array
    testCommands: text("test_commands"), // JSON array
    lintCommands: text("lint_commands"), // JSON array
    buildCommands: text("build_commands"), // JSON array
    startCommands: text("start_commands"), // JSON array
    servicesJson: text("services_json"),
    requiredSecretsJson: text("required_secrets_json"), // declares expected secret keys
    generatedFilesJson: text("generated_files_json"),
    networkPolicyJson: text("network_policy_json"),
    validationStatus: text("validation_status").default("unverified").notNull(),
    lastVerifiedCommit: text("last_verified_commit"),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    tenantRepoNameUidx: uniqueIndex("environment_profile_tenant_repo_name_uidx").on(
      t.tenantId,
      t.repoOwner,
      t.repoName,
      t.name,
    ),
    tenantRepoIdx: index("environment_profile_tenant_repo_idx").on(
      t.tenantId,
      t.repoOwner,
      t.repoName,
    ),
  }),
);

/** Append-only snapshot history for a profile (one row per create/update). */
export const environmentProfileVersion = pgTable(
  "environment_profile_version",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    profileId: text("profile_id")
      .notNull()
      .references(() => environmentProfile.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshotJson: text("snapshot_json").notNull(),
    /** Modal Image ID of the pre-built composite image (user base + agent runtime layer). Set after a successful validation composite build; null if none was requested or the build failed. */
    providerImageId: text("provider_image_id"),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    profileIdx: index("environment_profile_version_profile_idx").on(t.profileId),
    versionUidx: uniqueIndex("environment_profile_version_uidx").on(t.profileId, t.version),
  }),
);

/**
 * One clean-sandbox validation run for a profile: clone the repo, run
 * install/setup/test/lint/build, score the result. The durable record the UI
 * polls and the source of a profile's verification history. Execution happens in
 * a throwaway Modal sandbox; results arrive via an HMAC callback that finalizes
 * the row (status + confidence).
 */
export const environmentSetupRun = pgTable(
  "environment_setup_run",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    profileId: text("profile_id")
      .notNull()
      .references(() => environmentProfile.id, { onDelete: "cascade" }),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    commitSha: text("commit_sha"),
    // queued | running | passed | failed | timed_out | error | cancelled
    status: text("status").default("queued").notNull(),
    confidenceScore: integer("confidence_score"),
    sandboxId: text("sandbox_id"),
    trigger: text("trigger").default("manual").notNull(), // manual | auto
    error: text("error"),
    createdByUserId: text("created_by_user_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    profileIdx: index("environment_setup_run_profile_idx").on(t.profileId),
    tenantIdx: index("environment_setup_run_tenant_idx").on(t.tenantId),
  }),
);

/**
 * Normalized, append-only event log for a setup run (the `environment.*`
 * taxonomy). The UI renders these in order; `sequence` is dense per run and
 * unique so a duplicate callback can't double-write.
 */
export const environmentSetupEvent = pgTable(
  "environment_setup_event",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: text("tenant_id").notNull(),
    setupRunId: text("setup_run_id")
      .notNull()
      .references(() => environmentSetupRun.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    eventType: text("event_type").notNull(),
    payloadJson: text("payload_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    runIdx: index("environment_setup_event_run_idx").on(t.setupRunId),
    seqUidx: uniqueIndex("environment_setup_event_seq_uidx").on(t.setupRunId, t.sequence),
  }),
);

/**
 * A discrete problem surfaced by a setup run (missing secret, failed command,
 * mocked service, …). Tied to the profile and, when known, the run that found
 * it. `severity` drives the UI; `status` tracks resolution.
 */
export const environmentIssue = pgTable(
  "environment_issue",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    profileId: text("profile_id")
      .notNull()
      .references(() => environmentProfile.id, { onDelete: "cascade" }),
    setupRunId: text("setup_run_id").references(() => environmentSetupRun.id, {
      onDelete: "cascade",
    }),
    kind: text("kind").notNull(),
    detail: text("detail"),
    severity: text("severity").default("warning").notNull(), // info | warning | blocking
    status: text("status").default("open").notNull(), // open | resolved
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    profileIdx: index("environment_issue_profile_idx").on(t.profileId),
    runIdx: index("environment_issue_run_idx").on(t.setupRunId),
  }),
);