import { describe, it, expect } from "vitest";
import { handleRepoImageCron } from "../src/cron/repo-image-build";
import type { Env } from "../src/env";

/**
 * The repo-image cron is wired (default-export `scheduled` → handleRepoImageCron)
 * but its data layer (repo_images / session_snapshots / the session repo columns)
 * is not provisioned in D1 or Postgres yet, so it is gated OFF behind
 * REPO_IMAGE_CRON_ENABLED. These tests pin the kill-switch contract:
 *   OFF / unset → the handler returns before touching the DB (deliberate no-op).
 *   "1"         → it reaches the (currently empty) data layer and completes.
 */

function makeDb() {
  const prepareCalls: string[] = [];
  const statement = {
    bind: () => statement,
    all: async () => ({ results: [] as unknown[] }),
    first: async () => null,
    run: async () => ({}),
    raw: async () => [],
  };
  return {
    prepareCalls,
    db: {
      prepare: (sql: string) => {
        prepareCalls.push(sql);
        return statement;
      },
    },
  };
}

function makeEnv(flag: string | undefined, db: unknown): Env {
  return {
    REPO_IMAGE_CRON_ENABLED: flag,
    DB: db,
    MODAL_API_SECRET: "test-secret",
    MODAL_API_URL: "http://127.0.0.1:9",
  } as unknown as Env;
}

const controller = { cron: "0 2 * * *" } as unknown as ScheduledController;

describe("repo-image cron kill-switch", () => {
  it("no-ops without touching the DB when REPO_IMAGE_CRON_ENABLED is unset", async () => {
    const { db, prepareCalls } = makeDb();
    await handleRepoImageCron(controller, makeEnv(undefined, db));
    expect(prepareCalls).toHaveLength(0);
  });

  it('no-ops when REPO_IMAGE_CRON_ENABLED is "0"', async () => {
    const { db, prepareCalls } = makeDb();
    await handleRepoImageCron(controller, makeEnv("0", db));
    expect(prepareCalls).toHaveLength(0);
  });

  it('reaches the data layer (queries the DB) when REPO_IMAGE_CRON_ENABLED is "1"', async () => {
    const { db, prepareCalls } = makeDb();
    // The data layer is empty (stub returns []), so the body completes without
    // any Modal calls — we only assert it got PAST the gate and queried the DB.
    await handleRepoImageCron(controller, makeEnv("1", db));
    expect(prepareCalls.length).toBeGreaterThan(0);
  });
});
