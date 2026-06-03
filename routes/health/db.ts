import { defineHandler } from "void";
import type { Env } from "@/env";
import { isLocalDevEnvironment } from "@/lib/debug-action-gate";
import { withPgDb } from "@/db/pg/client";
import { sql } from "drizzle-orm";

// Local-dev-only connectivity probe: proves Worker -> Hyperdrive -> Postgres.
export const GET = defineHandler(async (c) => {
  const env = c.env as unknown as Env;
  if (!isLocalDevEnvironment(env)) {
    return c.json({ error: "not found" }, 404);
  }
  const hyperdrive = env.HYPERDRIVE;
  if (!hyperdrive) {
    return c.json({ ok: false, error: "HYPERDRIVE binding not configured" }, 503);
  }
  try {
    const result = await withPgDb(hyperdrive.connectionString, (db) =>
      db.execute(sql`select 1 as ok`),
    );
    return c.json({ ok: true, via: "hyperdrive", rows: result.rows });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      502,
    );
  }
});
