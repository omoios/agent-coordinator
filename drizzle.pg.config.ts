import type { Config } from "drizzle-kit";

// Postgres track for the Neon + Hyperdrive metadata store (Better Auth,
// `session_index`, app data). DATABASE_URL points at the local pg0 instance
// in dev and at Neon in prod. (D1 was removed 2026-06-12; this is now the
// only drizzle track.)
//   local:  postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator
//   prod:   <neon direct connection string>
export default {
  schema: "./src/db/pg/index.ts",
  out: "./drizzle-pg",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
} satisfies Config;
