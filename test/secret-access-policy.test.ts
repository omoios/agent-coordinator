import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { createDb } from "../src/db/schema";
import { createSecretRepo } from "../src/lib/secret-repo";
import { SCHEMA_SQL } from "./schema-sql";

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
const now = 1_700_000_000_000;

const KEY = env.ENCRYPTION_KEY;
const repo = createSecretRepo(createDb(env.DB));
const ctx = { userId: USER, organizationId: ORG };

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(stmt).run();
  }
}

async function seed() {
  await applySchema();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
  ).bind(USER, "ACL Tester", `${USER}@example.com`, now, now).run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
  ).bind(ORG, `Org ${ORG}`, ORG, now).run();
}

async function orgSecretId(key: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT id FROM tenant_secret WHERE organization_id = ? AND key = ? AND scope_type = 'org'",
  ).bind(ORG, key).first<{ id: string }>();
  if (!row?.id) throw new Error(`no org secret ${key}`);
  return row.id;
}

async function addPolicy(
  secretId: string,
  principalType: "role" | "team" | "user",
  principalId: string,
  capability: "read_metadata" | "use_runtime",
) {
  await env.DB.prepare(
    "INSERT INTO secret_access_policies (id, organization_id, secret_id, principal_type, principal_id, capability, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), ORG, secretId, principalType, principalId, capability, now).run();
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
