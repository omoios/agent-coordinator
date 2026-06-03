import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createDb } from "../src/db/schema";
import { createSecretRepo } from "../src/lib/secret-repo";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * Secret versioning + rollback — Phase 4 (secrets-and-environments plan TODO 4).
 *
 * Contract:
 *   - `set()` appends a `secret_versions` row on EVERY write (monotonic
 *     `version` per `secret_id`); the live value still lives on `tenant_secret`.
 *   - `rollback(secretId, version)` restores that version's ciphertext to
 *     `tenant_secret` AND appends a new version row (rollback is itself a write).
 *
 * Runs inside cloudflare:test with drizzle migrations auto-applied by
 * vitest.config.ts, so the `secret_versions` table (migration 0013) exists.
 */

const SFX = "ver-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const USER = `user-${SFX}`;
const now = 1_700_000_000_000;

const KEY = env.ENCRYPTION_KEY;
const db = createDb(env.DB);
const repo = createSecretRepo(db);
const ctx = { userId: USER, organizationId: ORG };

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
    .bind(USER, "Ver Tester", `${USER}@example.com`, now, now)
    .run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(ORG, `Org ${ORG}`, ORG, now)
    .run();
}

async function clearSecrets() {
  // secret_versions cascades from tenant_secret (FK ON DELETE cascade); delete
  // versions first defensively in case cascade is not enforced in the isolate.
  await env.DB.prepare("DELETE FROM secret_versions WHERE organization_id = ?")
    .bind(ORG)
    .run();
  await env.DB.prepare("DELETE FROM tenant_secret WHERE organization_id = ?")
    .bind(ORG)
    .run();
}

/** Read all version rows for a secret, newest version last. */
async function listVersions(secretId: string) {
  const { results } = await env.DB.prepare(
    "SELECT version, encrypted_value, iv, tag FROM secret_versions WHERE secret_id = ? ORDER BY version ASC",
  )
    .bind(secretId)
    .all<{ version: number; encrypted_value: string; iv: string; tag: string }>();
  return results;
}

/** Look up the live tenant_secret row id for an org-level key. */
async function liveSecretId(key: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT id FROM tenant_secret WHERE organization_id = ? AND key = ? AND scope_id IS NULL",
  )
    .bind(ORG, key)
    .first<{ id: string }>();
  if (!row) throw new Error(`no live secret row for ${key}`);
  return row.id;
}

describe("Secret versions — append on write", () => {
  beforeAll(async () => {
    await seedParents();
  });

  beforeEach(async () => {
    await clearSecrets();
  });

  it("each set() appends a monotonic version row while the live value tracks the latest write", async () => {
    await repo.set(ctx, KEY, { key: "API_TOKEN", value: "v1-value" });
    await repo.set(ctx, KEY, { key: "API_TOKEN", value: "v2-value" });
    await repo.set(ctx, KEY, { key: "API_TOKEN", value: "v3-value" });

    const secretId = await liveSecretId("API_TOKEN");
    const versions = await listVersions(secretId);

    // Three writes → three version rows with monotonic versions 1,2,3.
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);

    // Live value is the newest write.
    expect(await repo.get(ctx, KEY, "API_TOKEN")).toBe("v3-value");
  });

  it("version rows are per-secret (a second key does not share the sequence)", async () => {
    await repo.set(ctx, KEY, { key: "FIRST", value: "a" });
    await repo.set(ctx, KEY, { key: "FIRST", value: "b" });
    await repo.set(ctx, KEY, { key: "SECOND", value: "x" });

    const firstId = await liveSecretId("FIRST");
    const secondId = await liveSecretId("SECOND");

    expect((await listVersions(firstId)).map((v) => v.version)).toEqual([1, 2]);
    // SECOND starts its own monotonic sequence at 1.
    expect((await listVersions(secondId)).map((v) => v.version)).toEqual([1]);
  });
});

describe("Secret versions — rollback restores a prior value", () => {
  beforeAll(async () => {
    await seedParents();
  });

  beforeEach(async () => {
    await clearSecrets();
  });

  it("rollback(secretId, version) restores that version's plaintext to the live row", async () => {
    await repo.set(ctx, KEY, { key: "ROTATING", value: "original" });
    await repo.set(ctx, KEY, { key: "ROTATING", value: "bad-rotation" });

    const secretId = await liveSecretId("ROTATING");
    expect(await repo.get(ctx, KEY, "ROTATING")).toBe("bad-rotation");

    // Restore version 1 (the original value).
    await repo.rollback(ctx, secretId, 1);

    // Live value is back to the original plaintext (decryptable end-to-end).
    expect(await repo.get(ctx, KEY, "ROTATING")).toBe("original");
  });

  it("rollback appends a NEW version row (it is itself a write, not a delete)", async () => {
    await repo.set(ctx, KEY, { key: "ROTATING", value: "v1" });
    await repo.set(ctx, KEY, { key: "ROTATING", value: "v2" });

    const secretId = await liveSecretId("ROTATING");
    const before = await listVersions(secretId);
    expect(before.map((v) => v.version)).toEqual([1, 2]);

    await repo.rollback(ctx, secretId, 1);

    const after = await listVersions(secretId);
    // A new monotonic version (3) records the rollback; history is append-only.
    expect(after.map((v) => v.version)).toEqual([1, 2, 3]);
    // The restored value equals version 1's value end-to-end.
    expect(await repo.get(ctx, KEY, "ROTATING")).toBe("v1");
  });
});
