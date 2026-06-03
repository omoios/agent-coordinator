import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createDb } from "../src/db/schema";
import { tenantSecret } from "../src/db/app-schema";
import { createSecretRepo } from "../src/lib/secret-repo";
import { encrypt, SecretError } from "../src/lib/crypto";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * Cross-tenant secret isolation — the load-bearing boundary for v1 BYOK.
 *
 * v1 injects tenants' *raw* provider keys into their sandbox (no gateway), so
 * the only thing preventing org A's key from reaching org B's run is the
 * scoping in `fetchTenantSecrets` → `secret-repo`. This pins both defenses:
 *
 *   1. Query scoping  — every read filters by `ctx.organizationId`; org B
 *      never sees org A's rows (even when a repo slug matches).
 *   2. Crypto binding — `deriveTenantKey` keys AES-GCM on `organizationId`, so
 *      a row mis-attributed to another org (a hypothetical scoping regression)
 *      still cannot be decrypted as that org. Provider keys fail closed
 *      (throw → halts spawn); non-provider keys are skipped, never surfaced.
 *
 * A regression in either layer is a cross-tenant credential leak, so this test
 * must stay green.
 */

// Unique suffix so rows don't collide with other test files (shared D1).
const SFX = "sec-" + crypto.randomUUID().slice(0, 8);
const ORG_A = `org-a-${SFX}`;
const ORG_B = `org-b-${SFX}`;
const USER = `user-${SFX}`;
const now = 1_700_000_000_000;

const KEY = env.ENCRYPTION_KEY;
const ctxA = { userId: USER, organizationId: ORG_A };
const ctxB = { userId: USER, organizationId: ORG_B };

const db = createDb(env.DB);
const repo = createSecretRepo(db);

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function seedParents() {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
  )
    .bind(USER, "Sec Tester", `${USER}@example.com`, now, now)
    .run();
  for (const orgId of [ORG_A, ORG_B]) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(orgId, `Org ${orgId}`, orgId, now)
      .run();
  }
}

/** Plant a row encrypted for `encryptedForOrg` but stored under `storedUnderOrg`. */
async function plantMislabeledRow(
  storedUnderOrg: string,
  encryptedForOrg: string,
  key: string,
  value: string,
) {
  const payload = await encrypt(KEY, encryptedForOrg, value);
  await db.insert(tenantSecret).values({
    id: crypto.randomUUID(),
    organizationId: storedUnderOrg,
    key,
    encryptedValue: payload.encryptedValue,
    keyVersion: payload.keyVersion,
    keyId: payload.keyId,
    iv: payload.iv,
    tag: payload.tag,
    createdByUserId: USER,
  });
}

describe("Cross-tenant secret isolation", () => {
  beforeAll(async () => {
    await applySchema();
    await seedParents();
  });

  beforeEach(async () => {
    await env.DB.prepare(
      "DELETE FROM tenant_secret WHERE organization_id IN (?, ?)",
    )
      .bind(ORG_A, ORG_B)
      .run();
  });

  it("getAllDecrypted returns only the caller org's secrets", async () => {
    await repo.set(ctxA, KEY, { key: "OPENAI_API_KEY", value: "sk-org-A-secret" });
    await repo.set(ctxA, KEY, { key: "APP_CONFIG", value: "a-only" });

    const aSecrets = await repo.getAllDecrypted(ctxA, KEY);
    expect(aSecrets.OPENAI_API_KEY).toBe("sk-org-A-secret");
    expect(aSecrets.APP_CONFIG).toBe("a-only");

    // Org B stored nothing — must see none of org A's secrets.
    const bSecrets = await repo.getAllDecrypted(ctxB, KEY);
    expect(bSecrets).toEqual({});
  });

  it("getEffectiveForRepo is org-scoped — a matching repo slug never crosses tenants", async () => {
    // Both orgs own a repo-scoped secret under the SAME owner/name. Only the
    // organization_id should disambiguate them.
    await repo.set(ctxA, KEY, {
      key: "DEPLOY_TOKEN",
      value: "A-token",
      repoOwner: "acme",
      repoName: "app",
    });
    await repo.set(ctxB, KEY, {
      key: "DEPLOY_TOKEN",
      value: "B-token",
      repoOwner: "acme",
      repoName: "app",
    });

    const aEff = await repo.getEffectiveForRepo(ctxA, KEY, "acme", "app");
    expect(aEff.DEPLOY_TOKEN).toBe("A-token");

    const bEff = await repo.getEffectiveForRepo(ctxB, KEY, "acme", "app");
    expect(bEff.DEPLOY_TOKEN).toBe("B-token");
  });

  it("get() never decrypts another org's value into this org", async () => {
    await repo.set(ctxA, KEY, { key: "OPENAI_API_KEY", value: "sk-org-A-secret" });
    // Same key name, different org → must miss, not return A's value.
    expect(await repo.get(ctxB, KEY, "OPENAI_API_KEY")).toBeNull();
  });

  it("a provider key mis-attributed to another org fails closed (halts spawn)", async () => {
    // Simulate a query-scoping regression: row encrypted for A, stored under B.
    // Crypto binding to organization_id makes it undecryptable as B; since it
    // is a provider key, the read must THROW rather than silently drop it.
    await plantMislabeledRow(ORG_B, ORG_A, "OPENAI_API_KEY", "sk-A-leaked");
    await expect(repo.getAllDecrypted(ctxB, KEY)).rejects.toBeInstanceOf(SecretError);
  });

  it("a non-provider mis-attributed row is skipped, never surfaced as plaintext", async () => {
    await plantMislabeledRow(ORG_B, ORG_A, "APP_CONFIG", "a-only-config");
    const bSecrets = await repo.getAllDecrypted(ctxB, KEY);
    // The cross-tenant ciphertext cannot be decrypted as B, so the key is
    // absent — B never receives A's plaintext.
    expect(bSecrets.APP_CONFIG).toBeUndefined();
  });
});
