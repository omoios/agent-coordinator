// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineHandler } from "void/handler";

// GET /health — liveness probe. Public, unauthenticated. Migrated verbatim from
// src/index.ts (Void file-routing, Phase 2 / Group A).
export const GET = defineHandler((c) => {
  return c.json({ status: "ok" });
});
