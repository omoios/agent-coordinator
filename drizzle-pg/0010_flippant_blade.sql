DROP INDEX "agent_run_events_run_idx";--> statement-breakpoint
CREATE INDEX "agent_run_events_run_idx" ON "agent_run_events" USING btree ("run_id","seq");