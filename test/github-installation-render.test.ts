import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { resetSchema, signupPrincipal, authFetch, entitleRepo } from "./helpers/auth";

/**
 * Seed → render path for GitHub App installation data (Goal 6).
 *
 * Proves the org-scoped installation + repositories the control plane stores
 * (github_installation + installation_repository) flow through the API surface
 * that /account and /repos consume — WITHOUT a per-user OAuth token and WITHOUT
 * any live GitHub call. The real OAuth handshake remains a separate human step.
 */

beforeAll(async () => {
  await resetSchema();
});

describe("GET /api/me/github/installations (org-scoped seed → render)", () => {
  it("returns the org's seeded installation + repos for the account/repos pages", async () => {
    const p = await signupPrincipal("ghinst");
    // Seed a 'selected' installation covering one repo, bound to the caller's org.
    const installationId = await entitleRepo(p.orgId, p.userId, {
      owner: "acme-seed",
      name: "widgets",
      selection: "selected",
    });

    const res = await authFetch("GET", "/api/me/github/installations", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      installations: Array<{
        installationId: number;
        accountLogin: string;
        repositorySelection: string;
        repos: Array<{ owner: string; name: string; fullName: string }>;
      }>;
    };
    expect(body.installations).toHaveLength(1);
    const inst = body.installations[0];
    expect(inst.installationId).toBe(installationId);
    expect(inst.accountLogin).toBe("acme-seed");
    expect(inst.repositorySelection).toBe("selected");
    expect(inst.repos.map((r) => r.fullName)).toEqual(["acme-seed/widgets"]);
  });

  it("returns an 'all'-selection installation even with no materialized repos (live list is best-effort)", async () => {
    const p = await signupPrincipal("ghall");
    // 'all' selection seeds the installation but NO installation_repository rows —
    // the Setup flow never enumerates them. The route then fills repos in live via
    // the App token; with the test placeholder key that mint fails, so it must fail
    // closed to an empty list WITHOUT breaking the request.
    const installationId = await entitleRepo(p.orgId, p.userId, {
      owner: "acme-all",
      name: "unused",
      selection: "all",
    });

    const res = await authFetch("GET", "/api/me/github/installations", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      installations: Array<{
        installationId: number;
        repositorySelection: string;
        repos: unknown[];
      }>;
    };
    expect(body.installations).toHaveLength(1);
    expect(body.installations[0].installationId).toBe(installationId);
    expect(body.installations[0].repositorySelection).toBe("all");
    expect(Array.isArray(body.installations[0].repos)).toBe(true);
  });

  it("surfaces the installation summary on /api/me/github so /account renders it", async () => {
    const p = await signupPrincipal("ghstat");
    await entitleRepo(p.orgId, p.userId, { owner: "acme-stat", name: "alpha", selection: "selected" });

    const res = await authFetch("GET", "/api/me/github", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      linked: boolean;
      installation: { accountLogin: string; repositorySelection: string; repoCount: number } | null;
    };
    // No OAuth account linked, but the org's installation is visible.
    expect(body.linked).toBe(false);
    expect(body.installation).not.toBeNull();
    expect(body.installation?.accountLogin).toBe("acme-stat");
    expect(body.installation?.repoCount).toBe(1);
  });

  it("returns an empty installation list (not 404) when the org has none", async () => {
    const p = await signupPrincipal("ghnone");
    const res = await authFetch("GET", "/api/me/github/installations", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { installations: unknown[] };
    expect(body.installations).toEqual([]);
  });

  it("is org-scoped: a fresh org never sees another org's installation", async () => {
    const owner = await signupPrincipal("ghown");
    await entitleRepo(owner.orgId, owner.userId, { owner: "private-acme", name: "secret", selection: "selected" });

    const stranger = await signupPrincipal("ghstr");
    const res = await authFetch("GET", "/api/me/github/installations", stranger.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      installations: Array<{ accountLogin: string }>;
    };
    expect(body.installations.some((i) => i.accountLogin === "private-acme")).toBe(false);
  });

  it("401s without a principal", async () => {
    const res = await SELF.fetch("http://localhost/api/me/github/installations");
    expect(res.status).toBe(401);
  });
});

describe("POST /api/inject-test-session seedGithub (single-call real-mode setup)", () => {
  it("seeds an installation + repos and they render via /api/me/github/installations", async () => {
    const inject = await SELF.fetch("http://localhost/api/inject-test-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seedGithub: {
          accountLogin: "injected-org",
          repositorySelection: "selected",
          repos: ["injected-org/repo-one", "injected-org/repo-two"],
        },
      }),
    });
    expect(inject.status).toBe(200);
    const injected = (await inject.json()) as {
      success: boolean;
      token: string;
      organizationId: string;
      installation?: { installationId: number; repos: string[] };
    };
    expect(injected.success).toBe(true);
    expect(injected.installation?.repos).toEqual(["injected-org/repo-one", "injected-org/repo-two"]);

    // Read it back through the same route the /repos page calls, using the
    // injected session token (Bearer) as the principal.
    const res = await SELF.fetch("http://localhost/api/me/github/installations", {
      headers: { Authorization: `Bearer ${injected.token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      installations: Array<{ accountLogin: string; repos: Array<{ fullName: string }> }>;
    };
    expect(body.installations).toHaveLength(1);
    expect(body.installations[0].accountLogin).toBe("injected-org");
    expect(body.installations[0].repos.map((r) => r.fullName).sort()).toEqual([
      "injected-org/repo-one",
      "injected-org/repo-two",
    ]);
  });
});
