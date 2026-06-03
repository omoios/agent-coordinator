import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createDb } from "../src/db/schema";
import { tenantSecret } from "../src/db/app-schema";
import { createSecretRepo } from "../src/lib/secret-repo";
import { encrypt } from "../src/lib/crypto";
import { SCHEMA_SQL } from "./schema-sql";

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
const now = 1_700_000_000_000;

const KEY = env.ENCRYPTION_KEY;
const db = createDb(env.DB);
const repo = createSecretRepo(db);

const ctxA = { userId: USER, organizationId: ORG };
const ctxB = { userId: USER, organizationId: ORG_B };

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(stmt).run();
  }
}

async function seedParents() {
  await applySchema();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
  )
    .bind(USER, "Life Tester", `${USER}@example.com`, now, now)
    .run();
  for (const org of [ORG, ORG_B]) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(org, `Org ${org}`, org, now)
      .run();
  }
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

async function clearSecrets() {
  for (const org of [ORG, ORG_B]) {
    await env.DB.prepare("DELETE FROM tenant_secret WHERE organization_id = ?").bind(org).run();
  }
}

async function rowCount(org: string, key: string): Promise<number> {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM tenant_secret WHERE organization_id = ? AND key = ? AND scope_type = 'org' AND scope_id IS NULL",
  )
    .bind(org, key)
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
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
  });

  it("a legacy NULL-status row resolves as active (backward-compat)", async () => {
    await plantRow({ org: ORG, key: "LEGACY_KEY", value: "legacy", status: null });
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).LEGACY_KEY).toBe("legacy");
    expect(await repo.get(ctxA, KEY, "LEGACY_KEY")).toBe("legacy");
  });

  it("rewriting a disabled secret reactivates it without creating a duplicate row", async () => {
    await repo.set(ctxA, KEY, { key: "API_TOKEN", value: "v1" });
    await repo.setStatus(ctxA, "API_TOKEN", "disabled");
    expect((await repo.getEffectiveSecrets(ctxA, KEY, {})).API_TOKEN).toBeUndefined();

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
