import { describe, it, expect, beforeAll } from "vitest";
import { TestKit, type TestUser, waitForAudit } from "../helpers/test-client";
import { AuditActions } from "../../src/lib/audit";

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
  // GET /api/github/setup guards on GITHUB_APP_ID && GITHUB_APP_PRIVATE_KEY and
  // then calls getInstallation() against the real GitHub API. The vitest pool
  // binds GITHUB_APP_ID but NOT GITHUB_APP_PRIVATE_KEY (→ 500 "not configured"),
  // and even with a key the live API call can't succeed for a test installation
  // id — so neither audit row is reachable without mocking getInstallation.
  it.skip("writes INSTALLATION_LINKED on first link — needs GITHUB_APP creds or a mocked getInstallation", () => {});
  it.skip("writes INSTALLATION_RELINK_BLOCKED on cross-org relink — needs GITHUB_APP creds or a mocked getInstallation", () => {});
});
