import { sql } from "drizzle-orm";
import {
	doublePrecision,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Postgres (over Hyperdrive) app-data tables.
 *
 * These are the canonical, live tables for the PG-backed data plane, accessed
 * via getPgDb / withPgDb (src/db/pg/pool.ts). Better Auth AND all app data
 * share this single Postgres database — there is no separate D1 / Neon-Auth
 * database for these tables. The Better Auth tables (organization, user, team)
 * live in `src/db/pg/auth-schema.ts` within the same DB; cross-table FK
 * references to them are omitted here only to keep this file self-contained
 * (the columns still carry organization_id / user_id / team_id values). FK
 * references within this file (e.g. secret_version → tenant_secret) are
 * preserved.
 *
 * Environment-profile tables (environment_profile, environment_profile_version,
 * environment_setup_run, environment_setup_event, environment_issue) already
 * live in `src/db/pg/schema.ts` — they are NOT duplicated here.
 *
 * These tables were originally migrated from the SQLite/D1 schema; the
 * historical sqlite-core → pg-core type mapping that produced them:
 *   sqliteTable           → pgTable
 *   integer({mode:"timestamp_ms"})  → timestamp({ withTimezone: true })
 *   real("amount")        → doublePrecision("amount")
 *   sql`(cast(unixepoch…))` default → defaultNow()
 *   $onUpdate(…)          → defaultNow() (no $onUpdate — matches existing PG convention)
 *   text({enum: […]})     → text() with comment (matching existing PG style)
 */

// ── session_index ────────────────────────────────────────────────────────────
// One row per session, scoped to an organization. Created via POST /init or
// sandbox-only POST /api/sessions.

export const sessionIndex = pgTable(
	"session_index",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		createdByUserId: text("created_by_user_id").notNull(),
		title: text("title").notNull(),
		status: text("status").notNull().default("active"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [index("session_index_organization_id_idx").on(t.organizationId)],
);

// ── audit_log ────────────────────────────────────────────────────────────────
// Append-only action log, tenant-scoped. Writes are non-blocking — failures
// are caught and swallowed so the primary operation never depends on audit
// success.

export const auditLog = pgTable(
	"audit_log",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		userId: text("user_id").notNull(),
		action: text("action").notNull(),
		targetType: text("target_type").notNull(),
		targetId: text("target_id").notNull(),
		metadata: text("metadata"),
		// Whole-stack correlation id (x-trace-id), stamped at write time so an audit
		// row can be joined to the edge→DO→Modal log stream directly instead of by
		// timestamp. Nullable: DO-originated writes have no request correlation.
		traceId: text("trace_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		index("audit_log_org_created_idx").on(t.organizationId, t.createdAt),
		index("audit_log_trace_idx").on(t.traceId),
	],
);

// ── tenant_secret ────────────────────────────────────────────────────────────
// SECURITY-SENSITIVE: per-tenant AES-GCM encrypted secrets, scoped by
// scope_type + scope_id. The partial unique indexes below are load-bearing:
// they enforce one secret per (org, scope_type, scope_id, key) tuple. PG
// treats NULLs as distinct in a plain UNIQUE index (same as SQLite), so the
// split on scope_id IS NULL vs IS NOT NULL is required to prevent duplicate
// org-scoped (scope_id IS NULL) rows from slipping through.

export const tenantSecret = pgTable(
	"tenant_secret",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		key: text("key").notNull(),
		encryptedValue: text("encrypted_value").notNull(),
		keyVersion: integer("key_version").notNull().default(1),
		keyId: text("key_id").notNull(),
		iv: text("iv").notNull(),
		tag: text("tag").notNull(),
		// Lifecycle status: 'active' | 'disabled' | 'revoked'. NULL means active
		// (legacy/pre-migration rows). Nullable with no DB default on purpose — a
		// default would only stamp new rows, so the read filter must tolerate NULL
		// regardless. NOT part of any unique index: status is mutated in place on the
		// single per-(org,scope_type,scope_id,key) row, never used to discriminate a
		// second row (which would trip the partial unique indexes below).
		status: text("status"),
		repoOwner: text("repo_owner"),
		repoName: text("repo_name"),
		excludedRepos: text("excluded_repos"),
		// ── Generalized scope model (secrets plan Phase 4) ──────────────────────
		// scope_type: 'org' | 'team' | 'repo' | 'environment' | 'user' | 'run'.
		// scope_id: the id of the scoped entity (e.g. 'owner/name' for repo,
		//   environment_profile.id for environment, team.id for team, user.id for
		//   user, run id for run). NULL for org-root secrets. The legacy
		//   repo_owner/repo_name/excluded_repos columns are kept this phase as a
		//   dual-read window — do NOT drop them.
		scopeType: text("scope_type"),
		scopeId: text("scope_id"),
		exclusions: text("exclusions"), // JSON list of scope refs to withhold
		createdByUserId: text("created_by_user_id").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		// Legacy org-level uniqueness. Narrowed to `scope_id is null` so the new
		// non-repo scopes (team/environment/user/run) — which also carry
		// repo_owner IS NULL but a non-null scope_id — are not wrongly collapsed
		// onto a single (org, key) row during the dual-read window. True org-root
		// rows (legacy and backfilled) keep repo_owner IS NULL AND scope_id IS NULL.
		uniqueIndex("tenant_secret_org_key_idx")
			.on(t.organizationId, t.key)
			.where(sql`${t.repoOwner} is null and ${t.scopeId} is null`),
		uniqueIndex("tenant_secret_repo_key_idx")
			.on(t.organizationId, t.repoOwner, t.repoName, t.key)
			.where(sql`${t.repoOwner} is not null`),
		index("tenant_secret_organization_id_idx").on(t.organizationId),
		index("tenant_secret_repo_scope_idx").on(
			t.organizationId,
			t.repoOwner,
			t.repoName,
		),
		// ── Scope-tuple uniqueness (mirrors the repo_owner partial-index pattern) ─
		// One row per (org, scope_type, scope_id, key). Two partial indexes split
		// on scope_id NULL-ness because PG treats NULLs as distinct in a plain
		// UNIQUE index, which would let duplicate org-scoped rows slip through.
		uniqueIndex("tenant_secret_scope_org_key_idx")
			.on(t.organizationId, t.scopeType, t.key)
			.where(sql`${t.scopeId} is null`),
		uniqueIndex("tenant_secret_scope_id_key_idx")
			.on(t.organizationId, t.scopeType, t.scopeId, t.key)
			.where(sql`${t.scopeId} is not null`),
		index("tenant_secret_scope_idx").on(
			t.organizationId,
			t.scopeType,
			t.scopeId,
		),
		index("tenant_secret_org_key_lookup_idx").on(t.organizationId, t.key),
	],
);

// ── secret_versions ─────────────────────────────────────────────────────────
// Append-only history of every secret write. `version` is monotonic per
// secret_id. The live ciphertext stays on tenant_secret; this table backs
// rotation history and rollback.

export const secretVersion = pgTable(
	"secret_versions",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		secretId: text("secret_id")
			.notNull()
			.references(() => tenantSecret.id, { onDelete: "cascade" }),
		version: integer("version").notNull(),
		encryptedValue: text("encrypted_value").notNull(),
		keyVersion: integer("key_version").notNull(),
		keyId: text("key_id").notNull(),
		iv: text("iv").notNull(),
		tag: text("tag").notNull(),
		createdByUserId: text("created_by_user_id").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		rotatedReason: text("rotated_reason"),
	},
	(t) => [
		uniqueIndex("secret_versions_secret_version_uidx").on(
			t.secretId,
			t.version,
		),
		index("secret_versions_secret_idx").on(t.secretId),
		index("secret_versions_org_idx").on(t.organizationId),
	],
);

// ── secret_access_policies ──────────────────────────────────────────────────
// Per-secret allowlist narrowing. If ANY rows exist for a secret, only the
// listed principals get the listed capability; otherwise role grants apply.

export const secretAccessPolicy = pgTable(
	"secret_access_policies",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		secretId: text("secret_id")
			.notNull()
			.references(() => tenantSecret.id, { onDelete: "cascade" }),
		principalType: text("principal_type").notNull(), // 'role' | 'team' | 'user'
		principalId: text("principal_id").notNull(),
		capability: text("capability").notNull(), // 'read_metadata' | 'use_runtime'
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		index("secret_access_policies_secret_idx").on(t.secretId),
		index("secret_access_policies_org_idx").on(t.organizationId),
		uniqueIndex("secret_access_policies_uidx").on(
			t.secretId,
			t.principalType,
			t.principalId,
			t.capability,
		),
	],
);

// ── provider_usage ──────────────────────────────────────────────────────────
// Accumulated per-provider spend for a session. The DO flushes rows here on
// terminal session transitions so spend is queryable per tenant.

export const providerUsage = pgTable(
	"provider_usage",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		sessionId: text("session_id"),
		sandboxId: text("sandbox_id"),
		provider: text("provider").notNull(),
		model: text("model").notNull(),
		amount: doublePrecision("amount").notNull(),
		messageId: text("message_id"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		index("provider_usage_org_created_idx").on(t.organizationId, t.createdAt),
		index("provider_usage_session_idx").on(t.sessionId),
	],
);

// ── github_installation ────────────────────────────────────────────────────
// Binds a GitHub App installation to one of our organizations. The binding is
// established at install time via the App Setup URL redirect (cookie-authed),
// and kept fresh by the inbound GitHub webhook. This is the source of truth for
// "which repos may this org run agents against" — entitlement.

export const githubInstallation = pgTable(
	"github_installation",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id").notNull(),
		installationId: integer("installation_id").notNull().unique(), // GitHub numeric App installation id — unique needed for FK reference
		accountLogin: text("account_login").notNull(), // org/user the App is installed on
		accountType: text("account_type").notNull(), // 'Organization' | 'User'
		repositorySelection: text("repository_selection").notNull(), // 'all' | 'selected'
		suspendedAt: timestamp("suspended_at", { withTimezone: true }),
		createdByUserId: text("created_by_user_id").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		// No uniqueIndex on installationId — .unique() on the column field
		// above creates the UNIQUE constraint that FK references need.
		index("github_installation_org_idx").on(t.organizationId),
		index("github_installation_account_idx").on(t.accountLogin),
	],
);

// ── installation_repository ──────────────────────────────────────────────────
// The repos an installation grants access to (materialized from GitHub, kept
// fresh by the webhook). Keyed on the numeric installation_id (UNIQUE on
// github_installation) so webhook upserts — which carry installation.id, not our
// UUID — are trivial.

export const installationRepository = pgTable(
	"installation_repository",
	{
		id: text("id").primaryKey(),
		installationId: integer("installation_id")
			.notNull()
			.references(() => githubInstallation.installationId, {
				onDelete: "cascade",
			}),
		repoOwner: text("repo_owner").notNull(), // == account_login in practice
		repoName: text("repo_name").notNull(),
		githubRepoId: integer("github_repo_id"), // GitHub numeric repo id; survives renames
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		uniqueIndex("installation_repository_repo_uidx").on(
			t.installationId,
			t.repoOwner,
			t.repoName,
		),
		index("installation_repository_owner_name_idx").on(t.repoOwner, t.repoName),
	],
);
