import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import { TestKit, type TestUser } from "../helpers/test-client";
import { AuditActions } from "../../src/lib/audit";

/**
 * DoD GAP #14 — secret-version persistence over the HTTP surface.
 *
 * Pins two contract conditions on the real worker (not the repo unit layer):
 *   1. EVERY `PUT /api/secrets/:key` appends a `secret_versions` row linked to
 *      the live `tenant_secret` row (append-only history; the live ciphertext on
 *      `tenant_secret` is overwritten in place, but a version row is appended).
 *   2. The `secret.updated` audit row carries the KEY NAME (target_id) and never
 *      the plaintext value, in either target or metadata.
 *
 * Table/column names verified against src/db/app-schema.ts + src/lib/secret-repo.ts:
 *   - history table: `secret_versions` (cols `secret_id`, `organization_id`, `version`, …)
 *   - live row:      `tenant_secret` (org-root row has `scope_id IS NULL`)
 *   - audit:         `audit_log` (action `secret.updated`, target_id = key name)
 *
 * Runs in @cloudflare/vitest-pool-workers: drive the worker via the cookie path
 * (owner of a fresh personal org passes both `secrets:write` scope and the
 * `secret`→`create` capability), then read D1 state directly via env.DB.
 */

const SECRET_KEY = "TEST_VERSIONED";

/** Look up the live org-root tenant_secret row id for a key in an org. */
async function liveOrgSecretId(orgId: string, key: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT id FROM tenant_secret WHERE organization_id = ? AND key = ? AND scope_id IS NULL",
  )
    .bind(orgId, key)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** Count secret_versions rows linked to a given live secret id. */
async function versionCountForSecret(secretId: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM secret_versions WHERE secret_id = ?",
  )
    .bind(secretId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Read the secret.updated audit row for a key in an org (newest first). */
async function latestSecretUpdatedAudit(
  orgId: string,
  key: string,
): Promise<{ target_id: string; target_type: string; metadata: string | null } | null> {
  return env.DB.prepare(
    "SELECT target_id, target_type, metadata FROM audit_log WHERE organization_id = ? AND action = ? AND target_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
  )
    .bind(orgId, AuditActions.SECRET_UPDATED, key)
    .first<{ target_id: string; target_type: string; metadata: string | null }>();
}

describe("secret-version persistence (HTTP) — every PUT appends a version row", () => {
  let owner: TestUser;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("secver");
  });

  it("first PUT returns 200 and appends exactly one secret_versions row", async () => {
    const r = await owner.call("PUT", `/api/secrets/${SECRET_KEY}`, { value: "v1" });
    expect(r.status).toBe(200);

    const secretId = await liveOrgSecretId(owner.orgId, SECRET_KEY);
    expect(secretId).not.toBeNull();
    expect(await versionCountForSecret(secretId!)).toBe(1);
  });

  it("second PUT (overwrite) returns 200, keeps the live value latest, and appends a 2nd version row", async () => {
    const r = await owner.call("PUT", `/api/secrets/${SECRET_KEY}`, { value: "v2" });
    expect(r.status).toBe(200);

    // Live ciphertext is overwritten in place: still a single org-root row.
    const liveRows = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM tenant_secret WHERE organization_id = ? AND key = ? AND scope_id IS NULL",
    )
      .bind(owner.orgId, SECRET_KEY)
      .first<{ n: number }>();
    expect(liveRows?.n).toBe(1);

    // History is append-only: two writes → two version rows on the same secret_id.
    const secretId = await liveOrgSecretId(owner.orgId, SECRET_KEY);
    expect(secretId).not.toBeNull();
    expect(await versionCountForSecret(secretId!)).toBe(2);
  });

  it("the two version rows carry monotonic versions 1,2 (append-only history)", async () => {
    const secretId = await liveOrgSecretId(owner.orgId, SECRET_KEY);
    expect(secretId).not.toBeNull();
    const { results } = await env.DB.prepare(
      "SELECT version FROM secret_versions WHERE secret_id = ? ORDER BY version ASC",
    )
      .bind(secretId!)
      .all<{ version: number }>();
    expect(results.map((v) => v.version)).toEqual([1, 2]);
  });

  it("secret.updated audit row carries the key name (target) but never the plaintext value", async () => {
    const audit = await latestSecretUpdatedAudit(owner.orgId, SECRET_KEY);
    expect(audit).not.toBeNull();
    // target_id is the KEY NAME, not the value.
    expect(audit!.target_id).toBe(SECRET_KEY);
    expect(audit!.target_type).toBe("secret");
    // No plaintext anywhere in the audit row's metadata.
    const metadata = audit!.metadata ?? "";
    expect(metadata).not.toContain("v1");
    expect(metadata).not.toContain("v2");
  });
});
