CREATE TABLE "agent_run_approvals" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"reviewer_user_id" text,
	"reviewer_api_key_id" text,
	"decision" text NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_run_approvals" ADD CONSTRAINT "agent_run_approvals_run_id_agent_runs_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("run_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_run_approvals_run_idx" ON "agent_run_approvals" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "agent_run_approvals_tenant_idx" ON "agent_run_approvals" USING btree ("tenant_id");