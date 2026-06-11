import { defineConfig } from "vitest/config";

/**
 * Node test lane — for code that needs a real Node runtime (child processes,
 * real WebSocket client/server) and therefore CANNOT run in the Workers pool
 * (`vitest.config.ts`). Currently: the local-process sandbox bridge over a real
 * socket against the FakeControlPlane (Epic-04 S2). Run: `npm run test:node`.
 */
export default defineConfig({
  test: {
    name: "node",
    environment: "node",
    include: ["test/node/**/*.test.ts"],
    pool: "forks",
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
