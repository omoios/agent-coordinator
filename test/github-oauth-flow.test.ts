import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import {
  resetSchema,
  signupPrincipal,
  authFetch,
  keyFetch,
  mintApiKey,
  entitleRepo,
  withTestDb,
  type Principal,
} from "./helpers/auth";
import { account } from "../src/db/pg/auth-schema";

/**
 * GitHub OAuth sign-in + account-linking: post-sign-in DATA-FLOW coverage.
 *
 * The literal OAuth round-trip (redirect to github.com, callback, token mint) needs
 * a real GitHub OAuth App and a human browser — that step is captured in
 * docs/runbooks/github-oauth-verification.md, not here. What IS automatable is the
 * code path that runs AFTER the handshake: Better Auth stores a row in the `account`
 * table (providerId="github", encrypted access token, scope, expiry), and the
 * frontend (/account, /repos) reads it back through the /api/me/github* surface.
 *
 * These tests seed that account row directly against the same Postgres the worker
 * reads (the HYPERDRIVE binding) and prove:
 *   - GET /api/me/github reports linked:true with the seeded scope/account/expiry,
 *   - the per-user OAuth link and the org-scoped App installation are independent
 *     dimensions and compose correctly,
 *   - the result is org-scoped (a stranger never sees another org's installation),
 *   - the token-bearing endpoints (/token, /repos) refuse a least-privilege api-key
 *     principal — the human-only privilege boundary the /account page depends on.
 *
 * Token DECRYPTION (GET /api/me/github/token returning the live token) is the one
 * piece that can't be seeded — Better Auth encrypts with BETTER_AUTH_SECRET on the
 * real callback, so a hand-seeded ciphertext won't round-trip. That is the
 * documented manual step.
 */

/**
 * Seed the row Better Auth writes on a successful GitHub OAuth callback. We do NOT
 * seed a decryptable access token (that needs the live handshake) — GET
 * /api/me/github reads only accountId/scope/expiry from this row, never the token.
 */
async function seedGithubAccount(
  userId: string,
  opts: { accountId?: string; scope?: string; expiresAt?: Date | null } = {},
): Promise<{ accountId: string; scope: string; expiresAt: Date | null }> {
  const accountId = opts.accountId ?? `gh-${crypto.randomUUID().slice(0, 8)}`;
  const scope = opts.scope ?? "repo,read:user,user:email";
  const expiresAt = opts.expiresAt === undefined ? null : opts.expiresAt;
  const now = new Date();
  await withTestDb((db) =>
    db.insert(account).values({
      id: crypto.randomUUID(),
      accountId,
      providerId: "github",
      userId,
      // Placeholder ciphertext stand-in: the token-reading endpoint is never asked
      // to decrypt this in these tests (it's gated to a browser principal, which
      // we assert is refused for api-keys; the decrypt path is the manual step).
      accessToken: "seeded-ciphertext-not-decryptable",
      scope,
      accessTokenExpiresAt: expiresAt,
      createdAt: now,
      updatedAt: now,
    }),
  );
  return { accountId, scope, expiresAt };
}

interface GithubStatusBody {
  linked: boolean;
  accountId?: string;
  scope?: string | null;
  expiresAt?: string | null;
  installation: {
    installationId: number;
    accountLogin: string;
    repositorySelection: string;
    repoCount: number;
  } | null;
}

beforeAll(async () => {
  await resetSchema();
});

describe("GitHub OAuth sign-in: post-callback account-link data flow", () => {
  it("GET /api/me/github reports linked:true with the seeded scope/account/expiry", async () => {
    const p = await signupPrincipal("ghoauth");
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const seeded = await seedGithubAccount(p.userId, {
      accountId: "octocat-42",
      scope: "repo,read:user,user:email",
      expiresAt,
    });

    const res = await authFetch("GET", "/api/me/github", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GithubStatusBody;

    expect(body.linked).toBe(true);
    expect(body.accountId).toBe(seeded.accountId);
    expect(body.scope).toBe(seeded.scope);
    // expiresAt is serialized as an ISO string off the stored timestamp.
    expect(body.expiresAt).toBe(expiresAt.toISOString());
    // No org installation seeded for this principal yet.
    expect(body.installation).toBeNull();
  });

  it("reports linked:false (and no installation) before any OAuth callback", async () => {
    const p = await signupPrincipal("ghnolink");
    const res = await authFetch("GET", "/api/me/github", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GithubStatusBody;
    expect(body.linked).toBe(false);
    expect(body.installation).toBeNull();
    // The status never leaks a token field, linked or not.
    expect(body).not.toHaveProperty("accessToken");
  });

  it("composes the per-user OAuth link with an org-scoped App installation", async () => {
    const p = await signupPrincipal("ghboth");
    await seedGithubAccount(p.userId, { scope: "repo" });
    await entitleRepo(p.orgId, p.userId, {
      owner: "acme-both",
      name: "service",
      selection: "selected",
    });

    const res = await authFetch("GET", "/api/me/github", p.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GithubStatusBody;

    // Both dimensions are visible and independent: the user is linked AND the org
    // has an installation. This is exactly what the /account page renders.
    expect(body.linked).toBe(true);
    expect(body.scope).toBe("repo");
    expect(body.installation).not.toBeNull();
    expect(body.installation?.accountLogin).toBe("acme-both");
    expect(body.installation?.repositorySelection).toBe("selected");
    expect(body.installation?.repoCount).toBe(1);
  });
});

describe("GitHub account link: tenant isolation", () => {
  it("GET /api/me/github is org-scoped — a stranger never sees another org's installation", async () => {
    const owner = await signupPrincipal("ghiso-own");
    await seedGithubAccount(owner.userId, { scope: "repo" });
    await entitleRepo(owner.orgId, owner.userId, {
      owner: "private-acme",
      name: "secret",
      selection: "selected",
    });

    // A different user / org sees neither the link nor the installation.
    const stranger = await signupPrincipal("ghiso-str");
    const res = await authFetch("GET", "/api/me/github", stranger.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GithubStatusBody;
    expect(body.linked).toBe(false);
    expect(body.installation).toBeNull();
  });

  it("GET /api/me/github/installations only returns the caller org's installation", async () => {
    const owner = await signupPrincipal("ghinst-own");
    await entitleRepo(owner.orgId, owner.userId, {
      owner: "tenant-a",
      name: "alpha",
      selection: "selected",
    });

    const stranger = await signupPrincipal("ghinst-str");
    await entitleRepo(stranger.orgId, stranger.userId, {
      owner: "tenant-b",
      name: "beta",
      selection: "selected",
    });

    const res = await authFetch("GET", "/api/me/github/installations", stranger.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      installations: Array<{ accountLogin: string }>;
    };
    // Stranger sees only their own org's installation, never tenant-a's.
    expect(body.installations.map((i) => i.accountLogin)).toEqual(["tenant-b"]);
  });
});

describe("GitHub token + repos endpoints: human-only privilege boundary", () => {
  let principal: Principal;

  beforeAll(async () => {
    principal = await signupPrincipal("ghguard");
    await seedGithubAccount(principal.userId, { scope: "repo" });
  });

  it("401s every /api/me/github* read with no principal", async () => {
    for (const path of [
      "/api/me/github",
      "/api/me/github/token",
      "/api/me/github/repos",
      "/api/me/github/installations",
    ]) {
      const res = await SELF.fetch(`http://localhost${path}`);
      expect(res.status, `${path} should 401 unauthenticated`).toBe(401);
    }
  });

  it("refuses a least-privilege api-key principal on GET /api/me/github/token (403)", async () => {
    const key = await mintApiKey(principal.cookie, ["sessions:read"]);
    const res = await keyFetch("GET", "/api/me/github/token", key);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/browser session/i);
  });

  it("refuses an api-key principal on GET /api/me/github/repos (403)", async () => {
    const key = await mintApiKey(principal.cookie, ["sessions:read"]);
    const res = await keyFetch("GET", "/api/me/github/repos", key);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/browser session/i);
  });

  it("refuses an api-key principal on POST /api/me/github/repos (403)", async () => {
    const key = await mintApiKey(principal.cookie, ["sessions:write"]);
    const res = await keyFetch("POST", "/api/me/github/repos", key, { name: "new-repo" });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/browser session/i);
  });
});
