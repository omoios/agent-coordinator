CREATE TABLE `provider_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`session_id` text,
	`sandbox_id` text,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`amount` real NOT NULL,
	`message_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `provider_usage_org_created_idx` ON `provider_usage` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `provider_usage_session_idx` ON `provider_usage` (`session_id`);
