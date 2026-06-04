// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineHandler } from "void/handler";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import { buildOpenApiDocument } from "../src/openapi-document";

// GET /openapi.json — schema-first OpenAPI 3.1 document, generated from the Zod
// contracts in src/contracts/ (the same source the generated SDK types come
// from). The server URL is derived from the request so the spec is correct in
// any env. Public, unauthenticated. Migrated verbatim from src/index.ts (Void
// file-routing, Phase 2 / Group A). defineHandler hands a standard Hono Context.
export const GET = defineHandler((c) => {
  const url = new URL(c.req.url);
  const serverUrl = `${url.protocol}//${url.host}`;
  return c.json(buildOpenApiDocument(serverUrl));
});
