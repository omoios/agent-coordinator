import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organization, user, team } from "./auth-schema";

export const sessionIndex = sqliteTable(
  "session_index",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("session_index_organization_id_idx").on(table.organizationId)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    metadata: text("metadata"),
    // Whole-stack correlation id (x-trace-id), stamped at write time so an audit
    // row can be joined to the edge→DO→Modal log stream directly instead of by
    // timestamp. Nullable: DO-originated writes have no request correlation.
    traceId: text("trace_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("audit_log_org_created_idx").on(table.organizationId, table.createdAt),
    index("audit_log_trace_idx").on(table.traceId),
  ],
);

export const tenantSecret = sqliteTable(
  "tenant_secret",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    encryptedValue: text("encrypted_value").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    keyId: text("key_id").notNull(),
    iv: text("iv").notNull(),
    tag: text("tag").notNull(),
    // Lifecycle status: 'active' | 'disabled' | 'revoked'. NULL means active
    // (legacy/pre-migration rows). Nullable with NO db default on purpose — a
    // default would only stamp new rows, so the read filter must tolerate NULL
    // regardless. NOT part of any unique index: status is mutated in place on the
    // single per-(org,scope_type,scope_id,key) row, never used to discriminate a
    // second row (which would trip the partial unique indexes below).
    status: text("status", { enum: ["active", "disabled", "revoked"] }),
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
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    // Legacy org-level uniqueness. Narrowed to `scope_id is null` so the new
    // non-repo scopes (team/environment/user/run) — which also carry
    // repo_owner IS NULL but a non-null scope_id — are not wrongly collapsed
    // onto a single (org, key) row during the dual-read window. True org-root
    // rows (legacy and backfilled) keep repo_owner IS NULL AND scope_id IS NULL.
    uniqueIndex("tenant_secret_org_key_idx")
      .on(table.organizationId, table.key)
      .where(sql`${table.repoOwner} is null and ${table.scopeId} is null`),
    uniqueIndex("tenant_secret_repo_key_idx")
      .on(table.organizationId, table.repoOwner, table.repoName, table.key)
      .where(sql`${table.repoOwner} is not null`),
    index("tenant_secret_organization_id_idx").on(table.organizationId),
    index("tenant_secret_repo_scope_idx").on(
      table.organizationId,
      table.repoOwner,
      table.repoName,
    ),
    // ── Scope-tuple uniqueness (mirrors the repo_owner partial-index pattern) ─
    // One row per (org, scope_type, scope_id, key). Two partial indexes split
    // on scope_id NULL-ness because SQLite treats NULLs as distinct in a plain
    // UNIQUE index, which would let duplicate org-scoped rows slip through.
    uniqueIndex("tenant_secret_scope_org_key_idx")
      .on(table.organizationId, table.scopeType, table.key)
      .where(sql`${table.scopeId} is null`),
    uniqueIndex("tenant_secret_scope_id_key_idx")
      .on(table.organizationId, table.scopeType, table.scopeId, table.key)
      .where(sql`${table.scopeId} is not null`),
    index("tenant_secret_scope_idx").on(
      table.organizationId,
      table.scopeType,
      table.scopeId,
    ),
    index("tenant_secret_org_key_lookup_idx").on(table.organizationId, table.key),
  ],
);

// ── secret_versions ─────────────────────────────────────────────────────────
// Append-only history of every secret write. `version` is monotonic per
// secret_id. The live ciphertext stays on tenant_secret; this table backs
// rotation history and rollback.
export const secretVersion = sqliteTable(
  "secret_versions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    secretId: text("secret_id")
      .notNull()
      .references(() => tenantSecret.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    encryptedValue: text("encrypted_value").notNull(),
    keyVersion: integer("key_version").notNull(),
    keyId: text("key_id").notNull(),
    iv: text("iv").notNull(),
    tag: text("tag").notNull(),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    rotatedReason: text("rotated_reason"),
  },
  (table) => [
    uniqueIndex("secret_versions_secret_version_uidx").on(
      table.secretId,
      table.version,
    ),
    index("secret_versions_secret_idx").on(table.secretId),
    index("secret_versions_org_idx").on(table.organizationId),
  ],
);

// ── secret_access_policies ──────────────────────────────────────────────────
// Per-secret allowlist narrowing. If ANY rows exist for a secret, only the
// listed principals get the listed capability; otherwise role grants apply.
export const secretAccessPolicy = sqliteTable(
  "secret_access_policies",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    secretId: text("secret_id")
      .notNull()
      .references(() => tenantSecret.id, { onDelete: "cascade" }),
    principalType: text("principal_type").notNull(), // 'role' | 'team' | 'user'
    principalId: text("principal_id").notNull(),
    capability: text("capability").notNull(), // 'read_metadata' | 'use_runtime'
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("secret_access_policies_secret_idx").on(table.secretId),
    index("secret_access_policies_org_idx").on(table.organizationId),
    uniqueIndex("secret_access_policies_uidx").on(
      table.secretId,
      table.principalType,
      table.principalId,
      table.capability,
    ),
  ],
);

export const providerUsage = sqliteTable(
  "provider_usage",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    sessionId: text("session_id"),
    sandboxId: text("sandbox_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    amount: real("amount").notNull(),
    messageId: text("message_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("provider_usage_org_created_idx").on(table.organizationId, table.createdAt),
    index("provider_usage_session_idx").on(table.sessionId),
  ],
);

// ── github_installation ────────────────────────────────────────────────────
// Binds a GitHub App installation to one of our organizations. The binding is
// established at install time via the App Setup URL redirect (cookie-authed),
// and kept fresh by the inbound GitHub webhook. This is the source of truth for
// "which repos may this org run agents against" — entitlement.
export const githubInstallation = sqliteTable(
  "github_installation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    installationId: integer("installation_id").notNull(), // GitHub numeric App installation id
    accountLogin: text("account_login").notNull(), // org/user the App is installed on
    accountType: text("account_type").notNull(), // 'Organization' | 'User'
    repositorySelection: text("repository_selection").notNull(), // 'all' | 'selected'
    suspendedAt: integer("suspended_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("github_installation_installation_id_uidx").on(table.installationId),
    index("github_installation_org_idx").on(table.organizationId),
    index("github_installation_account_idx").on(table.accountLogin),
  ],
);

// ── installation_repository ──────────────────────────────────────────────────
// The repos an installation grants access to (materialized from GitHub, kept
// fresh by the webhook). Keyed on the numeric installation_id (UNIQUE on
// github_installation) so webhook upserts — which carry installation.id, not our
// UUID — are trivial.
export const installationRepository = sqliteTable(
  "installation_repository",
  {
    id: text("id").primaryKey(),
    installationId: integer("installation_id")
      .notNull()
      .references(() => githubInstallation.installationId, { onDelete: "cascade" }),
    repoOwner: text("repo_owner").notNull(), // == account_login in practice
    repoName: text("repo_name").notNull(),
    githubRepoId: integer("github_repo_id"), // GitHub numeric repo id; survives renames
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("installation_repository_repo_uidx").on(
      table.installationId,
      table.repoOwner,
      table.repoName,
    ),
    index("installation_repository_owner_name_idx").on(table.repoOwner, table.repoName),
  ],
);

// ── Environment profiles ──────────────────────────────────────────────────────
// A reusable, repo-bound execution environment (base image, package manager,
// command sets, required secret keys). `environment_profiles.id` is the
// `scope_id` an environment-scoped secret binds to (secrets plan Phase 4).
export const environmentProfile = sqliteTable(
  "environment_profile",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    teamId: text("team_id").references(() => team.id, { onDelete: "set null" }),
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
    lastVerifiedAt: integer("last_verified_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("environment_profile_org_repo_name_uidx").on(
      table.organizationId,
      table.repoOwner,
      table.repoName,
      table.name,
    ),
    index("environment_profile_org_repo_idx").on(
      table.organizationId,
      table.repoOwner,
      table.repoName,
    ),
  ],
);

export const environmentProfileVersion = sqliteTable(
  "environment_profile_version",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => environmentProfile.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshotJson: text("snapshot_json").notNull(),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("environment_profile_version_profile_idx").on(table.profileId),
    uniqueIndex("environment_profile_version_uidx").on(table.profileId, table.version),
  ],
);

export const environmentIssue = sqliteTable(
  "environment_issue",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => environmentProfile.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    detail: text("detail"),
    status: text("status").default("open").notNull(), // 'open' | 'resolved'
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [index("environment_issue_profile_idx").on(table.profileId)],
);
