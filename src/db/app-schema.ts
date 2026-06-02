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
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    index("audit_log_org_created_idx").on(table.organizationId, table.createdAt),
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
    repoOwner: text("repo_owner"),
    repoName: text("repo_name"),
    excludedRepos: text("excluded_repos"),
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
    uniqueIndex("tenant_secret_org_key_idx")
      .on(table.organizationId, table.key)
      .where(sql`${table.repoOwner} is null`),
    uniqueIndex("tenant_secret_repo_key_idx")
      .on(table.organizationId, table.repoOwner, table.repoName, table.key)
      .where(sql`${table.repoOwner} is not null`),
    index("tenant_secret_organization_id_idx").on(table.organizationId),
    index("tenant_secret_repo_scope_idx").on(
      table.organizationId,
      table.repoOwner,
      table.repoName,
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
