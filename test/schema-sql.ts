/**
 * Shared test schema. The drizzle migrations are not auto-applied in the
 * vitest-pool-workers setup, so tests create the schema explicitly in their
 * beforeAll. This is the single source of truth (previously inlined in
 * route.test.ts). All statements use IF NOT EXISTS so it is safe to apply
 * across the shared (isolatedStorage: false) D1.
 *
 * Keep in sync with src/db/{auth-schema,app-schema}.ts + drizzle/*.sql.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS \`user\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`name\` text NOT NULL,
  \`email\` text NOT NULL,
  \`email_verified\` integer DEFAULT false NOT NULL,
  \`image\` text,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`role\` text DEFAULT 'user',
  \`banned\` integer DEFAULT false,
  \`ban_reason\` text,
  \`ban_expires\` integer
);
CREATE UNIQUE INDEX IF NOT EXISTS \`user_email_unique\` ON \`user\` (\`email\`);

CREATE TABLE IF NOT EXISTS \`organization\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`name\` text NOT NULL,
  \`slug\` text NOT NULL,
  \`logo\` text,
  \`created_at\` integer NOT NULL,
  \`metadata\` text
);
CREATE UNIQUE INDEX IF NOT EXISTS \`organization_slug_unique\` ON \`organization\` (\`slug\`);

CREATE TABLE IF NOT EXISTS \`account\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`account_id\` text NOT NULL,
  \`provider_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`access_token\` text,
  \`refresh_token\` text,
  \`id_token\` text,
  \`access_token_expires_at\` integer,
  \`refresh_token_expires_at\` integer,
  \`scope\` text,
  \`password\` text,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer NOT NULL,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`account_userId_idx\` ON \`account\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`invitation\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`email\` text NOT NULL,
  \`role\` text,
  \`status\` text DEFAULT 'pending' NOT NULL,
  \`expires_at\` integer NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`inviter_id\` text NOT NULL,
  \`team_id\` text,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`inviter_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`invitation_organizationId_idx\` ON \`invitation\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`invitation_email_idx\` ON \`invitation\` (\`email\`);

CREATE TABLE IF NOT EXISTS \`member\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`role\` text DEFAULT 'member' NOT NULL,
  \`created_at\` integer NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`member_organizationId_idx\` ON \`member\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`member_userId_idx\` ON \`member\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`team\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`name\` text NOT NULL,
  \`organization_id\` text NOT NULL,
  \`created_at\` integer NOT NULL,
  \`updated_at\` integer,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`team_organizationId_idx\` ON \`team\` (\`organization_id\`);

CREATE TABLE IF NOT EXISTS \`team_member\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`team_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`created_at\` integer NOT NULL,
  FOREIGN KEY (\`team_id\`) REFERENCES \`team\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`team_member_teamId_idx\` ON \`team_member\` (\`team_id\`);
CREATE INDEX IF NOT EXISTS \`team_member_userId_idx\` ON \`team_member\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`session\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`expires_at\` integer NOT NULL,
  \`token\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer NOT NULL,
  \`ip_address\` text,
  \`user_agent\` text,
  \`user_id\` text NOT NULL,
  \`active_organization_id\` text,
  \`active_team_id\` text,
  \`impersonated_by\` text,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`session_token_unique\` ON \`session\` (\`token\`);
CREATE INDEX IF NOT EXISTS \`session_userId_idx\` ON \`session\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`verification\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`identifier\` text NOT NULL,
  \`value\` text NOT NULL,
  \`expires_at\` integer NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
CREATE INDEX IF NOT EXISTS \`verification_identifier_idx\` ON \`verification\` (\`identifier\`);

CREATE TABLE IF NOT EXISTS \`session_index\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`created_by_user_id\` text NOT NULL,
  \`title\` text NOT NULL,
  \`status\` text DEFAULT 'active' NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`session_index_organization_id_idx\` ON \`session_index\` (\`organization_id\`);

CREATE TABLE IF NOT EXISTS \`audit_log\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`action\` text NOT NULL,
  \`target_type\` text NOT NULL,
  \`target_id\` text NOT NULL,
  \`metadata\` text,
  \`trace_id\` text,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`audit_log_org_created_idx\` ON \`audit_log\` (\`organization_id\`,\`created_at\`);
CREATE INDEX IF NOT EXISTS \`audit_log_trace_idx\` ON \`audit_log\` (\`trace_id\`);

CREATE TABLE IF NOT EXISTS \`tenant_secret\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`key\` text NOT NULL,
  \`encrypted_value\` text NOT NULL,
  \`key_version\` integer DEFAULT 1 NOT NULL,
  \`key_id\` text NOT NULL,
  \`iv\` text NOT NULL,
  \`tag\` text NOT NULL,
  \`status\` text,
  \`repo_owner\` text,
  \`repo_name\` text,
  \`excluded_repos\` text,
  \`scope_type\` text,
  \`scope_id\` text,
  \`exclusions\` text,
  \`created_by_user_id\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`tenant_secret_org_key_idx\` ON \`tenant_secret\` (\`organization_id\`,\`key\`) WHERE \`repo_owner\` IS NULL AND \`scope_id\` IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS \`tenant_secret_repo_key_idx\` ON \`tenant_secret\` (\`organization_id\`,\`repo_owner\`,\`repo_name\`,\`key\`) WHERE \`repo_owner\` IS NOT NULL;
CREATE INDEX IF NOT EXISTS \`tenant_secret_organization_id_idx\` ON \`tenant_secret\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`tenant_secret_repo_scope_idx\` ON \`tenant_secret\` (\`organization_id\`,\`repo_owner\`,\`repo_name\`);
CREATE UNIQUE INDEX IF NOT EXISTS \`tenant_secret_scope_org_key_idx\` ON \`tenant_secret\` (\`organization_id\`,\`scope_type\`,\`key\`) WHERE \`scope_id\` IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS \`tenant_secret_scope_id_key_idx\` ON \`tenant_secret\` (\`organization_id\`,\`scope_type\`,\`scope_id\`,\`key\`) WHERE \`scope_id\` IS NOT NULL;
CREATE INDEX IF NOT EXISTS \`tenant_secret_scope_idx\` ON \`tenant_secret\` (\`organization_id\`,\`scope_type\`,\`scope_id\`);
CREATE INDEX IF NOT EXISTS \`tenant_secret_org_key_lookup_idx\` ON \`tenant_secret\` (\`organization_id\`,\`key\`);

CREATE TABLE IF NOT EXISTS \`secret_versions\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`secret_id\` text NOT NULL,
  \`version\` integer NOT NULL,
  \`encrypted_value\` text NOT NULL,
  \`key_version\` integer NOT NULL,
  \`key_id\` text NOT NULL,
  \`iv\` text NOT NULL,
  \`tag\` text NOT NULL,
  \`created_by_user_id\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`rotated_reason\` text,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`secret_id\`) REFERENCES \`tenant_secret\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`secret_versions_secret_version_uidx\` ON \`secret_versions\` (\`secret_id\`,\`version\`);
CREATE INDEX IF NOT EXISTS \`secret_versions_secret_idx\` ON \`secret_versions\` (\`secret_id\`);
CREATE INDEX IF NOT EXISTS \`secret_versions_org_idx\` ON \`secret_versions\` (\`organization_id\`);

CREATE TABLE IF NOT EXISTS \`secret_access_policies\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`secret_id\` text NOT NULL,
  \`principal_type\` text NOT NULL,
  \`principal_id\` text NOT NULL,
  \`capability\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`secret_id\`) REFERENCES \`tenant_secret\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`secret_access_policies_secret_idx\` ON \`secret_access_policies\` (\`secret_id\`);
CREATE INDEX IF NOT EXISTS \`secret_access_policies_org_idx\` ON \`secret_access_policies\` (\`organization_id\`);
CREATE UNIQUE INDEX IF NOT EXISTS \`secret_access_policies_uidx\` ON \`secret_access_policies\` (\`secret_id\`,\`principal_type\`,\`principal_id\`,\`capability\`);

CREATE TABLE IF NOT EXISTS \`apikey\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`config_id\` text DEFAULT 'default' NOT NULL,
  \`name\` text,
  \`start\` text,
  \`reference_id\` text NOT NULL,
  \`prefix\` text,
  \`key\` text NOT NULL,
  \`refill_interval\` integer,
  \`refill_amount\` integer,
  \`last_refill_at\` integer,
  \`enabled\` integer DEFAULT true,
  \`rate_limit_enabled\` integer DEFAULT true,
  \`rate_limit_time_window\` integer DEFAULT 86400000,
  \`rate_limit_max\` integer DEFAULT 10,
  \`request_count\` integer DEFAULT 0,
  \`remaining\` integer,
  \`last_request\` integer,
  \`expires_at\` integer,
  \`created_at\` integer NOT NULL,
  \`updated_at\` integer NOT NULL,
  \`permissions\` text,
  \`metadata\` text
);
CREATE INDEX IF NOT EXISTS \`apikey_configId_idx\` ON \`apikey\` (\`config_id\`);
CREATE INDEX IF NOT EXISTS \`apikey_referenceId_idx\` ON \`apikey\` (\`reference_id\`);
CREATE INDEX IF NOT EXISTS \`apikey_key_idx\` ON \`apikey\` (\`key\`);

CREATE TABLE IF NOT EXISTS \`github_installation\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`installation_id\` integer NOT NULL,
  \`account_login\` text NOT NULL,
  \`account_type\` text NOT NULL,
  \`repository_selection\` text NOT NULL,
  \`suspended_at\` integer,
  \`created_by_user_id\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`github_installation_installation_id_uidx\` ON \`github_installation\` (\`installation_id\`);
CREATE INDEX IF NOT EXISTS \`github_installation_org_idx\` ON \`github_installation\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`github_installation_account_idx\` ON \`github_installation\` (\`account_login\`);

CREATE TABLE IF NOT EXISTS \`installation_repository\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`installation_id\` integer NOT NULL,
  \`repo_owner\` text NOT NULL,
  \`repo_name\` text NOT NULL,
  \`github_repo_id\` integer,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`installation_id\`) REFERENCES \`github_installation\`(\`installation_id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`installation_repository_repo_uidx\` ON \`installation_repository\` (\`installation_id\`,\`repo_owner\`,\`repo_name\`);
CREATE INDEX IF NOT EXISTS \`installation_repository_owner_name_idx\` ON \`installation_repository\` (\`repo_owner\`,\`repo_name\`);

CREATE TABLE IF NOT EXISTS \`environment_profile\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`team_id\` text,
  \`repo_owner\` text NOT NULL,
  \`repo_name\` text NOT NULL,
  \`name\` text NOT NULL,
  \`base_image\` text,
  \`package_manager\` text,
  \`install_commands\` text,
  \`setup_commands\` text,
  \`test_commands\` text,
  \`lint_commands\` text,
  \`build_commands\` text,
  \`start_commands\` text,
  \`services_json\` text,
  \`required_secrets_json\` text,
  \`generated_files_json\` text,
  \`network_policy_json\` text,
  \`validation_status\` text DEFAULT 'unverified' NOT NULL,
  \`last_verified_commit\` text,
  \`last_verified_at\` integer,
  \`created_by_user_id\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`team_id\`) REFERENCES \`team\`(\`id\`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`environment_profile_org_repo_name_uidx\` ON \`environment_profile\` (\`organization_id\`,\`repo_owner\`,\`repo_name\`,\`name\`);
CREATE INDEX IF NOT EXISTS \`environment_profile_org_repo_idx\` ON \`environment_profile\` (\`organization_id\`,\`repo_owner\`,\`repo_name\`);

CREATE TABLE IF NOT EXISTS \`environment_profile_version\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`profile_id\` text NOT NULL,
  \`version\` integer NOT NULL,
  \`snapshot_json\` text NOT NULL,
  \`created_by_user_id\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`profile_id\`) REFERENCES \`environment_profile\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`environment_profile_version_profile_idx\` ON \`environment_profile_version\` (\`profile_id\`);
CREATE UNIQUE INDEX IF NOT EXISTS \`environment_profile_version_uidx\` ON \`environment_profile_version\` (\`profile_id\`,\`version\`);

CREATE TABLE IF NOT EXISTS \`environment_issue\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`profile_id\` text NOT NULL,
  \`kind\` text NOT NULL,
  \`detail\` text,
  \`status\` text DEFAULT 'open' NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`profile_id\`) REFERENCES \`environment_profile\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`environment_issue_profile_idx\` ON \`environment_issue\` (\`profile_id\`);
`;
