// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineHandler } from "void/handler";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import { type RouteContext } from "../../src/lib/route-auth";
import { isLocalDevEnvironment } from "../../src/lib/debug-action-gate";
import { withPgDb } from "../../src/db/pg/client";
import { sql } from "drizzle-orm";

// GET /health/db — local-dev-only connectivity probe: proves Worker -> Hyperdrive
// -> Postgres. Gated exactly like /api/inject-test-session (404 in prod).
// Migrated verbatim from src/index.ts (Void file-routing, Phase 2 / Group A).
export const GET = defineHandler(async (cloud) => {
  const c = cloud as unknown as RouteContext;
  if (!isLocalDevEnvironment(c.env)) {
    return c.json({ error: "not found" }, 404);
  }
  const hyperdrive = c.env.HYPERDRIVE;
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
