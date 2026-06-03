import { describe, it, expect, beforeAll } from "vitest";
import { and, count, eq, isNull, desc } from "drizzle-orm";
import { TestKit, type TestUser } from "../helpers/test-client";
import { withTestDb } from "../helpers/auth";
import { AuditActions } from "../../src/lib/audit";
import { tenantSecret, secretVersion, auditLog } from "../../src/db/pg/app-schema";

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
 * Table/column names verified against src/db/pg/app-schema.ts + src/lib/secret-repo.ts:
 *   - history table: `secret_versions` (cols `secret_id`, `organization_id`, `version`, …)
 *   - live row:      `tenant_secret` (org-root row has `scope_id IS NULL`)
 *   - audit:         `audit_log` (action `secret.updated`, target_id = key name)
 *
 * Runs in @cloudflare/vitest-pool-workers: drive the worker via the cookie path
 * (owner of a fresh personal org passes both `secrets:write` scope and the
 * `secret`→`create` capability), then read Postgres state directly via withTestDb.
 */

const SECRET_KEY = "TEST_VERSIONED";

/** Look up the live org-root tenant_secret row id for a key in an org. */
async function liveOrgSecretId(orgId: string, key: string): Promise<string | null> {
  const rows = await withTestDb((db) =>
    db
      .select({ id: tenantSecret.id })
      .from(tenantSecret)
      .where(
        and(
          eq(tenantSecret.organizationId, orgId),
          eq(tenantSecret.key, key),
          isNull(tenantSecret.scopeId),
        ),
      )
      .limit(1),
  );
  return rows[0]?.id ?? null;
}

/** Count secret_versions rows linked to a given live secret id. */
async function versionCountForSecret(secretId: string): Promise<number> {
  const rows = await withTestDb((db) =>
    db
      .select({ n: count() })
      .from(secretVersion)
      .where(eq(secretVersion.secretId, secretId)),
  );
  return Number(rows[0]?.n ?? 0);
}

/** Read the secret.updated audit row for a key in an org (newest first). */
async function latestSecretUpdatedAudit(
  orgId: string,
  key: string,
): Promise<{ targetId: string; targetType: string; metadata: string | null } | null> {
  const rows = await withTestDb((db) =>
    db
      .select({
        targetId: auditLog.targetId,
        targetType: auditLog.targetType,
        metadata: auditLog.metadata,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.organizationId, orgId),
          eq(auditLog.action, AuditActions.SECRET_UPDATED),
          eq(auditLog.targetId, key),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(1),
  );
  return rows[0] ?? null;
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

    // Live ciphertext is overwritten in place: still a single org-root row (tenant-scoped count).
    const liveCount = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(tenantSecret)
        .where(
          and(
            eq(tenantSecret.organizationId, owner.orgId),
            eq(tenantSecret.key, SECRET_KEY),
            isNull(tenantSecret.scopeId),
          ),
        ),
    );
    expect(Number(liveCount[0]?.n ?? 0)).toBe(1);

    // History is append-only: two writes → two version rows on the same secret_id.
    const secretId = await liveOrgSecretId(owner.orgId, SECRET_KEY);
    expect(secretId).not.toBeNull();
    expect(await versionCountForSecret(secretId!)).toBe(2);
  });

  it("the two version rows carry monotonic versions 1,2 (append-only history)", async () => {
    const secretId = await liveOrgSecretId(owner.orgId, SECRET_KEY);
    expect(secretId).not.toBeNull();
    const rows = await withTestDb((db) =>
      db
        .select({ version: secretVersion.version })
        .from(secretVersion)
        .where(eq(secretVersion.secretId, secretId!))
        .orderBy(secretVersion.version),
    );
    expect(rows.map((v) => v.version)).toEqual([1, 2]);
  });

  it("secret.updated audit row carries the key name (target) but never the plaintext value", async () => {
    const audit = await latestSecretUpdatedAudit(owner.orgId, SECRET_KEY);
    expect(audit).not.toBeNull();
    // targetId is the KEY NAME, not the value.
    expect(audit!.targetId).toBe(SECRET_KEY);
    expect(audit!.targetType).toBe("secret");
    // No plaintext anywhere in the audit row's metadata.
    const metadata = audit!.metadata ?? "";
    expect(metadata).not.toContain("v1");
    expect(metadata).not.toContain("v2");
  });
});
