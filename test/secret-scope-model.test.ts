import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createDb } from "../src/db/schema";
import { tenantSecret } from "../src/db/app-schema";
import { createSecretRepo } from "../src/lib/secret-repo";
import { encrypt } from "../src/lib/crypto";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * Generalized secret scope model — Phase 4 (secrets-and-environments plan TODO 4).
 *
 * These QA scenarios pin the FIXED CONTRACT for `getEffectiveSecrets` and the
 * additive migration backfill. They are written against the contract API and
 * run inside a real Workers isolate (cloudflare:test) with the drizzle
 * migrations auto-applied by vitest.config.ts (`readD1Migrations('./drizzle')`
 * → `d1Migrations`), so `tenant_secret.{scope_type,scope_id,exclusions}` and the
 * `secret_versions` / `secret_access_policies` tables exist once migration 0013
 * has landed.
 *
 * Scenarios:
 *   1. Precedence collision — same key set at org/team/repo/environment/user;
 *      winner is the MOST SPECIFIC per org → team → repo → environment → user → run.
 *   2. Cross-team denial — a team-A-scoped secret never resolves into a team-B target.
 *   3. Migration backfill — pre-migration org + repo rows acquire the correct
 *      scope_type/scope_id/exclusions and remain decryptable.
 */

// Unique suffix so rows don't collide with other test files (shared D1).
const SFX = "scope-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const USER = `user-${SFX}`;
const OTHER_USER = `other-user-${SFX}`;
const TEAM_A = `team-a-${SFX}`;
const TEAM_B = `team-b-${SFX}`;
const ENV_ID = `env-${SFX}`;
const RUN_ID = `run-${SFX}`;
const REPO_OWNER = "acme";
const REPO_NAME = "app";
const REPO_SLUG = `${REPO_OWNER}/${REPO_NAME}`;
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
    .bind(USER, "Scope Tester", `${USER}@example.com`, now, now)
    .run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
  )
    .bind(OTHER_USER, "Other Tester", `${OTHER_USER}@example.com`, now, now)
    .run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(ORG, `Org ${ORG}`, ORG, now)
    .run();
  for (const teamId of [TEAM_A, TEAM_B]) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO team (id, name, organization_id, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(teamId, `Team ${teamId}`, ORG, now)
      .run();
  }
}

/** Directly insert a scoped secret row (bypasses repo.set so backfill tests
 * can plant the OLD column shape, and scope tests can plant arbitrary scopes). */
async function plantScopedRow(args: {
  key: string;
  value: string;
  scopeType: string;
  scopeId: string | null;
  exclusions?: string | null;
}) {
  const payload = await encrypt(KEY, ORG, args.value);
  await db.insert(tenantSecret).values({
    id: crypto.randomUUID(),
    organizationId: ORG,
    key: args.key,
    encryptedValue: payload.encryptedValue,
    keyVersion: payload.keyVersion,
    keyId: payload.keyId,
    iv: payload.iv,
    tag: payload.tag,
    createdByUserId: USER,
    // New scope tuple columns (added by migration 0013).
    scopeType: args.scopeType,
    scopeId: args.scopeId,
    exclusions: args.exclusions ?? null,
  } as typeof tenantSecret.$inferInsert);
}

async function clearSecrets() {
  await env.DB.prepare("DELETE FROM tenant_secret WHERE organization_id = ?")
    .bind(ORG)
    .run();
}

describe("Secret scope model — precedence", () => {
  beforeAll(async () => {
    await seedParents();
  });

  beforeEach(async () => {
    await clearSecrets();
  });

  it("most-specific scope wins: org → team → repo → environment → user → run", async () => {
    // Same key set at every layer, distinct values, so the winner reveals which
    // layer the resolver treats as most specific.
    await plantScopedRow({ key: "API_TOKEN", value: "org-val", scopeType: "org", scopeId: null });
    await plantScopedRow({ key: "API_TOKEN", value: "team-val", scopeType: "team", scopeId: TEAM_A });
    await plantScopedRow({ key: "API_TOKEN", value: "repo-val", scopeType: "repo", scopeId: REPO_SLUG });
    await plantScopedRow({ key: "API_TOKEN", value: "env-val", scopeType: "environment", scopeId: ENV_ID });
    await plantScopedRow({ key: "API_TOKEN", value: "user-val", scopeType: "user", scopeId: USER });
    await plantScopedRow({ key: "API_TOKEN", value: "run-val", scopeType: "run", scopeId: RUN_ID });

    // Full target: run is the most specific → run wins.
    const full = await repo.getEffectiveSecrets(ctx, KEY, {
      teamId: TEAM_A,
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
      environmentId: ENV_ID,
      userId: USER,
      runId: RUN_ID,
    });
    expect(full.API_TOKEN).toBe("run-val");

    // Drop run → user wins.
    const noRun = await repo.getEffectiveSecrets(ctx, KEY, {
      teamId: TEAM_A,
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
      environmentId: ENV_ID,
      userId: USER,
    });
    expect(noRun.API_TOKEN).toBe("user-val");

    // Drop user → environment wins.
    const noUser = await repo.getEffectiveSecrets(ctx, KEY, {
      teamId: TEAM_A,
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
      environmentId: ENV_ID,
    });
    expect(noUser.API_TOKEN).toBe("env-val");

    // Drop environment → repo wins.
    const noEnv = await repo.getEffectiveSecrets(ctx, KEY, {
      teamId: TEAM_A,
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
    });
    expect(noEnv.API_TOKEN).toBe("repo-val");

    // Drop repo → team wins.
    const noRepo = await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_A });
    expect(noRepo.API_TOKEN).toBe("team-val");

    // Empty target → org baseline.
    const orgOnly = await repo.getEffectiveSecrets(ctx, KEY, {});
    expect(orgOnly.API_TOKEN).toBe("org-val");
  });

  it("non-colliding keys from each layer all merge into the effective set", async () => {
    await plantScopedRow({ key: "ORG_KEY", value: "o", scopeType: "org", scopeId: null });
    await plantScopedRow({ key: "TEAM_KEY", value: "t", scopeType: "team", scopeId: TEAM_A });
    await plantScopedRow({ key: "REPO_KEY", value: "r", scopeType: "repo", scopeId: REPO_SLUG });
    await plantScopedRow({ key: "ENV_KEY", value: "e", scopeType: "environment", scopeId: ENV_ID });
    await plantScopedRow({ key: "USER_KEY", value: "u", scopeType: "user", scopeId: USER });
    await plantScopedRow({ key: "RUN_KEY", value: "rn", scopeType: "run", scopeId: RUN_ID });

    const eff = await repo.getEffectiveSecrets(ctx, KEY, {
      teamId: TEAM_A,
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
      environmentId: ENV_ID,
      userId: USER,
      runId: RUN_ID,
    });
    expect(eff).toMatchObject({
      ORG_KEY: "o",
      TEAM_KEY: "t",
      REPO_KEY: "r",
      ENV_KEY: "e",
      USER_KEY: "u",
      RUN_KEY: "rn",
    });
  });

  it("per-row exclusions withhold an org secret from a named scope before merge", async () => {
    // Org secret excluded for this repo slug → must NOT appear when targeting it.
    await plantScopedRow({
      key: "SHARED_TOKEN",
      value: "org-shared",
      scopeType: "org",
      scopeId: null,
      exclusions: JSON.stringify([REPO_SLUG]),
    });

    const excludedTarget = await repo.getEffectiveSecrets(ctx, KEY, {
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
    });
    expect(excludedTarget.SHARED_TOKEN).toBeUndefined();

    // A different repo is not excluded → org secret still resolves.
    const otherTarget = await repo.getEffectiveSecrets(ctx, KEY, {
      repoOwner: "other",
      repoName: "repo",
    });
    expect(otherTarget.SHARED_TOKEN).toBe("org-shared");
  });
});

describe("Secret scope model — cross-team denial", () => {
  beforeAll(async () => {
    await seedParents();
  });

  beforeEach(async () => {
    await clearSecrets();
  });

  it("a team-A secret never resolves into a team-B target", async () => {
    await plantScopedRow({ key: "TEAM_SECRET", value: "A-only", scopeType: "team", scopeId: TEAM_A });

    // Targeting team B must not surface team A's secret.
    const bEff = await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_B });
    expect(bEff.TEAM_SECRET).toBeUndefined();

    // Targeting team A surfaces it (positive control).
    const aEff = await repo.getEffectiveSecrets(ctx, KEY, { teamId: TEAM_A });
    expect(aEff.TEAM_SECRET).toBe("A-only");

    // No team in the target → team-scoped secret excluded entirely.
    const noTeam = await repo.getEffectiveSecrets(ctx, KEY, {});
    expect(noTeam.TEAM_SECRET).toBeUndefined();
  });

  it("a user-scoped secret never resolves into a different user's target", async () => {
    await plantScopedRow({ key: "PERSONAL", value: "mine", scopeType: "user", scopeId: USER });

    const otherEff = await repo.getEffectiveSecrets(ctx, KEY, { userId: OTHER_USER });
    expect(otherEff.PERSONAL).toBeUndefined();

    const mineEff = await repo.getEffectiveSecrets(ctx, KEY, { userId: USER });
    expect(mineEff.PERSONAL).toBe("mine");
  });
});

describe("Secret scope model — migration backfill", () => {
  beforeAll(async () => {
    await seedParents();
  });

  beforeEach(async () => {
    await clearSecrets();
  });

  /**
   * Simulate pre-migration rows by inserting with ONLY the legacy columns
   * populated (repo_owner/repo_name/excluded_repos) and the new scope columns
   * left NULL, then run the same backfill UPDATEs the 0013 migration performs.
   * This asserts the backfill mapping is correct AND that rows stay decryptable.
   */
  async function plantLegacyRow(args: {
    key: string;
    value: string;
    repoOwner: string | null;
    repoName: string | null;
    excludedRepos: string | null;
  }) {
    const payload = await encrypt(KEY, ORG, args.value);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO tenant_secret
       (id, organization_id, key, encrypted_value, key_version, key_id, iv, tag,
        repo_owner, repo_name, excluded_repos, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        ORG,
        args.key,
        payload.encryptedValue,
        payload.keyVersion,
        payload.keyId,
        payload.iv,
        payload.tag,
        args.repoOwner,
        args.repoName,
        args.excludedRepos,
        USER,
        now,
        now,
      )
      .run();
    return id;
  }

  /** The backfill the 0013 migration appends after the additive ALTERs. */
  async function runBackfill() {
    // Org-level rows: repo_owner IS NULL → scope_type='org', scope_id NULL,
    // exclusions = excluded_repos.
    await env.DB.prepare(
      `UPDATE tenant_secret
       SET scope_type = 'org', scope_id = NULL, exclusions = excluded_repos
       WHERE organization_id = ? AND repo_owner IS NULL AND scope_type IS NULL`,
    )
      .bind(ORG)
      .run();
    // Repo-level rows: repo_owner NOT NULL → scope_type='repo',
    // scope_id = owner/name, exclusions NULL.
    await env.DB.prepare(
      `UPDATE tenant_secret
       SET scope_type = 'repo', scope_id = repo_owner || '/' || repo_name, exclusions = NULL
       WHERE organization_id = ? AND repo_owner IS NOT NULL AND scope_type IS NULL`,
    )
      .bind(ORG)
      .run();
  }

  it("backfills org + repo rows into the scope tuple and keeps them decryptable", async () => {
    const orgId = await plantLegacyRow({
      key: "ORG_LEVEL",
      value: "org-secret",
      repoOwner: null,
      repoName: null,
      excludedRepos: JSON.stringify([REPO_SLUG]),
    });
    const repoId = await plantLegacyRow({
      key: "REPO_LEVEL",
      value: "repo-secret",
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
      excludedRepos: null,
    });

    await runBackfill();

    // Assert backfilled scope tuple for the org row.
    const orgRow = await env.DB.prepare(
      "SELECT scope_type, scope_id, exclusions FROM tenant_secret WHERE id = ?",
    )
      .bind(orgId)
      .first<{ scope_type: string; scope_id: string | null; exclusions: string | null }>();
    expect(orgRow?.scope_type).toBe("org");
    expect(orgRow?.scope_id).toBeNull();
    expect(orgRow?.exclusions).toBe(JSON.stringify([REPO_SLUG]));

    // Assert backfilled scope tuple for the repo row.
    const repoRow = await env.DB.prepare(
      "SELECT scope_type, scope_id, exclusions FROM tenant_secret WHERE id = ?",
    )
      .bind(repoId)
      .first<{ scope_type: string; scope_id: string | null; exclusions: string | null }>();
    expect(repoRow?.scope_type).toBe("repo");
    expect(repoRow?.scope_id).toBe(REPO_SLUG);
    expect(repoRow?.exclusions).toBeNull();

    // Decryptability survives backfill: resolve against the repo. ORG_LEVEL is
    // excluded for this repo (carried over from excluded_repos → exclusions),
    // while REPO_LEVEL resolves.
    const eff = await repo.getEffectiveSecrets(ctx, KEY, {
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
    });
    expect(eff.REPO_LEVEL).toBe("repo-secret");
    expect(eff.ORG_LEVEL).toBeUndefined();

    // A repo NOT excluded sees the org secret decrypted intact.
    const otherEff = await repo.getEffectiveSecrets(ctx, KEY, {
      repoOwner: "other",
      repoName: "repo",
    });
    expect(otherEff.ORG_LEVEL).toBe("org-secret");
  });

  it("legacy getEffectiveForRepo shim still resolves post-backfill rows", async () => {
    await plantLegacyRow({
      key: "DEPLOY_TOKEN",
      value: "shim-value",
      repoOwner: REPO_OWNER,
      repoName: REPO_NAME,
      excludedRepos: null,
    });
    await runBackfill();

    const eff = await repo.getEffectiveForRepo(ctx, KEY, REPO_OWNER, REPO_NAME);
    expect(eff.DEPLOY_TOKEN).toBe("shim-value");
  });
});
