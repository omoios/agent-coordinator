import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * API key restrictions + limits (Wave 1): repo allowlist, environment
 * restriction, default-safe validation for dangerous settings.
 */
const SFX = "rstr-" + crypto.randomUUID().slice(0, 8);
let cookie: string;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function mint(opts: {
  scopes?: string[];
  restrictions?: Record<string, unknown>;
  limits?: Record<string, unknown>;
  expiresIn?: number | null;
} = {}) {
  const res = await SELF.fetch("http://localhost/api/me/api-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(opts),
  });
  return res;
}

async function createRepoSession(key: string, owner: string, name: string) {
  return SELF.fetch("http://localhost/api/sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": key,
    },
    body: JSON.stringify({
      title: "restriction test",
      repo_owner: owner,
      repo_name: name,
    }),
  });
}

describe("API key restrictions and limits", () => {
  beforeAll(async () => {
    await applySchema();
    const email = `rstr-${SFX}@example.com`;
    const signupRes = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "testpass123", name: "Restriction Tester" }),
    });
    expect(signupRes.status).toBe(200);
    let setCookie = signupRes.headers.get("Set-Cookie");
    if (!setCookie && "getSetCookie" in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
    }
    if (!setCookie) throw new Error("no signup cookie");
    cookie = setCookie;
  });

  describe("restrictions in metadata", () => {
    it("stores repo restrictions in key metadata on self-mint", async () => {
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { repos: ["owner/allowed-repo", "team/*"] },
      });
      expect(m.status).toBe(200);
      const body = (await m.json()) as {
        id: string;
        restrictions: { repos: string[] };
      };
      expect(body.restrictions).toBeDefined();
      expect(body.restrictions.repos).toEqual(["owner/allowed-repo", "team/*"]);
    });

    it("stores limits in key metadata on self-mint", async () => {
      const m = await mint({
        scopes: ["sessions:write"],
        limits: { perRunBudget: 500, concurrency: 3 },
      });
      expect(m.status).toBe(200);
      const body = (await m.json()) as {
        id: string;
        limits: { perRunBudget: number; concurrency: number };
      };
      expect(body.limits).toBeDefined();
      expect(body.limits.perRunBudget).toBe(500);
      expect(body.limits.concurrency).toBe(3);
    });

    it("omits restrictions/limits from response when not provided", async () => {
      const m = await mint({ scopes: ["sessions:write"] });
      expect(m.status).toBe(200);
      const body = (await m.json()) as Record<string, unknown>;
      expect(body.restrictions).toBeUndefined();
      expect(body.limits).toBeUndefined();
    });
  });

  describe("validation: dangerous defaults rejected for self-mint", () => {
    it("rejects productionSecrets: true", async () => {
      const m = await mint({
        restrictions: { productionSecrets: true },
      });
      expect(m.status).toBe(400);
      const body = (await m.json()) as { error: string };
      expect(body.error).toMatch(/productionSecrets/);
    });

    it("rejects approvalBypass: true", async () => {
      const m = await mint({
        restrictions: { approvalBypass: true },
      });
      expect(m.status).toBe(400);
      const body = (await m.json()) as { error: string };
      expect(body.error).toMatch(/approvalBypass/);
    });

    it("rejects invalid agentMode", async () => {
      const m = await mint({
        restrictions: { agentMode: "super_admin" },
      });
      expect(m.status).toBe(400);
      const body = (await m.json()) as { error: string };
      expect(body.error).toMatch(/agentMode/);
    });

    it("rejects malformed restrictions.repos entries", async () => {
      const m = await mint({
        restrictions: { repos: ["not-a-slug"] },
      });
      expect(m.status).toBe(400);
      const body = (await m.json()) as { error: string };
      expect(body.error).toMatch(/owner\/name/);
    });
  });

  describe("repo restriction enforcement at session creation", () => {
    it("allows spawning against a repo in the allowlist", async () => {
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { repos: ["allowed-owner/hello-world"] },
      });
      expect(m.status).toBe(200);
      const { key } = (await m.json()) as { key: string };
      const res = await createRepoSession(key, "allowed-owner", "hello-world");
      // Will be allowed by restrictions, but may fail later due to entitlement
      // shadow mode — the key part is it's NOT a 403 restriction error.
      expect(res.status).not.toBe(403);
      const text = await res.text();
      expect(text).not.toContain("API key does not have access");
    });

    it("blocks spawning against a repo NOT in the allowlist", async () => {
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { repos: ["allowed-owner/only-this-repo"] },
      });
      expect(m.status).toBe(200);
      const { key } = (await m.json()) as { key: string };
      const res = await createRepoSession(key, "blocked-owner", "other-repo");
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/does not have access/);
    });

    it("does not enforce restrictions for human principals (no key)", async () => {
      // Human principals set keyRestrictions=null, so repo restriction is
      // skipped. We test via the direct session endpoint with cookie auth.
      const res = await SELF.fetch("http://localhost/api/sessions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({
          title: "human session",
          repo_owner: "any-owner",
          repo_name: "any-repo",
        }),
      });
      // Human sessions are not blocked by key restrictions; this may 201 or fail
      // on entitlement shadow, but never with a 403 restriction error.
      if (res.status === 403) {
        const body = await res.text();
        expect(body).not.toContain("API key does not have access");
      }
    });

    it("allows wildcard * in repo allowlist", async () => {
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { repos: ["*"] },
      });
      expect(m.status).toBe(200);
      const { key } = (await m.json()) as { key: string };
      const res = await createRepoSession(key, "random-owner", "random-repo");
      expect(res.status).not.toBe(403);
      const text = await res.text();
      expect(text).not.toContain("API key does not have access");
    });

    it("allows wildcard owner/* in repo allowlist", async () => {
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { repos: ["my-org/*"] },
      });
      expect(m.status).toBe(200);
      const { key } = (await m.json()) as { key: string };
      const res = await createRepoSession(key, "my-org", "any-repo");
      expect(res.status).not.toBe(403);
      const text = await res.text();
      expect(text).not.toContain("API key does not have access");
    });
  });

  describe("default validation", () => {
    it("defaults productionSecrets and approvalBypass to false", async () => {
      const m = await mint({ restrictions: { repos: ["owner/repo"] } });
      expect(m.status).toBe(200);
      const body = (await m.json()) as {
        restrictions: { productionSecrets: boolean; approvalBypass: boolean };
      };
      expect(body.restrictions.productionSecrets).toBe(false);
      expect(body.restrictions.approvalBypass).toBe(false);
    });
  });
});
