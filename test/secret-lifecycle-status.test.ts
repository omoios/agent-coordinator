import { getPgDb } from "../src/db/pg/pool";
import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { tenantSecret } from "../src/db/pg/app-schema";
import { createSecretRepo } from "../src/lib/secret-repo";
import { encrypt } from "../src/lib/crypto";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { resetSchema } from "./helpers/auth";

/**
 * Phase 0.5 — secret lifecycle status (active/disabled/revoked).
 *
 * Contract pinned here:
 *   - A disabled or revoked secret is NEVER returned by getEffectiveSecrets
 *     (the spawn-critical resolver) or get().
 *   - A legacy NULL-status row resolves as active (backward-compat).
 *   - Rewriting a disabled secret reactivates it WITHOUT creating a duplicate
 *     row (which would trip the per-scope-tuple partial unique indexes).
 *   - status is per-row + org-scoped: disabling org A's secret never affects
 *     org B's same-named secret.
 */
const SFX = "life-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const ORG_B = `orgb-${SFX}`;
const USER = `user-${SFX}`;
const KEY = env.ENCRYPTION_KEY;
const db = getPgDb((env as { HYPERDRIVE?: { connectionString?: string } }).HYPERDRIVE?.connectionString ?? "");
const repo = createSecretRepo(db);
const ctxA = { userId: USER, organizationId: ORG };
const ctxB = { userId: USER, organizationId: ORG_B };

/**
 * No FK constraints from tenant_secret to auth tables exist in PG, so no
 * parent-row seeding is needed. resetSchema() is a no-op; kept for
 * compatibility with the shared beforeAll pattern.
 */
async function seedParents() {
  await resetSchema();
}

/** Plant a row directly, optionally with an explicit (or NULL) status. */
async function plantRow(args: {
  org: string;
  key: string;
  value: string;
  status?: "active" | "disabled" | "revoked" | null;
}) {
  const payload = await encrypt(KEY, args.org, args.value);
  await db.insert(tenantSecret).values({
    id: crypto.randomUUID(),
    organizationId: args.org,
    key: args.key,
    encryptedValue: payload.encryptedValue,
    keyVersion: payload.keyVersion,
    keyId: payload.keyId,
    iv: payload.iv,
    tag: payload.tag,
    createdByUserId: USER,
    scopeType: "org",
    scopeId: null,
    status: args.status ?? null,
  } as typeof tenantSecret.$inferInsert);
}

/** Delete all tenant_secret rows for both test orgs between tests. */
async function clearSecrets() {
  await db
    .delete(tenantSecret)
    .where(inArray(tenantSecret.organizationId, [ORG, ORG_B]));
}

/** Count rows for a specific (org, key) org-scoped secret. */
async function rowCount(org: string, key: string): Promise<number> {
  const rows = await db
    .select({ n: count() })
    .from(tenantSecret)
    .where(
      and(
        eq(tenantSecret.organizationId, org),
        eq(tenantSecret.key, key),
        eq(tenantSecret.scopeType, "org"),
        isNull(tenantSecret.scopeId),
      ),
    );
  return Number(rows[0]?.n ?? 0);
}

describe("secret lifecycle status", () => {
  beforeAll(seedParents);
  beforeEach(clearSecrets);

  it("a disabled secret is excluded from getEffectiveSecrets and get()", async () => {
    await repo.set(ctxA, KEY, { key: "API_TOKEN", value: "live" });
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).API_TOKEN).toBe("live");
    const changed = await repo.setStatus(ctxA, "API_TOKEN", "disabled");
    expect(changed).toBe(true);
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).API_TOKEN).toBeUndefined();
    expect(await repo.get(ctxA, KEY, "API_TOKEN")).toBeNull();
  });

  it("a revoked secret is excluded too", async () => {
    await repo.set(ctxA, KEY, { key: "API_TOKEN", value: "live" });
    await repo.setStatus(ctxA, "API_TOKEN", "revoked");
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).API_TOKEN).toBeUndefined();
    expect(await repo.get(ctxA, KEY, "API_TOKEN")).toBeNull();
  });

  it("a legacy NULL-status row resolves as active (backward-compat)", async () => {
    await plantRow({ org: ORG, key: "LEGACY_KEY", value: "legacy", status: null });
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).LEGACY_KEY).toBe("legacy");
    expect(await repo.get(ctxA, KEY, "LEGACY_KEY")).toBe("legacy");
  });

  it("rewriting a disabled secret reactivates it without creating a duplicate row", async () => {
    await repo.set(ctxA, KEY, { key: "API_TOKEN", value: "v1" });
    await repo.setStatus(ctxA, "API_TOKEN", "disabled");
    // A new write reactivates and replaces the value — same tuple, one row.
    await repo.set(ctxA, KEY, { key: "API_TOKEN", value: "v2" });
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).API_TOKEN).toBe("v2");
    expect(await rowCount(ORG, "API_TOKEN")).toBe(1);
  });

  it("disabling org A's secret leaves org B's same-named secret intact", async () => {
    await repo.set(ctxA, KEY, { key: "SHARED", value: "a-val" });
    await repo.set(ctxB, KEY, { key: "SHARED", value: "b-val" });
    const disabledA = await repo.setStatus(ctxA, "SHARED", "disabled");
    expect(disabledA).toBe(true);
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).SHARED).toBeUndefined();
    expect((await repo.getEffectiveSecrets(ctxB, KEY, {})).SHARED).toBe("b-val");
  });

  it("setStatus returns false when no matching secret exists", async () => {
    expect(await repo.setStatus(ctxA, "NOPE", "disabled")).toBe(false);
  });
});
