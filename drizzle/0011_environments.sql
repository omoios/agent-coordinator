CREATE TABLE `environment_issue` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`kind` text NOT NULL,
	`detail` text,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `environment_profile`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `environment_issue_profile_idx` ON `environment_issue` (`profile_id`);--> statement-breakpoint
CREATE TABLE `environment_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`team_id` text,
	`repo_owner` text NOT NULL,
	`repo_name` text NOT NULL,
	`name` text NOT NULL,
	`base_image` text,
	`package_manager` text,
	`install_commands` text,
	`setup_commands` text,
	`test_commands` text,
	`lint_commands` text,
	`build_commands` text,
	`start_commands` text,
	`services_json` text,
	`required_secrets_json` text,
	`generated_files_json` text,
	`network_policy_json` text,
	`validation_status` text DEFAULT 'unverified' NOT NULL,
	`last_verified_commit` text,
	`last_verified_at` integer,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `environment_profile_org_repo_name_uidx` ON `environment_profile` (`organization_id`,`repo_owner`,`repo_name`,`name`);--> statement-breakpoint
CREATE INDEX `environment_profile_org_repo_idx` ON `environment_profile` (`organization_id`,`repo_owner`,`repo_name`);--> statement-breakpoint
CREATE TABLE `environment_profile_version` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`version` integer NOT NULL,
	`snapshot_json` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `environment_profile`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `environment_profile_version_profile_idx` ON `environment_profile_version` (`profile_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `environment_profile_version_uidx` ON `environment_profile_version` (`profile_id`,`version`);