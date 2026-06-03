/**
 * Combined Postgres schema — every table in one import.
 *
 * Re-exports the three PG schema modules so drizzle-kit sees all tables and
 * code can import the complete schema from a single path:
 *
 *   import { user, sessionIndex, agentRuns } from "../db/pg";
 *
 * The existing pg/schema.ts (agentRuns, environment tables, etc.) is
 * re-exported unchanged so nothing breaks during the migration window.
 */
export * from "./schema";
export * from "./auth-schema";
export * from "./app-schema";
