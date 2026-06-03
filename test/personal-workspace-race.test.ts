import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq, and, count } from "drizzle-orm";
import { withTestDb, resetSchema } from "./helpers/auth";
import { user, organization, member } from "../src/db/pg/auth-schema";
import { resolveContext } from "../src/lib/resolve-context";

/**
 * Personal-workspace auto-creation race condition tests (Flow 6 in
 * 02-flow-analysis.md). Validates that the select-before-insert guard in
 * resolveContext produces exactly one "Personal Workspace" org per user,
 * even when the signup hook and resolveContext fire near-simultaneously.
 */
const SFX = "pw-" + crypto.randomUUID().slice(0, 8);

async function createUser(id: string, email: string): Promise<void> {
  const now = new Date();
  await withTestDb((db) =>
    db.insert(user).values({
      id,
      name: id,
      email,
      createdAt: now,
      updatedAt: now,
    }),
  );
}

describe("Personal workspace auto-creation (race condition guard)", () => {
  beforeAll(async () => {
    await resetSchema();
  });

  it("creates a Personal Workspace for a user with no memberships", async () => {
    const userId = `u1-${SFX}`;
    await createUser(userId, `u1-${SFX}@example.com`);

    const ctx = await resolveContext(
      env as unknown as { HYPERDRIVE: { connectionString: string } },
      userId,
    );
    expect(ctx.organizationId).toBeTruthy();
    expect(ctx.teamId).toBeUndefined();

    // Verify the personal workspace org was created with correct slug and metadata
    const [org] = await withTestDb((db) =>
      db
        .select({ id: organization.id, slug: organization.slug, metadata: organization.metadata })
        .from(organization)
        .where(eq(organization.id, ctx.organizationId))
        .limit(1),
    );
    expect(org).toBeTruthy();
    expect(org!.slug).toBe(`personal-${userId.slice(0, 8)}`);
    expect(JSON.parse(org!.metadata!)).toEqual({ kind: "personal" });

    // Verify member record exists with owner role
    const [memberRow] = await withTestDb((db) =>
      db
        .select({ role: member.role })
        .from(member)
        .where(and(eq(member.organizationId, ctx.organizationId), eq(member.userId, userId)))
        .limit(1),
    );
    expect(memberRow?.role).toBe("owner");

    // Verify only ONE personal workspace org for this specific slug (tenant-scoped by slug)
    const [orgs] = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(organization)
        .where(eq(organization.slug, `personal-${userId.slice(0, 8)}`)),
    );
    expect(Number(orgs!.n)).toBe(1);
  });

  it("does not duplicate Personal Workspace on second call", async () => {
    const userId = `u2-${SFX}`;
    await createUser(userId, `u2-${SFX}@example.com`);

    // First call — signup hook path (or initial resolveContext)
    const ctx1 = await resolveContext(
      env as unknown as { HYPERDRIVE: { connectionString: string } },
      userId,
    );
    expect(ctx1.organizationId).toBeTruthy();

    // Second call — resolveContext fires again in a subsequent request
    const ctx2 = await resolveContext(
      env as unknown as { HYPERDRIVE: { connectionString: string } },
      userId,
    );
    expect(ctx2.organizationId).toBe(ctx1.organizationId);

    // Verify only one Personal Workspace for this user's slug
    const [orgs] = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(organization)
        .where(eq(organization.slug, `personal-${userId.slice(0, 8)}`)),
    );
    expect(Number(orgs!.n)).toBe(1);
  });

  it("handles near-simultaneous calls from the same user (race condition)", async () => {
    const userId = `u3-${SFX}`;
    await createUser(userId, `u3-${SFX}@example.com`);

    // Fire two concurrent resolveContext calls. In the test runtime (workerd
    // SQLite) queries are serialized by the binding, but the async interleaving
    // still exercises the TOCTOU gap: both read memberships (0), both fail the
    // select-before-insert check, then one insert succeeds and the other hits
    // the UNIQUE(slug) constraint and recovers via the catch block.
    const [ctxA, ctxB] = await Promise.all([
      resolveContext(env as unknown as { HYPERDRIVE: { connectionString: string } }, userId),
      resolveContext(env as unknown as { HYPERDRIVE: { connectionString: string } }, userId),
    ]);

    // Both should return a valid org (neither should throw)
    expect(ctxA.organizationId).toBeTruthy();
    expect(ctxB.organizationId).toBeTruthy();
    // Both resolved to the same org (either by shared INSERT or catch+recovery)
    expect(ctxA.organizationId).toBe(ctxB.organizationId);

    // Verify only ONE Personal Workspace exists for this user's slug
    const [orgs] = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(organization)
        .where(eq(organization.slug, `personal-${userId.slice(0, 8)}`)),
    );
    expect(Number(orgs!.n)).toBe(1);

    // Verify only ONE member record for this specific user
    const [members] = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(member)
        .where(eq(member.userId, userId)),
    );
    expect(Number(members!.n)).toBe(1);
  });

  it("works correctly for users who already have non-personal memberships", async () => {
    const userId = `u4-${SFX}`;
    const orgId = `existing-org-${SFX}`;
    await createUser(userId, `u4-${SFX}@example.com`);

    // Create an existing org and membership (simulates invited user)
    const now = new Date();
    await withTestDb(async (db) => {
      await db.insert(organization).values({
        id: orgId,
        name: "Test Org",
        slug: `test-org-${SFX}`,
        createdAt: now,
      });
      await db.insert(member).values({
        id: "m-" + crypto.randomUUID(),
        organizationId: orgId,
        userId,
        role: "member",
        createdAt: now,
      });
    });

    // resolveContext should return the existing org, not create a personal one
    const ctx = await resolveContext(
      env as unknown as { HYPERDRIVE: { connectionString: string } },
      userId,
    );
    expect(ctx.organizationId).toBe(orgId);

    // Verify the user has exactly 1 membership (the existing org — no personal workspace created)
    const [memberships] = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(member)
        .where(eq(member.userId, userId)),
    );
    expect(Number(memberships!.n)).toBe(1);
  });
});
