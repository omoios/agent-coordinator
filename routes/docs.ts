// Import from the lightweight `void/handler` subpath (not "void", whose main
// entry pulls in the vite plugin + node:fs/vite and cannot be bundled into the
// Workers runtime). See routes/api/runs/index.ts for the rationale.
import { defineHandler } from "void/handler";
// Relative imports (not the @/ alias): this file is bundled into the worker via
// src/index.ts under the vitest Workers pool, where the @/ alias is not wired.
import { docsHtml } from "../src/openapi-document";

// GET /docs — Scalar-rendered reference UI for the /openapi.json spec (CDN, no
// build step). Public, unauthenticated. Migrated verbatim from src/index.ts
// (Void file-routing, Phase 2 / Group A).
export const GET = defineHandler((c) => c.html(docsHtml("/openapi.json")));
