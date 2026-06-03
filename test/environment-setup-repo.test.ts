import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { withPgDb } from "../src/db/pg/client";
import {
  environmentProfileVersion,
  environmentIssue,
  environmentSetupEvent,
} from "../src/db/pg/schema";
import { createEnvironmentRepo } from "../src/lib/environment-repo";
import { createEnvironmentSetupRepo } from "../src/lib/environment-setup-repo";
import type { ValidationReport } from "../src/lib/environment-confidence";
import type { AppContext } from "../src/lib/resolve-context";

/**
 * Environment setup-run repo against the acdev pg0 stack. The PG env tables have
 * no FK to org/user (tenant_id is plain text), so these run with synthetic
 * tenants and need no auth seeding. They skip when pg0 is unreachable.
 */

const SFX = "setup-" + crypto.randomUUID().slice(0, 8);
const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;
let pgUp = false;

function freshCtx(): AppContext {
  return { userId: `u-${SFX}-${crypto.randomUUID().slice(0, 6)}`, organizationId: `org-${SFX}-${crypto.randomUUID().slice(0, 6)}` };
}

async function withRepos<T>(
  fn: (r: {
    setupRepo: ReturnType<typeof createEnvironmentSetupRepo>;
    environmentRepo: ReturnType<typeof createEnvironmentRepo>;
  }) => Promise<T>,
): Promise<T> {
  return withPgDb(conn!, async (pg) => {
    const environmentRepo = createEnvironmentRepo(pg);
    const setupRepo = createEnvironmentSetupRepo(pg, environmentRepo);
    return fn({ setupRepo, environmentRepo });
  });
}

async function createProfile(ctx: AppContext) {
  return withRepos(({ environmentRepo }) =>
    environmentRepo.create(ctx, {
      repoOwner: "acme",
      repoName: "app",
      name: `default-${crypto.randomUUID().slice(0, 6)}`,
      installCommands: ["pnpm install"],
      testCommands: ["pnpm test"],
      buildCommands: ["pnpm build"],
      requiredSecrets: ["DATABASE_URL"],
    }),
  );
}

const passingReport = (): ValidationReport => ({
  commands: [
    { phase: "install", command: "pnpm install", exitCode: 0, durationMs: 100, outputTail: "" },
    { phase: "test", command: "pnpm test", exitCode: 0, durationMs: 100, outputTail: "" },
    { phase: "build", command: "pnpm build", exitCode: 0, durationMs: 100, outputTail: "" },
  ],
  servicesStarted: true,
  servicesMocked: false,
  secretsPresent: ["DATABASE_URL"],
  secretsMissing: [],
  generatedFilesUsed: [],
  testsSkipped: false,
  smokePassed: false,
  partiallyPassed: false,
});

const failingReport = (): ValidationReport => ({
  ...passingReport(),
  commands: [
    { phase: "install", command: "pnpm install", exitCode: 0, durationMs: 100, outputTail: "" },
    { phase: "test", command: "pnpm test", exitCode: 1, durationMs: 100, outputTail: "FAIL" },
  ],
});

beforeAll(async () => {
  if (!conn) return;
  try {
    await withPgDb(conn, (db) => db.execute(sql`select 1`));
    pgUp = true;
  } catch {
    pgUp = false;
  }
});

describe("EnvironmentSetupRepo — lifecycle", () => {
  it("createRun starts a run and writes a started event", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, {
        profileId: profile.id,
        repoOwner: profile.repoOwner,
        repoName: profile.repoName,
        commitSha: "abc123",
      }),
    );
    expect(run.status).toBe("running");
    expect(run.startedAt).toBeInstanceOf(Date);
    expect(run.commitSha).toBe("abc123");

    const events = await withRepos(({ setupRepo }) => setupRepo.getEvents(ctx, run.id));
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe("environment.setup.started");
    expect(events[0].sequence).toBe(1);
  });

  it("appendEvents increments sequence densely and orders by it", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, { profileId: profile.id, repoOwner: "acme", repoName: "app" }),
    );
    await withRepos(({ setupRepo }) =>
      setupRepo.appendEvents(ctx, run.id, [
        { eventType: "environment.command.started", payload: { cmd: "pnpm install" } },
        { eventType: "environment.command.completed", payload: { exit: 0 } },
      ]),
    );
    const events = await withRepos(({ setupRepo }) => setupRepo.getEvents(ctx, run.id));
    expect(events.map((e) => e.sequence)).toEqual([1, 2, 3]);
    expect(events.map((e) => e.eventType)).toEqual([
      "environment.setup.started",
      "environment.command.started",
      "environment.command.completed",
    ]);
    expect(events[1].payload).toEqual({ cmd: "pnpm install" });
  });

  it("completeRun(passing) scores the run and verifies the profile", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, {
        profileId: profile.id,
        repoOwner: "acme",
        repoName: "app",
        commitSha: "deadbeef",
      }),
    );
    const done = await withRepos(({ setupRepo }) => setupRepo.completeRun(ctx, run.id, passingReport()));
    expect(done?.status).toBe("passed");
    expect(done?.confidenceScore).toBe(85); // 20+20+15+10 services +10 secrets +10 no-mocks
    expect(done?.completedAt).toBeInstanceOf(Date);

    const updatedProfile = await withRepos(({ environmentRepo }) => environmentRepo.get(ctx, profile.id));
    expect(updatedProfile?.validationStatus).toBe("verified");
    expect(updatedProfile?.lastVerifiedCommit).toBe("deadbeef");
    expect(updatedProfile?.lastVerifiedAt).toBeInstanceOf(Date);

    // create() wrote version 1; completeRun's profile update wrote version 2.
    const versions = await withPgDb(conn!, (pg) =>
      pg.select({ n: sql<number>`count(*)` }).from(environmentProfileVersion).where(eq(environmentProfileVersion.profileId, profile.id)),
    );
    expect(Number(versions[0].n)).toBe(2);

    const events = await withRepos(({ setupRepo }) => setupRepo.getEvents(ctx, run.id));
    expect(events.at(-1)?.eventType).toBe("environment.validation.passed");
  });

  it("completeRun(failing) marks failed, records issues, leaves profile unverified-commit", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, { profileId: profile.id, repoOwner: "acme", repoName: "app", commitSha: "c0ffee" }),
    );
    const done = await withRepos(({ setupRepo }) => setupRepo.completeRun(ctx, run.id, failingReport()));
    expect(done?.status).toBe("failed");

    const updatedProfile = await withRepos(({ environmentRepo }) => environmentRepo.get(ctx, profile.id));
    expect(updatedProfile?.validationStatus).toBe("failed");
    expect(updatedProfile?.lastVerifiedCommit).toBeNull();

    const issues = await withPgDb(conn!, (pg) =>
      pg.select().from(environmentIssue).where(eq(environmentIssue.setupRunId, run.id)),
    );
    expect(issues.length).toBeGreaterThanOrEqual(1);
    expect(issues.some((i) => i.kind === "command_failed")).toBe(true);
  });

  it("completeRun is idempotent — a duplicate callback is a no-op", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, { profileId: profile.id, repoOwner: "acme", repoName: "app" }),
    );
    await withRepos(({ setupRepo }) => setupRepo.completeRun(ctx, run.id, passingReport()));
    const eventsAfterFirst = await withRepos(({ setupRepo }) => setupRepo.getEvents(ctx, run.id));
    const versionsAfterFirst = await withPgDb(conn!, (pg) =>
      pg.select({ n: sql<number>`count(*)` }).from(environmentProfileVersion).where(eq(environmentProfileVersion.profileId, profile.id)),
    );

    // Second callback (e.g. a Modal retry) must not double-write.
    const second = await withRepos(({ setupRepo }) => setupRepo.completeRun(ctx, run.id, failingReport()));
    expect(second?.status).toBe("passed"); // unchanged from the first terminal result

    const eventsAfterSecond = await withRepos(({ setupRepo }) => setupRepo.getEvents(ctx, run.id));
    const versionsAfterSecond = await withPgDb(conn!, (pg) =>
      pg.select({ n: sql<number>`count(*)` }).from(environmentProfileVersion).where(eq(environmentProfileVersion.profileId, profile.id)),
    );
    expect(eventsAfterSecond.length).toBe(eventsAfterFirst.length);
    expect(Number(versionsAfterSecond[0].n)).toBe(Number(versionsAfterFirst[0].n));
  });

  it("failRun records an infra failure without touching the profile verdict", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, { profileId: profile.id, repoOwner: "acme", repoName: "app" }),
    );
    const failed = await withRepos(({ setupRepo }) => setupRepo.failRun(ctx, run.id, "error", "sandbox boom"));
    expect(failed?.status).toBe("error");
    expect(failed?.error).toBe("sandbox boom");

    const p = await withRepos(({ environmentRepo }) => environmentRepo.get(ctx, profile.id));
    expect(p?.validationStatus).toBe("unverified"); // untouched
  });

  it("completeRun on an empty report marks the run failed (nothing ran)", async (t) => {
    if (!pgUp) return t.skip();
    const ctx = freshCtx();
    const profile = await createProfile(ctx);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctx, { profileId: profile.id, repoOwner: "acme", repoName: "app", commitSha: "empty1" }),
    );
    const emptyReport: ValidationReport = {
      commands: [],
      servicesStarted: false,
      servicesMocked: false,
      secretsPresent: [],
      secretsMissing: [],
      generatedFilesUsed: [],
      testsSkipped: false,
      smokePassed: false,
      partiallyPassed: false,
    };
    const done = await withRepos(({ setupRepo }) => setupRepo.completeRun(ctx, run.id, emptyReport));
    expect(done?.status).toBe("failed");
    const p = await withRepos(({ environmentRepo }) => environmentRepo.get(ctx, profile.id));
    expect(p?.validationStatus).toBe("failed");
    expect(p?.lastVerifiedCommit).toBeNull();
  });
});

describe("EnvironmentSetupRepo — tenant isolation", () => {
  it("a run is invisible to another tenant", async (t) => {
    if (!pgUp) return t.skip();
    const ctxA = freshCtx();
    const ctxB = freshCtx();
    const profile = await createProfile(ctxA);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctxA, { profileId: profile.id, repoOwner: "acme", repoName: "app" }),
    );
    expect(await withRepos(({ setupRepo }) => setupRepo.getRun(ctxB, run.id))).toBeNull();
    expect(await withRepos(({ setupRepo }) => setupRepo.getRun(ctxA, run.id))).not.toBeNull();
    expect(await withRepos(({ setupRepo }) => setupRepo.listRuns(ctxB, profile.id))).toHaveLength(0);
    expect((await withRepos(({ setupRepo }) => setupRepo.listRuns(ctxA, profile.id))).length).toBeGreaterThanOrEqual(1);
  });

  it("appendEvents refuses a run owned by another tenant (no cross-tenant write)", async (t) => {
    if (!pgUp) return t.skip();
    const ctxA = freshCtx();
    const ctxB = freshCtx();
    const profile = await createProfile(ctxA);
    const run = await withRepos(({ setupRepo }) =>
      setupRepo.createRun(ctxA, { profileId: profile.id, repoOwner: "acme", repoName: "app" }),
    );
    await expect(
      withRepos(({ setupRepo }) => setupRepo.appendEvents(ctxB, run.id, [{ eventType: "x.intrusion" }])),
    ).rejects.toThrow();
    // The victim's event log is unchanged (still just the started event).
    const events = await withRepos(({ setupRepo }) => setupRepo.getEvents(ctxA, run.id));
    expect(events).toHaveLength(1);
    // The owner can still append normally.
    const seq = await withRepos(({ setupRepo }) =>
      setupRepo.appendEvents(ctxA, run.id, [{ eventType: "environment.command.started" }]),
    );
    expect(seq).toBe(2);
  });
});
