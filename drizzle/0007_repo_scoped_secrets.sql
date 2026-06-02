ALTER TABLE `tenant_secret` ADD `repo_owner` text;--> statement-breakpoint
ALTER TABLE `tenant_secret` ADD `repo_name` text;--> statement-breakpoint
ALTER TABLE `tenant_secret` ADD `excluded_repos` text;--> statement-breakpoint
DROP INDEX IF EXISTS `tenant_secret_org_key_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_secret_org_key_idx` ON `tenant_secret` (`organization_id`,`key`) WHERE `repo_owner` is null;--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_secret_repo_key_idx` ON `tenant_secret` (`organization_id`,`repo_owner`,`repo_name`,`key`) WHERE `repo_owner` is not null;--> statement-breakpoint
CREATE INDEX `tenant_secret_repo_scope_idx` ON `tenant_secret` (`organization_id`,`repo_owner`,`repo_name`);
