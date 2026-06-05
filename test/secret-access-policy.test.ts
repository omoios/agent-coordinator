import { getPgDb } from "../src/db/pg/pool";
import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq, and } from "drizzle-orm";
import { createSecretRepo } from "../src/lib/secret-repo";
import { withTestDb, resetSchema } from "./helpers/auth";
import { user, organization } from "../src/db/pg/auth-schema";
import { tenantSecret, secretAccessPolicy } from "../src/db/pg/app-schema";

/**
 * Per-secret access policies — allowlist narrowing at the runtime-injection path
 * (Phase 4 follow-up #1). When `getEffectiveSecrets` is called with the run's
 * principals, a secret carrying any `use_runtime` policy row is injected ONLY for
 * principals on its allowlist; secrets with no policy rows fall back to the role
 * grant (already gated upstream). With no principals supplied, no narrowing.
 */
const SFX = "acl-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const USER = `user-${SFX}`;
const KEY = env.ENCRYPTION_KEY;
const repo = createSecretRepo(getPgDb((env as { HYPERDRIVE?: { connectionString?: string } }).HYPERDRIVE?.connectionString ?? ""));
const ctx = { userId: USER, organizationId: ORG };

async function seed() {
  await resetSchema();
  const now = new Date();
  await withTestDb(async (db) => {
    await db
      .insert(user)
      .values({
        id: USER,
        name: "ACL Tester",
        email: `${USER}@example.com`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(organization)
      .values({
        id: ORG,
        name: `Org ${ORG}`,
        slug: ORG,
        createdAt: now,
      })
      .onConflictDoNothing();
  });
}

async function orgSecretId(key: string): Promise<string> {
  const rows = await withTestDb((db) =>
    db
      .select({ id: tenantSecret.id })
      .from(tenantSecret)
      .where(
        and(
          eq(tenantSecret.organizationId, ORG),
          eq(tenantSecret.key, key),
          eq(tenantSecret.scopeType, "org"),
        ),
      )
      .limit(1),
  );
  if (!rows[0]?.id) throw new Error(`no org secret ${key}`);
  return rows[0].id;
}

async function addPolicy(
  secretId: string,
  principalType: "role" | "team" | "user",
  principalId: string,
  capability: "read_metadata" | "use_runtime",
) {
  await withTestDb((db) =>
    db.insert(secretAccessPolicy).values({
      id: crypto.randomUUID(),
      organizationId: ORG,
      secretId,
      principalType,
      principalId,
      capability,
    }),
  );
}

beforeAll(seed);

describe("secret access policies — use_runtime allowlist narrowing", () => {
  it("withholds a policy-restricted secret from off-allowlist principals, keeps it for on-allowlist ones; unrestricted secrets always pass", async () => {
    await repo.set(ctx, KEY, { key: "RESTRICTED", value: "v-restricted" });
    await repo.set(ctx, KEY, { key: "OPEN", value: "v-open" });
    await addPolicy(await orgSecretId("RESTRICTED"), "role", "owner", "use_runtime");
    const asOwner = await repo.getEffectiveSecrets(ctx, KEY, {
      principals: [{ type: "role", id: "owner" }],
    });
    expect(asOwner.RESTRICTED).toBe("v-restricted");
    expect(asOwner.OPEN).toBe("v-open"); // no policy → role grant
    const asMember = await repo.getEffectiveSecrets(ctx, KEY, {
      principals: [{ type: "role", id: "member" }],
    });
    expect(asMember.RESTRICTED).toBeUndefined(); // off allowlist → withheld
    expect(asMember.OPEN).toBe("v-open");
  });

  it("matches a user principal on the allowlist", async () => {
    await repo.set(ctx, KEY, { key: "USERONLY", value: "v-user" });
    await addPolicy(await orgSecretId("USERONLY"), "user", USER, "use_runtime");
    const asUser = await repo.getEffectiveSecrets(ctx, KEY, {
      principals: [{ type: "user", id: USER }],
    });
    expect(asUser.USERONLY).toBe("v-user");
    const asOther = await repo.getEffectiveSecrets(ctx, KEY, {
      principals: [{ type: "user", id: "someone-else" }],
    });
    expect(asOther.USERONLY).toBeUndefined();
  });

  it("does NOT narrow when no principals are supplied (legacy / list path)", async () => {
    await repo.set(ctx, KEY, { key: "NOPRIN", value: "v" });
    await addPolicy(await orgSecretId("NOPRIN"), "role", "owner", "use_runtime");
    const eff = await repo.getEffectiveSecrets(ctx, KEY, {});
    expect(eff.NOPRIN).toBe("v"); // policies ignored without a principal set
  });

  it("a read_metadata-only policy does not gate use_runtime injection", async () => {
    await repo.set(ctx, KEY, { key: "METAONLY", value: "v" });
    await addPolicy(await orgSecretId("METAONLY"), "role", "owner", "read_metadata");
    const asMember = await repo.getEffectiveSecrets(ctx, KEY, {
      principals: [{ type: "role", id: "member" }],
    });
    expect(asMember.METAONLY).toBe("v"); // no use_runtime policy → not narrowed
  });
});
