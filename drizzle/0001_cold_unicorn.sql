DROP INDEX `organization_slug_uidx`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_session_index` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_session_index`("id", "organization_id", "created_by_user_id", "title", "status", "created_at", "updated_at") SELECT "id", "organization_id", "created_by_user_id", "title", "status", "created_at", "updated_at" FROM `session_index`;--> statement-breakpoint
DROP TABLE `session_index`;--> statement-breakpoint
ALTER TABLE `__new_session_index` RENAME TO `session_index`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `session_index_organization_id_idx` ON `session_index` (`organization_id`);