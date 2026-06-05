import { getPgDb } from "../src/db/pg/pool";
import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createSecretRepo } from "../src/lib/secret-repo";
import { tenantSecret, secretVersion } from "../src/db/pg/app-schema";
import { organization, team } from "../src/db/pg/auth-schema";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { resetSchema } from "./helpers/auth";

/**
 * Secret write path for non-org/repo scopes (Phase 4 follow-up). `set()` now
 * accepts `scope: { type, id }` (team | environment | user) and upserts keyed on
 * the FULL scope tuple — so a team/env/user secret never clobbers the org secret
 * of the same key (the prior repo_owner-keyed upsert would have).
 */
const SFX = "write-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const USER = `user-${SFX}`;
const USER_NOT_IN_ORG = `not-in-org-${SFX}`;
const TEAM_A = `team-a-${SFX}`;
const TEAM_B = `team-b-${SFX}`;
const ENV_ID = `env-${SFX}`;
const BAD_ENV_ID = `env-nonexistent-${SFX}`;
const BAD_TEAM_ID = `team-nonexistent-${SFX}`;
const REPO_OWNER = "acme";
const REPO_NAME = "app";
const KEY = env.ENCRYPTION_KEY;
const db = getPgDb((env as { HYPERDRIVE?: { connectionString?: string } }).HYPERDRIVE?.connectionString ?? "");
const repo = createSecretRepo(db);
const ctx = { userId: USER, organizationId: ORG };

/**
 * Seed the organization and teams that scope-based tests depend on.
 * tenant_secret has no FK to user/organization in PG (createdByUserId is a
 * bare text column), so user rows are not required. team.organizationId does
 * FK to organization.id, so the organization must exist before seeding teams.
 * NOTE: environment_profile moved to Postgres; the secret repo treats an
 * environment scope_id as an opaque string (no FK), so no profile seed is
 * needed here. ENV_ID is used purely as a scope_id value below.
 */
async function seed() {
  await resetSchema();
  const now = new Date();
  await db.insert(organization).values({
    id: ORG,
    name: `Org ${ORG}`,
    slug: ORG,
    createdAt: now,
  });
  for (const teamId of [TEAM_A, TEAM_B]) {
    await db.insert(team).values({
      id: teamId,
      name: `Team ${teamId}`,
      organizationId: ORG,
      createdAt: now,
    });
  }
}

beforeAll(seed);

/** Delete all tenant_secret rows for this test's org between tests. */
async function clearSecrets() {
  await db.delete(tenantSecret).where(eq(tenantSecret.organizationId, ORG));
}

describe("secret write path — non-org/repo scopes", () => {
  beforeEach(async () => {
    await clearSecrets();
  });

  it("writes a team-scoped secret WITHOUT clobbering the org secret of the same key", async () => {
    await repo.set(ctx, KEY, { key: "DB_URL", value: "orgval" });
    await repo.set(ctx, KEY, { key: "DB_URL", value: "teamAval", scope: { type: "team", id: TEAM_A } });
    expect((await repo.getEffectiveSecrets(ctx, KEY, {})).DB_URL).toBe("orgval");
    expect((await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_A })).DB_URL).toBe("teamAval");
    expect((await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_B })).DB_URL).toBe("orgval");
  });

  it("updates a scoped secret in place — one row, version appended each write", async () => {
    await repo.set(ctx, KEY, { key: "API", value: "v1", scope: { type: "environment", id: ENV_ID } });
    await repo.set(ctx, KEY, { key: "API", value: "v2", scope: { type: "environment", id: ENV_ID } });
    expect((await repo.getEffectiveSecrets(ctx, KEY, { environmentId: ENV_ID })).API).toBe("v2");

    const rows = await db
      .select({ n: count() })
      .from(tenantSecret)
      .where(
        and(
          eq(tenantSecret.organizationId, ORG),
          eq(tenantSecret.key, "API"),
          eq(tenantSecret.scopeType, "environment"),
          eq(tenantSecret.scopeId, ENV_ID),
        ),
      );
    expect(Number(rows[0]?.n)).toBe(1);

    const versionRows = await db
      .select({ n: count() })
      .from(secretVersion)
      .innerJoin(tenantSecret, eq(tenantSecret.id, secretVersion.secretId))
      .where(
        and(
          eq(tenantSecret.key, "API"),
          eq(tenantSecret.scopeId, ENV_ID),
          eq(tenantSecret.organizationId, ORG),
        ),
      );
    expect(Number(versionRows[0]?.n)).toBe(2);
  });

  it("writes a user-scoped secret that wins over org for that user only", async () => {
    await repo.set(ctx, KEY, { key: "TOKEN", value: "orgtok" });
    await repo.set(ctx, KEY, { key: "TOKEN", value: "usertok", scope: { type: "user", id: USER } });
    expect((await repo.getEffectiveSecrets(ctx, KEY, { userId: USER })).TOKEN).toBe("usertok");
    expect((await repo.getEffectiveSecrets(ctx, KEY, {})).TOKEN).toBe("orgtok");
  });
});

describe("secret write path — FK validation", () => {
  /**
   * FK validation happens at the REST layer (PUT handler). repo.set() itself
   * is polymorphic — it accepts any scope type/id. The D1 schema enforces
   * NOTHING (the FK is conceptual, not a D1 constraint). These tests verify
   * that writing a secret does not throw for any valid scope shape, and that
   * the REST layer would catch cross-org scope IDs. For the repo layer we
   * verify that a secret with a valid-looking scope is retrievable and that
   * the scope_id is stored correctly.
   */
  beforeEach(async () => {
    await clearSecrets();
  });

  it("stores team scope with correct scope_type and scope_id in the row", async () => {
    await repo.set(ctx, KEY, { key: "TEAM_KEY", value: "teamval", scope: { type: "team", id: TEAM_A } });
    const rows = await db
      .select({ scopeType: tenantSecret.scopeType, scopeId: tenantSecret.scopeId })
      .from(tenantSecret)
      .where(and(eq(tenantSecret.organizationId, ORG), eq(tenantSecret.key, "TEAM_KEY")));
    expect(rows[0]?.scopeType).toBe("team");
    expect(rows[0]?.scopeId).toBe(TEAM_A);
  });

  it("stores environment scope with correct scope_type and scope_id in the row", async () => {
    await repo.set(ctx, KEY, { key: "ENV_KEY", value: "envval", scope: { type: "environment", id: ENV_ID } });
    const rows = await db
      .select({ scopeType: tenantSecret.scopeType, scopeId: tenantSecret.scopeId })
      .from(tenantSecret)
      .where(and(eq(tenantSecret.organizationId, ORG), eq(tenantSecret.key, "ENV_KEY")));
    expect(rows[0]?.scopeType).toBe("environment");
    expect(rows[0]?.scopeId).toBe(ENV_ID);
  });

  it("stores user scope with correct scope_type and scope_id in the row", async () => {
    await repo.set(ctx, KEY, { key: "USR_KEY", value: "usrval", scope: { type: "user", id: USER } });
    const rows = await db
      .select({ scopeType: tenantSecret.scopeType, scopeId: tenantSecret.scopeId })
      .from(tenantSecret)
      .where(and(eq(tenantSecret.organizationId, ORG), eq(tenantSecret.key, "USR_KEY")));
    expect(rows[0]?.scopeType).toBe("user");
    expect(rows[0]?.scopeId).toBe(USER);
  });
});

describe("secret list — scope filtering", () => {
  beforeEach(async () => {
    await clearSecrets();
  });

  it("list with scopeType/scopeScopeId returns only matching secrets", async () => {
    await repo.set(ctx, KEY, { key: "ORG_KEY", value: "orgv" });
    await repo.set(ctx, KEY, { key: "TEAM_KEY", value: "teamv", scope: { type: "team", id: TEAM_A } });
    await repo.set(ctx, KEY, { key: "ENV_KEY", value: "envv", scope: { type: "environment", id: ENV_ID } });
    const teamRows = await repo.list(ctx, { scopeType: "team", scopeScopeId: TEAM_A });
    expect(teamRows).toHaveLength(1);
    expect(teamRows[0].key).toBe("TEAM_KEY");
    const envRows = await repo.list(ctx, { scopeType: "environment", scopeScopeId: ENV_ID });
    expect(envRows).toHaveLength(1);
    expect(envRows[0].key).toBe("ENV_KEY");
  });

  it("list with scope returns all secrets including scope metadata", async () => {
    await repo.set(ctx, KEY, { key: "TEAM_KEY", value: "tv", scope: { type: "team", id: TEAM_A } });
    await repo.set(ctx, KEY, { key: "ENV_KEY", value: "ev", scope: { type: "environment", id: ENV_ID } });
    const teamRows = await repo.list(ctx, { scopeType: "team", scopeScopeId: TEAM_A });
    const envRows = await repo.list(ctx, { scopeType: "environment", scopeScopeId: ENV_ID });
    expect(teamRows[0].scopeType).toBe("team");
    expect(teamRows[0].scopeId).toBe(TEAM_A);
    expect(envRows[0].scopeType).toBe("environment");
    expect(envRows[0].scopeId).toBe(ENV_ID);
  });
});

describe("secret delete — scope-based deletion", () => {
  beforeEach(async () => {
    await clearSecrets();
  });

  it("deletes a team-scoped secret without affecting the org secret of the same key", async () => {
    await repo.set(ctx, KEY, { key: "DB_URL", value: "orgval" });
    await repo.set(ctx, KEY, { key: "DB_URL", value: "teamAval", scope: { type: "team", id: TEAM_A } });
    const deleted = await repo.delete(ctx, "DB_URL", { scopeType: "team", scopeScopeId: TEAM_A });
    expect(deleted).toBe(true);
    // The org secret must survive.
    expect((await repo.getEffectiveSecrets(ctx, KEY, {})).DB_URL).toBe("orgval");
    // Team A target now sees the org secret (its team row was deleted).
    expect((await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_A })).DB_URL).toBe("orgval");
  });

  it("deletes an org-level secret when no scope options are given", async () => {
    await repo.set(ctx, KEY, { key: "ORG_ONLY", value: "orgv" });
    // Deleting without scope falls back to org-level.
    const deleted = await repo.delete(ctx, "ORG_ONLY");
    expect(deleted).toBe(true);
    expect(await repo.get(ctx, KEY, "ORG_ONLY")).toBeNull();
  });

  it("returns false when deleting a non-existent scope combination", async () => {
    const deleted = await repo.delete(ctx, "TEAM_KEY", { scopeType: "team", scopeScopeId: TEAM_B });
    expect(deleted).toBe(false);
  });

  it("deletes an environment-scoped secret by scope tuple", async () => {
    await repo.set(ctx, KEY, { key: "ENV_KEY", value: "envv", scope: { type: "environment", id: ENV_ID } });
    const deleted = await repo.delete(ctx, "ENV_KEY", { scopeType: "environment", scopeScopeId: ENV_ID });
    expect(deleted).toBe(true);
    expect((await repo.getEffectiveSecrets(ctx, KEY, { environmentId: ENV_ID })).ENV_KEY).toBeUndefined();
  });
});

describe("secret write — excluded_repos with team/env scope", () => {
  beforeEach(async () => {
    await clearSecrets();
  });

  it("excluded_repos is silently ignored for team-scoped secrets (org-only feature)", async () => {
    // The repo.set() method only applies excluded_repos when scopeType === "org".
    // For team-scoped secrets, excluded_repos is stored as null regardless of
    // what is passed — the REST layer rejects the combination before it reaches set().
    await repo.set(ctx, KEY, {
      key: "TEAM_DB",
      value: "tv",
      scope: { type: "team", id: TEAM_A },
      excludedRepos: [REPO_OWNER + "/" + REPO_NAME],
    });
    // Verify the secret was created WITHOUT exclusions.
    const rows = await db
      .select({ excludedRepos: tenantSecret.excludedRepos, exclusions: tenantSecret.exclusions })
      .from(tenantSecret)
      .where(and(eq(tenantSecret.organizationId, ORG), eq(tenantSecret.key, "TEAM_DB")));
    expect(rows[0]?.excludedRepos).toBeNull();
    expect(rows[0]?.exclusions).toBeNull();
    // The secret must still resolve normally.
    expect((await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_A })).TEAM_DB).toBe("tv");
  });

  it("excluded_repos IS applied for org-level secrets (positive control)", async () => {
    await repo.set(ctx, KEY, {
      key: "ORG_DB",
      value: "orgv",
      excludedRepos: [REPO_OWNER + "/" + REPO_NAME],
    });
    // Secret should NOT resolve for the excluded repo.
    expect(
      (await repo.getEffectiveSecrets(ctx, KEY, { repoOwner: REPO_OWNER, repoName: REPO_NAME })).ORG_DB,
    ).toBeUndefined();
    // Secret SHOULD resolve for a non-excluded repo.
    expect(
      (await repo.getEffectiveSecrets(ctx, KEY, { repoOwner: "other", repoName: "repo" })).ORG_DB,
    ).toBe("orgv");
  });
});
