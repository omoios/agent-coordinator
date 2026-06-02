import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { organization, user } from "./auth-schema";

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
