DROP INDEX "agent_run_events_run_idx";--> statement-breakpoint
ALTER TABLE "agent_runs" ALTER COLUMN "sandbox_provider" DROP DEFAULT;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_run_events_run_idx" ON "agent_run_events" USING btree ("run_id","seq");