import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { createDb } from "../src/db/schema";
import { githubInstallation, installationRepository } from "../src/db/app-schema";
import { isRepoEntitled } from "../src/lib/repo-entitlement";
import { SCHEMA_SQL } from "./schema-sql";

// Unique suffix so rows don't collide with other test files (shared D1).
const SFX = "ent-" + crypto.randomUUID().slice(0, 8);
const ORG_A = `org-a-${SFX}`;
const ORG_B = `org-b-${SFX}`;
const USER = `user-${SFX}`;
const now = 1_700_000_000_000;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function seedParent(orgId: string) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
  )
    .bind(USER, "Ent Tester", `${USER}@example.com`, now, now)
    .run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(orgId, `Org ${orgId}`, orgId, now)
    .run();
}

describe("isRepoEntitled", () => {
  const db = createDb(env.DB);

  beforeAll(async () => {
    await applySchema();
    await seedParent(ORG_A);
    await seedParent(ORG_B);

    // Org A: a 'selected' installation (id 5001) covering acme/widgets only.
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId: ORG_A,
      installationId: 5001,
      accountLogin: "acme",
      accountType: "Organization",
      repositorySelection: "selected",
      createdByUserId: USER,
    });
    await db.insert(installationRepository).values({
      id: crypto.randomUUID(),
      installationId: 5001,
      repoOwner: "acme",
      repoName: "widgets",
    });

    // Org A: an 'all' installation (id 5002) on the 'acme-labs' account.
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId: ORG_A,
      installationId: 5002,
      accountLogin: "acme-labs",
      accountType: "Organization",
      repositorySelection: "all",
      createdByUserId: USER,
    });

    // Org A: a suspended installation (id 5003) covering acme/secret-suspended.
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId: ORG_A,
      installationId: 5003,
      accountLogin: "acme",
      accountType: "Organization",
      repositorySelection: "selected",
      suspendedAt: new Date(now),
      createdByUserId: USER,
    });
    await db.insert(installationRepository).values({
      id: crypto.randomUUID(),
      installationId: 5003,
      repoOwner: "acme",
      repoName: "secret-suspended",
    });
  });

  it("allows a materialized selected repo and returns its installation_id", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme", "widgets");
    expect(r.allowed).toBe(true);
    expect(r.installationId).toBe(5001);
  });

  it("denies a repo not granted to any of the org's installations", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme", "not-granted");
    expect(r.allowed).toBe(false);
    expect(r.installationId).toBeUndefined();
  });

  it("allows any repo under an 'all' installation's account", async () => {
    const r = await isRepoEntitled(db, ORG_A, "acme-labs", "anything-here");
    expect(r.allowed).toBe(true);
    expect(r.installationId).toBe(5002);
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
