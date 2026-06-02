import type { Config } from "drizzle-kit";

// Postgres track — parallel to drizzle.config.ts (D1). This is additive
// infrastructure for the Neon + Hyperdrive metadata store; it does NOT touch
// the existing D1 schema/migrations. DATABASE_URL points at the local pg0
// instance in dev and at Neon in prod.
//   local:  postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator
//   prod:   <neon direct connection string>
export default {
  schema: "./src/db/pg/schema.ts",
  out: "./drizzle-pg",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
} satisfies Config;
