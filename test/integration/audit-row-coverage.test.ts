import { describe, it, expect, beforeAll, vi } from "vitest";
import { TestKit, type TestUser, waitForAudit } from "../helpers/test-client";
import { AuditActions } from "../../src/lib/audit";
import { entitleRepo } from "../helpers/auth";

// Mock the GitHub-App client so GET /api/github/setup reaches its audit writes
// without the live GitHub API (the route otherwise calls getInstallation against
// api.github.com). repositorySelection:"all" skips listInstallationRepositories.
vi.mock("../../src/lib/github-app-client", () => ({
  getInstallation: vi.fn(async (_creds: unknown, installationId: number) => ({
    installationId,
    accountLogin: "acme-mock",
    accountType: "Organization",
    repositorySelection: "all",
    suspended: false,
  })),
  listInstallationRepositories: vi.fn(async () => []),
}));

/**
 * Audit-row coverage — pins the DoD gaps where a mutation/denial MUST leave a
 * durable audit_log row that earlier waves left unverified.
 *
 *   GAP #10 — ENVIRONMENT_UPDATED + ENVIRONMENT_DELETED rows fire on the
 *             PUT/DELETE environment routes (targetId = the environment id).
 *   GAP #9  — KEY_RESTRICTION_DENIED fires when an api-key's repo allowlist
 *             denies the session's target repo. Per src/index.ts the audit
 *             targetId is the REPO SLUG ("owner/name"), targetType "repo" —
 *             NOT the key id.
 *   GAP #11 — INSTALLATION_LINKED / INSTALLATION_RELINK_BLOCKED on
 *             GET /api/github/setup: unreachable in the test isolate (no usable
 *             GitHub App private key + the route calls the real GitHub API), so
 *             those two are skipped and reported as needs-source-hook.
 *
 * All audit writes here are best-effort (logAsync / try-caught log), so we poll
 * via waitForAudit (~600ms) rather than read once.
 */
const SFX = "auditrow-" + crypto.randomUUID().slice(0, 8);

interface EnvRow {
  id: string;
  name: string;
  repoOwner: string;
  repoName: string;
}

describe("Environment mutation audit rows (DoD gap #10)", () => {
  let owner: TestUser;
  let envId: string;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup(`envaudit-${SFX}`);
    const create = await owner.call<EnvRow>("POST", "/api/environments", {
      repoOwner: "acme",
      repoName: "audit",
      name: `e1-${SFX}`,
    });
    expect(create.status).toBe(201);
    envId = create.body!.id;
    expect(envId).toBeTruthy();
  });

  it("writes ENVIRONMENT_UPDATED (targetId = env id) on PUT", async () => {
    const res = await owner.call<EnvRow>("PUT", `/api/environments/${envId}`, {
      repoOwner: "acme",
      repoName: "audit",
      name: `e1-renamed-${SFX}`,
    });
    expect(res.status).toBe(200);
    expect(res.body!.name).toBe(`e1-renamed-${SFX}`);
    expect(await waitForAudit(AuditActions.ENVIRONMENT_UPDATED, envId)).toBe(true);
  });

  it("writes ENVIRONMENT_DELETED (targetId = env id) on DELETE", async () => {
    const res = await owner.call("DELETE", `/api/environments/${envId}`);
    expect(res.status).toBe(204);
    expect(await waitForAudit(AuditActions.ENVIRONMENT_DELETED, envId)).toBe(true);
  });
});

describe("Key-restriction-denied audit row (DoD gap #9)", () => {
  let owner: TestUser;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup(`keyrstr-${SFX}`);
  });

  it("denies a repo outside the key allowlist (403) and audits the repo slug", async () => {
    // Mint a key whose repo allowlist permits only acme/allowed.
    const mint = await owner.call<{ key: string }>("POST", "/api/me/api-key", {
      scopes: ["sessions:write", "sessions:read"],
      restrictions: { repos: ["acme/allowed"] },
    });
    expect(mint.status).toBe(200);
    const key = mint.body!.key;
    expect(key).toBeTruthy();

    // Use that key to create a session against a NON-allowlisted repo.
    const res = await owner.withKey(key).call<{ error: string }>("POST", "/api/sessions", {
      title: `blocked-${SFX}`,
      repo_owner: "acme",
      repo_name: "blocked",
    });
    expect(res.status).toBe(403);
    // 403 must be the restriction denial, not a CSRF/origin/scope/role 403.
    expect(res.body?.error ?? "").toMatch(/does not have access/);

    // Per src/index.ts the KEY_RESTRICTION_DENIED targetId is the repo slug.
    expect(await waitForAudit(AuditActions.KEY_RESTRICTION_DENIED, "acme/blocked")).toBe(true);
  });
});

describe("GitHub-setup installation audit rows (DoD gap #11)", () => {
  // getInstallation is mocked (top of file) and GITHUB_APP_PRIVATE_KEY is bound
  // as a guard-only placeholder, so GET /api/github/setup now reaches both audit
  // writes. installation ids are widely randomised to avoid colliding with the
  // github_installation_installation_id_unique constraint on the persistent DB.
  let owner: TestUser;
  const rndInstallationId = () => Math.floor(1_000_000 + Math.random() * 2_000_000_000);

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup(`ghsetup-${SFX}`);
  });

  it("writes INSTALLATION_LINKED on first link", async () => {
    const installationId = rndInstallationId();
    // Cookie principal (human); the route redirects on success — assert the row.
    await owner.call("GET", `/api/github/setup?installation_id=${installationId}`);
    expect(
      await waitForAudit(AuditActions.INSTALLATION_LINKED, String(installationId)),
    ).toBe(true);
  });

  it("writes INSTALLATION_RELINK_BLOCKED on cross-org relink", async () => {
    // Seed the installation bound to a DIFFERENT org (github_installation has no
    // FK to org/user, so random ids suffice).
    const installationId = rndInstallationId();
    await entitleRepo(crypto.randomUUID(), crypto.randomUUID(), {
      owner: "other-acme",
      name: "repo",
      selection: "all",
      installationId,
    });

    const res = await owner.call<{ error: string }>(
      "GET",
      `/api/github/setup?installation_id=${installationId}`,
    );
    expect(res.status).toBe(409);
    expect(
      await waitForAudit(AuditActions.INSTALLATION_RELINK_BLOCKED, String(installationId)),
    ).toBe(true);
  });
});
