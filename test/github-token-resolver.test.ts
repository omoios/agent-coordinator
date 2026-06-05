import { fetchMock } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import {
  resolveInstallationToken,
  generateAppJwt,
  clearTokenCache,
  getCacheStats,
  prewarmTokenCache,
  type GitHubAppCredentials,
} from "../src/lib/github-token-resolver";

/**
 * Coverage for the GitHub App installation-token resolver — the security-
 * sensitive path that mints the clone/push tokens for every run (never user
 * OAuth). Outbound api.github.com calls are intercepted with the workers-pool
 * fetchMock; a real RSA key is generated so generateAppJwt signs for real.
 *
 * Mirror of the module's private SAFETY_MARGIN_MS (5 min) — the cache stores
 * `githubExpiry - SAFETY_MARGIN_MS`, so a hit returns the margin-reduced expiry.
 */
const SAFETY_MARGIN_MS = 5 * 60 * 1000;
const GH = "https://api.github.com";

let creds: GitHubAppCredentials;

async function makeTestPrivateKeyPem(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = btoa(String.fromCharCode(...new Uint8Array(pkcs8)));
  const wrapped = b64.match(/.{1,64}/g)!.join("\n");
  return `-----BEGIN PRIVATE KEY-----\n${wrapped}\n-----END PRIVATE KEY-----`;
}

function tokenBody(expiresAtMs: number, token = "tok-1"): string {
  return JSON.stringify({
    token,
    expires_at: new Date(expiresAtMs).toISOString(),
    permissions: { contents: "write" },
    repository_selection: "selected",
  });
}

beforeAll(async () => {
  creds = { appId: "123456", privateKey: await makeTestPrivateKeyPem() };
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

afterAll(() => {
  fetchMock.deactivate();
});

beforeEach(() => {
  clearTokenCache();
});

afterEach(() => {
  // Every interceptor a test registers must be consumed — this asserts the
  // expected fetches actually happened (and no extra ones leak).
  fetchMock.assertNoPendingInterceptors();
});

describe("generateAppJwt", () => {
  it("produces a 3-segment RS256 JWT", async () => {
    const jwt = await generateAppJwt(creds);
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);
    let h = parts[0].replace(/-/g, "+").replace(/_/g, "/");
    while (h.length % 4) h += "=";
    const header = JSON.parse(atob(h));
    expect(header.alg).toBe("RS256");
    expect(header.typ).toBe("JWT");
  });
});

describe("resolveInstallationToken — cache + fetch lifecycle", () => {
  it("on a cache MISS, POSTs for a token and caches it with the safety margin; the next call is a HIT with no fetch", async () => {
    const githubExpiry = Date.now() + 60 * 60 * 1000; // +60m
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/42/access_tokens", method: "POST" })
      .reply(200, tokenBody(githubExpiry));

    const first = await resolveInstallationToken(creds, {
      owner: "acme",
      repo: "widgets",
      installationId: 42,
    });
    expect(first.token).toBe("tok-1");
    expect(first.cached).toBe(false);
    expect(first.expiresAt).toBe(githubExpiry);

    // Second call: served from cache (no interceptor registered → a fetch would
    // hit disableNetConnect and throw). The returned expiry is margin-reduced.
    const second = await resolveInstallationToken(creds, {
      owner: "acme",
      repo: "widgets",
      installationId: 42,
    });
    expect(second.cached).toBe(true);
    expect(second.expiresAt).toBe(githubExpiry - SAFETY_MARGIN_MS);
  });

  it("refetches when the cached entry has expired (margin pushes a near-expiry token into the past)", async () => {
    const nearExpiry = Date.now() + 4 * 60 * 1000; // +4m → cached expiry = now-1m (expired)
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/7/access_tokens", method: "POST" })
      .reply(200, tokenBody(nearExpiry));
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/7/access_tokens", method: "POST" })
      .reply(200, tokenBody(nearExpiry, "tok-2"));

    const first = await resolveInstallationToken(creds, { owner: "a", repo: "b", installationId: 7 });
    const second = await resolveInstallationToken(creds, { owner: "a", repo: "b", installationId: 7 });
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(false); // expired → second call also misses → 2nd fetch
    expect(second.token).toBe("tok-2");
  });

  it("resolves by repository (lookup GET then token POST) when no installationId is given", async () => {
    const githubExpiry = Date.now() + 60 * 60 * 1000;
    fetchMock
      .get(GH)
      .intercept({ path: "/repos/acme/widgets/installation", method: "GET" })
      .reply(200, JSON.stringify({ id: 99 }));
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/99/access_tokens", method: "POST" })
      .reply(200, tokenBody(githubExpiry));

    const res = await resolveInstallationToken(creds, { owner: "acme", repo: "widgets" });
    expect(res.token).toBe("tok-1");
    expect(res.cached).toBe(false);
  });
});

describe("resolveInstallationToken — error paths", () => {
  it("throws with the status when the installation lookup is non-200", async () => {
    fetchMock
      .get(GH)
      .intercept({ path: "/repos/acme/widgets/installation", method: "GET" })
      .reply(404, "not found");

    await expect(
      resolveInstallationToken(creds, { owner: "acme", repo: "widgets" }),
    ).rejects.toThrow(/Failed to lookup installation: 404/);
  });

  it("throws with the status when token creation is non-200", async () => {
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/42/access_tokens", method: "POST" })
      .reply(401, "bad credentials");

    await expect(
      resolveInstallationToken(creds, { owner: "acme", repo: "widgets", installationId: 42 }),
    ).rejects.toThrow(/Failed to create installation token: 401/);
  });
});

describe("cache management", () => {
  it("getCacheStats reports entries and clearTokenCache(owner, repo) evicts the by-repo entry", async () => {
    const githubExpiry = Date.now() + 60 * 60 * 1000;
    fetchMock
      .get(GH)
      .intercept({ path: "/repos/acme/widgets/installation", method: "GET" })
      .reply(200, JSON.stringify({ id: 7 }));
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/7/access_tokens", method: "POST" })
      .reply(200, tokenBody(githubExpiry));

    await resolveInstallationToken(creds, { owner: "acme", repo: "widgets" });
    const stats = getCacheStats();
    expect(stats.size).toBe(1);
    expect(stats.entries[0]).toMatchObject({ owner: "acme", repo: "widgets", isValid: true });

    clearTokenCache("acme", "widgets");
    expect(getCacheStats().size).toBe(0);
  });

  it("prewarmTokenCache resolves and populates the cache", async () => {
    const githubExpiry = Date.now() + 60 * 60 * 1000;
    fetchMock
      .get(GH)
      .intercept({ path: "/app/installations/55/access_tokens", method: "POST" })
      .reply(200, tokenBody(githubExpiry));

    await prewarmTokenCache(creds, { owner: "a", repo: "b", installationId: 55 });
    expect(getCacheStats().size).toBe(1);
  });
});
