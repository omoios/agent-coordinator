DROP INDEX "github_installation_installation_id_uidx";--> statement-breakpoint
ALTER TABLE "github_installation" ADD CONSTRAINT "github_installation_installation_id_unique" UNIQUE("installation_id");