import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Postgres (Neon + Hyperdrive) schema — authoritative metadata store.
 *
 * This file currently holds a single seed table that exists only to prove the
 * generate -> migrate -> query pipeline end-to-end against pg0 (local) and Neon
 * (prod). The real metadata tables (tenants, agent_runs, model_routes, …) land
 * here in Slice 4 / Slice 6 per
 * docs/design/background-agent-platform/12-data-models/conceptual-schema.md.
 *
 * Nothing reads or writes this table in the request path yet — the D1 schema
 * (src/db/schema.ts) remains the live store.
 */
export const setupCheck = pgTable("setup_check", {
  id: serial("id").primaryKey(),
  note: text("note").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});
