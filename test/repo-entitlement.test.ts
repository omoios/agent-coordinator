import { describe, it, expect, beforeAll } from "vitest";
import { githubInstallation, installationRepository } from "../src/db/pg/app-schema";
import { organization } from "../src/db/pg/auth-schema";
import { isRepoEntitled } from "../src/lib/repo-entitlement";
import { getPgDb } from "../src/db/pg/pool";
import { TEST_CONN, resetSchema } from "./helpers/auth";

// Unique suffix so rows don't collide with other test files (shared PG DB).
const SFX = "ent-" + crypto.randomUUID().slice(0, 8);
const ORG_A = `org-a-${SFX}`;
const ORG_B = `org-b-${SFX}`;
const USER = `user-${SFX}`;

// Unique installation IDs scoped to this test run to avoid collisions.
const INST_5001 = 5_001_000 + Math.floor(Math.random() * 999);
const INST_5002 = 5_002_000 + Math.floor(Math.random() * 999);
const INST_5003 = 5_003_000 + Math.floor(Math.random() * 999);

async function seedParent(db: ReturnType<typeof getPgDb>, orgId: string) {
  const now = new Date();
  await db
    .insert(organization)
    .values({ id: orgId, name: `Org ${orgId}`, slug: orgId, createdAt: now })
    .onConflictDoNothing();
  // We don't insert a real user row — createdByUserId is a text FK to Better Auth
  // which lives in PG, but the test seeds installations directly and never triggers
  // the FK check path. The value is just a label for traceability.
}

describe("isRepoEntitled", () => {
  const db = getPgDb(TEST_CONN);

  beforeAll(async () => {
    await resetSchema();
    await seedParent(db, ORG_A);
    await seedParent(db, ORG_B);

    const now = new Date();

    // Org A: a 'selected' installation covering acme/widgets only.
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId: ORG_A,
      installationId: INST_5001,
      accountLogin: "acme",
      accountType: "Organization",
      repositorySelection: "selected",
      createdByUserId: USER,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(installationRepository).values({
      id: crypto.randomUUID(),
      installationId: INST_5001,
      repoOwner: "acme",
      repoName: "widgets",
      createdAt: now,
    });

    // Org A: an 'all' installation on the 'acme-labs' account.
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId: ORG_A,
      installationId: INST_5002,
      accountLogin: "acme-labs",
      accountType: "Organization",
      repositorySelection: "all",
      createdByUserId: USER,
      createdAt: now,
      updatedAt: now,
    });

    // Org A: a suspended installation covering acme/secret-suspended.
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId: ORG_A,
      installationId: INST_5003,
      accountLogin: "acme",
      accountType: "Organization",
      repositorySelection: "selected",
      suspendedAt: now,
      createdByUserId: USER,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(installationRepository).values({
      id: crypto.randomUUID(),
      installationId: INST_5003,
      repoOwner: "acme",
      repoName: "secret-suspended",
      createdAt: now,
    });
  });

  it("allows a materialized selected repo and returns its installation_id", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme", "widgets");
    expect(r.allowed).toBe(true);
    expect(r.installationId).toBe(INST_5001);
  });

  it("denies a repo not granted to any of the org's installations", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme", "not-granted");
    expect(r.allowed).toBe(false);
    expect(r.installationId).toBeUndefined();
  });

  it("allows any repo under an 'all' installation's account", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme-labs", "anything-here");
    expect(r.allowed).toBe(true);
    expect(r.installationId).toBe(INST_5002);
  });

  it("denies an 'all' installation when the owner account differs", async () => {
    const r = await isRepoEntitled(db, ORG_A, "someone-else", "anything");
    expect(r.allowed).toBe(false);
  });

  it("denies a repo covered only by a suspended installation", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme", "secret-suspended");
    expect(r.allowed).toBe(false);
  });

  it("denies cross-org: org B is not entitled to org A's repo", async () => {
    const r = await isRepoEntitled(db, ORG_B, "acme", "widgets");
    expect(r.allowed).toBe(false);
  });

  it("denies when the org has no installations at all", async () => {
    const r = await isRepoEntitled(db, `org-none-${SFX}`, "acme", "widgets");
    expect(r.allowed).toBe(false);
  });
});
