CREATE TABLE "api_key_policy" (
	"api_key_id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"restrictions" jsonb,
	"limits" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "api_key_policy_tenant_idx" ON "api_key_policy" USING btree ("tenant_id");