CREATE TABLE `secret_access_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`secret_id` text NOT NULL,
	`principal_type` text NOT NULL,
	`principal_id` text NOT NULL,
	`capability` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`secret_id`) REFERENCES `tenant_secret`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `secret_access_policies_secret_idx` ON `secret_access_policies` (`secret_id`);--> statement-breakpoint
CREATE INDEX `secret_access_policies_org_idx` ON `secret_access_policies` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `secret_access_policies_uidx` ON `secret_access_policies` (`secret_id`,`principal_type`,`principal_id`,`capability`);--> statement-breakpoint
CREATE TABLE `secret_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`secret_id` text NOT NULL,
	`version` integer NOT NULL,
	`encrypted_value` text NOT NULL,
	`key_version` integer NOT NULL,
	`key_id` text NOT NULL,
	`iv` text NOT NULL,
	`tag` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`rotated_reason` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`secret_id`) REFERENCES `tenant_secret`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `secret_versions_secret_version_uidx` ON `secret_versions` (`secret_id`,`version`);--> statement-breakpoint
CREATE INDEX `secret_versions_secret_idx` ON `secret_versions` (`secret_id`);--> statement-breakpoint
CREATE INDEX `secret_versions_org_idx` ON `secret_versions` (`organization_id`);--> statement-breakpoint
ALTER TABLE `tenant_secret` ADD `scope_type` text;--> statement-breakpoint
ALTER TABLE `tenant_secret` ADD `scope_id` text;--> statement-breakpoint
ALTER TABLE `tenant_secret` ADD `exclusions` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_secret_scope_org_key_idx` ON `tenant_secret` (`organization_id`,`scope_type`,`key`) WHERE "tenant_secret"."scope_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_secret_scope_id_key_idx` ON `tenant_secret` (`organization_id`,`scope_type`,`scope_id`,`key`) WHERE "tenant_secret"."scope_id" is not null;--> statement-breakpoint
CREATE INDEX `tenant_secret_scope_idx` ON `tenant_secret` (`organization_id`,`scope_type`,`scope_id`);--> statement-breakpoint
CREATE INDEX `tenant_secret_org_key_lookup_idx` ON `tenant_secret` (`organization_id`,`key`);--> statement-breakpoint
-- Narrow the legacy org-level unique index so new non-repo scopes
-- (team/environment/user/run) — which carry repo_owner IS NULL but a non-null
-- scope_id — are not collapsed onto a single (org, key) row during the dual-read
-- window. True org-root rows keep repo_owner IS NULL AND scope_id IS NULL.
-- (Recreating an index is not dropping a legacy column.)
DROP INDEX IF EXISTS `tenant_secret_org_key_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_secret_org_key_idx` ON `tenant_secret` (`organization_id`,`key`) WHERE `repo_owner` is null and `scope_id` is null;--> statement-breakpoint
-- Backfill the generalized scope tuple from the legacy repo_owner columns.
-- Org-root rows (no repo binding) carry their excluded_repos forward as exclusions.
UPDATE `tenant_secret` SET `scope_type` = 'org', `scope_id` = NULL, `exclusions` = `excluded_repos` WHERE `repo_owner` IS NULL AND `scope_type` IS NULL;--> statement-breakpoint
-- Repo-scoped rows fold owner/name into a single scope_id.
UPDATE `tenant_secret` SET `scope_type` = 'repo', `scope_id` = `repo_owner` || '/' || `repo_name`, `exclusions` = NULL WHERE `repo_owner` IS NOT NULL AND `scope_type` IS NULL;