import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";
import { resolveContext } from "../src/lib/resolve-context";

/**
 * Personal-workspace auto-creation race condition tests (Flow 6 in
 * 02-flow-analysis.md). Validates that the select-before-insert guard in
 * resolveContext produces exactly one "Personal Workspace" org per user,
 * even when the signup hook and resolveContext fire near-simultaneously.
 */
const SFX = "pw-" + crypto.randomUUID().slice(0, 8);

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function createUser(id: string, email: string): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?,?,?,?,?)",
  )
    .bind(id, id, email, now, now)
    .run();
}

describe("Personal workspace auto-creation (race condition guard)", () => {
  beforeAll(async () => {
    await applySchema();
  });

  it("creates a Personal Workspace for a user with no memberships", async () => {
    const userId = `u1-${SFX}`;
    await createUser(userId, `u1-${SFX}@example.com`);

    const ctx = await resolveContext(env, userId);
    expect(ctx.organizationId).toBeTruthy();
    expect(ctx.teamId).toBeUndefined();

    // Verify the personal workspace org was created with correct slug and metadata
    const org = await env.DB.prepare(
      "SELECT id, slug, metadata FROM organization WHERE id = ?",
    )
      .bind(ctx.organizationId)
      .first<{ id: string; slug: string; metadata: string }>();
    expect(org).toBeTruthy();
    expect(org!.slug).toBe(`personal-${userId.slice(0, 8)}`);
    expect(JSON.parse(org!.metadata)).toEqual({ kind: "personal" });

    // Verify member record exists with owner role
    const memberRow = await env.DB.prepare(
      "SELECT role FROM member WHERE organization_id = ? AND user_id = ?",
    )
      .bind(ctx.organizationId, userId)
      .first<{ role: string }>();
    expect(memberRow?.role).toBe("owner");

    // Verify only ONE personal workspace org
    const orgs = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM organization WHERE slug = ?",
    )
      .bind(`personal-${userId.slice(0, 8)}`)
      .first<{ count: number }>();
    expect(orgs!.count).toBe(1);
  });

  it("does not duplicate Personal Workspace on second call", async () => {
    const userId = `u2-${SFX}`;
    await createUser(userId, `u2-${SFX}@example.com`);

    // First call — signup hook path (or initial resolveContext)
    const ctx1 = await resolveContext(env, userId);
    expect(ctx1.organizationId).toBeTruthy();

    // Second call — resolveContext fires again in a subsequent request
    const ctx2 = await resolveContext(env, userId);
    expect(ctx2.organizationId).toBe(ctx1.organizationId);

    // Verify only one Personal Workspace
    const orgs = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM organization WHERE slug = ?",
    )
      .bind(`personal-${userId.slice(0, 8)}`)
      .first<{ count: number }>();
    expect(orgs!.count).toBe(1);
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
      resolveContext(env, userId),
      resolveContext(env, userId),
    ]);

    // Both should return a valid org (neither should throw)
    expect(ctxA.organizationId).toBeTruthy();
    expect(ctxB.organizationId).toBeTruthy();
    // Both resolved to the same org (either by shared INSERT or catch+recovery)
    expect(ctxA.organizationId).toBe(ctxB.organizationId);

    // Verify only ONE Personal Workspace exists
    const orgs = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM organization WHERE slug = ?",
    )
      .bind(`personal-${userId.slice(0, 8)}`)
      .first<{ count: number }>();
    expect(orgs!.count).toBe(1);

    // Verify only ONE member record
    const members = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM member WHERE user_id = ?",
    )
      .bind(userId)
      .first<{ count: number }>();
    expect(members!.count).toBe(1);
  });

  it("works correctly for users who already have non-personal memberships", async () => {
    const userId = `u4-${SFX}`;
    const orgId = `existing-org-${SFX}`;
    await createUser(userId, `u4-${SFX}@example.com`);

    // Create an existing org and membership (simulates invited user)
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES (?,?,?,?)",
    )
      .bind(orgId, "Test Org", `test-org-${SFX}`, now)
      .run();
    await env.DB.prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?,?,?,?,?)",
    )
      .bind("m-" + crypto.randomUUID(), orgId, userId, "member", now)
      .run();

    // resolveContext should return the existing org, not create a personal one
    const ctx = await resolveContext(env, userId);
    expect(ctx.organizationId).toBe(orgId);

    // No personal workspace should be created
    const personalOrgs = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM organization WHERE slug LIKE 'personal-%'",
    )
      .first<{ count: number }>();
    // The user has a membership, so the personal workspace path should not execute
    // (verify by checking no org with "personal-" slug was created for this user)
    // Actually this is a bit tricky since other tests may have created personal orgs.
    // Instead, verify the user has exactly 1 membership (the existing org)
    const memberships = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM member WHERE user_id = ?",
    )
      .bind(userId)
      .first<{ count: number }>();
    expect(memberships!.count).toBe(1);
  });
});
