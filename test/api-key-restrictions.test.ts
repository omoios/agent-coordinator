import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";
import { withPgDb } from "../src/db/pg/client";
import { apiKeyPolicy } from "../src/db/pg/schema";
import { eq, sql } from "drizzle-orm";

/**
 * API key restrictions + limits: repo allowlist, environment restriction,
 * default-safe validation for dangerous settings.
 *
 * Policy now lives in Postgres (api_key_policy), NOT Better Auth key metadata.
 * Self-mint with a non-empty policy fail-closes to 503 when Postgres is
 * unreachable, and the spawn gate loads the policy from PG — so the mint-with-
 * policy and enforcement tests skip when the local pg0 stack is down (CI without
 * PG stays green). Validation (rejected before any write) and human-principal
 * (no api-key, gate skipped) tests need no PG and always run.
 */
const SFX = "rstr-" + crypto.randomUUID().slice(0, 8);
const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;
let cookie: string;
let orgId: string;
let pgUp = false;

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

    // Resolve this tester's org via a no-policy mint (no PG needed), so cleanup
    // can scope-delete policy rows.
    const m = await mint({ scopes: ["sessions:write"] });
    orgId = ((await m.json()) as { organizationId: string }).organizationId;

    if (conn) {
      try {
        await withPgDb(conn, (db) => db.execute(sql`select 1`));
        pgUp = true;
      } catch {
        pgUp = false;
      }
    }
  });

  afterAll(async () => {
    if (!pgUp || !conn || !orgId) return;
    await withPgDb(conn, (db) =>
      db.delete(apiKeyPolicy).where(eq(apiKeyPolicy.tenantId, orgId)),
    );
  });

  describe("policy persistence in Postgres", () => {
    it("stores repo restrictions in the PG policy on self-mint", async (ctx) => {
      if (!pgUp) return ctx.skip();
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { repos: ["owner/allowed-repo", "team/*"] },
      });
      expect(m.status).toBe(200);
      const body = (await m.json()) as {
        id: string;
        restrictions: { repos: string[] };
      };
      // Response still echoes the normalized policy.
      expect(body.restrictions.repos).toEqual(["owner/allowed-repo", "team/*"]);
      // And it is the PG row that is authoritative — assert it directly.
      const row = await withPgDb(conn!, (db) =>
        db.query.apiKeyPolicy.findFirst({ where: eq(apiKeyPolicy.apiKeyId, body.id) }),
      );
      expect(row).toBeTruthy();
      expect(row!.tenantId).toBe(orgId);
      expect((row!.restrictions as { repos: string[] }).repos).toEqual([
        "owner/allowed-repo",
        "team/*",
      ]);
    });

    it("stores limits in the PG policy on self-mint", async (ctx) => {
      if (!pgUp) return ctx.skip();
      const m = await mint({
        scopes: ["sessions:write"],
        limits: { perRunBudget: 500, concurrency: 3 },
      });
      expect(m.status).toBe(200);
      const body = (await m.json()) as {
        id: string;
        limits: { perRunBudget: number; concurrency: number };
      };
      expect(body.limits.perRunBudget).toBe(500);
      expect(body.limits.concurrency).toBe(3);
      const row = await withPgDb(conn!, (db) =>
        db.query.apiKeyPolicy.findFirst({ where: eq(apiKeyPolicy.apiKeyId, body.id) }),
      );
      expect(row).toBeTruthy();
      expect((row!.limits as { perRunBudget: number }).perRunBudget).toBe(500);
    });

    it("writes no PG row and omits restrictions/limits from response when not provided", async () => {
      // No policy → no PG write needed → succeeds even when PG is down.
      const m = await mint({ scopes: ["sessions:write"] });
      expect(m.status).toBe(200);
      const body = (await m.json()) as Record<string, unknown> & { id: string };
      expect(body.restrictions).toBeUndefined();
      expect(body.limits).toBeUndefined();
      if (pgUp) {
        const row = await withPgDb(conn!, (db) =>
          db.query.apiKeyPolicy.findFirst({ where: eq(apiKeyPolicy.apiKeyId, body.id) }),
        );
        expect(row).toBeUndefined();
      }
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
    it("allows spawning against a repo in the allowlist", async (ctx) => {
      if (!pgUp) return ctx.skip();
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

    it("blocks spawning against a repo NOT in the allowlist", async (ctx) => {
      if (!pgUp) return ctx.skip();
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
      // Human principals carry no apiKeyId, so the spawn gate is skipped and no
      // PG lookup happens — works with or without PG.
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

    it("allows wildcard * in repo allowlist", async (ctx) => {
      if (!pgUp) return ctx.skip();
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

    it("allows wildcard owner/* in repo allowlist", async (ctx) => {
      if (!pgUp) return ctx.skip();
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

  describe("environment restriction enforcement at session creation", () => {
    it("blocks spawning against an environment NOT in the allowlist", async (ctx) => {
      if (!pgUp) return ctx.skip();
      const m = await mint({
        scopes: ["sessions:write"],
        restrictions: { environments: ["env-allowed"] },
      });
      expect(m.status).toBe(200);
      const { key } = (await m.json()) as { key: string };
      const res = await SELF.fetch("http://localhost/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": key },
        body: JSON.stringify({ title: "env test", environment_profile_id: "env-blocked" }),
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/environment/i);
    });
  });

  describe("default validation", () => {
    it("defaults productionSecrets and approvalBypass to false", async (ctx) => {
      if (!pgUp) return ctx.skip();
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
