CREATE TABLE "environment_issue" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"setup_run_id" text,
	"kind" text NOT NULL,
	"detail" text,
	"severity" text DEFAULT 'warning' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "environment_profile" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"team_id" text,
	"repo_owner" text NOT NULL,
	"repo_name" text NOT NULL,
	"name" text NOT NULL,
	"base_image" text,
	"package_manager" text,
	"install_commands" text,
	"setup_commands" text,
	"test_commands" text,
	"lint_commands" text,
	"build_commands" text,
	"start_commands" text,
	"services_json" text,
	"required_secrets_json" text,
	"generated_files_json" text,
	"network_policy_json" text,
	"validation_status" text DEFAULT 'unverified' NOT NULL,
	"last_verified_commit" text,
	"last_verified_at" timestamp with time zone,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "environment_profile_version" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"version" integer NOT NULL,
	"snapshot_json" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "environment_setup_event" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"setup_run_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"event_type" text NOT NULL,
	"payload_json" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "environment_setup_run" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"repo_owner" text NOT NULL,
	"repo_name" text NOT NULL,
	"commit_sha" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"confidence_score" integer,
	"sandbox_id" text,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"error" text,
	"created_by_user_id" text NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "environment_issue" ADD CONSTRAINT "environment_issue_profile_id_environment_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."environment_profile"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_issue" ADD CONSTRAINT "environment_issue_setup_run_id_environment_setup_run_id_fk" FOREIGN KEY ("setup_run_id") REFERENCES "public"."environment_setup_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_profile_version" ADD CONSTRAINT "environment_profile_version_profile_id_environment_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."environment_profile"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_setup_event" ADD CONSTRAINT "environment_setup_event_setup_run_id_environment_setup_run_id_fk" FOREIGN KEY ("setup_run_id") REFERENCES "public"."environment_setup_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_setup_run" ADD CONSTRAINT "environment_setup_run_profile_id_environment_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."environment_profile"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "environment_issue_profile_idx" ON "environment_issue" USING btree ("profile_id");--> statement-breakpoint
CREATE INDEX "environment_issue_run_idx" ON "environment_issue" USING btree ("setup_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "environment_profile_tenant_repo_name_uidx" ON "environment_profile" USING btree ("tenant_id","repo_owner","repo_name","name");--> statement-breakpoint
CREATE INDEX "environment_profile_tenant_repo_idx" ON "environment_profile" USING btree ("tenant_id","repo_owner","repo_name");--> statement-breakpoint
CREATE INDEX "environment_profile_version_profile_idx" ON "environment_profile_version" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "environment_profile_version_uidx" ON "environment_profile_version" USING btree ("profile_id","version");--> statement-breakpoint
CREATE INDEX "environment_setup_event_run_idx" ON "environment_setup_event" USING btree ("setup_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "environment_setup_event_seq_uidx" ON "environment_setup_event" USING btree ("setup_run_id","sequence");--> statement-breakpoint
CREATE INDEX "environment_setup_run_profile_idx" ON "environment_setup_run" USING btree ("profile_id");--> statement-breakpoint
CREATE INDEX "environment_setup_run_tenant_idx" ON "environment_setup_run" USING btree ("tenant_id");