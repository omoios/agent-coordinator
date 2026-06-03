ALTER TABLE `audit_log` ADD `trace_id` text;--> statement-breakpoint
CREATE INDEX `audit_log_trace_idx` ON `audit_log` (`trace_id`);