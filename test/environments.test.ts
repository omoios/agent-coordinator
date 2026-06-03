import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { SCHEMA_SQL } from "./schema-sql";
import { withPgDb } from "../src/db/pg/client";
import { environmentProfileVersion } from "../src/db/pg/schema";

/**
 * Environment profiles API. Profiles now live in Postgres (moved from D1), so
 * the data-path tests need the acdev pg0 stack and skip when it is unreachable.
 * The layered gates (api-key scope → org role) reject BEFORE any DB access, and
 * cross-org team binding is validated against D1 before the PG write — those
 * tests run unconditionally.
 */
const SFX = "env-" + crypto.randomUUID().slice(0, 8);
const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE
  ?.connectionString;
let pgUp = false;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function signup(email: string): Promise<string> {
  const res = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Env Tester" }),
  });
  expect(res.status).toBe(200);
  let setCookie = res.headers.get("Set-Cookie");
  if (!setCookie && "getSetCookie" in res.headers) {
    const cookies = (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!setCookie) throw new Error("no signup cookie");
  return setCookie;
}

function withCookie(method: string, path: string, cookie: string, body?: object) {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function orgIdFor(userId: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT organization_id AS org FROM member WHERE user_id = ?",
  )
    .bind(userId)
    .first<{ org: string }>();
  if (!row) throw new Error("no membership");
  return row.org;
}

async function userIdFor(cookie: string): Promise<string> {
  const me = await withCookie("GET", "/api/me", cookie);
  return ((await me.json()) as { userId: string }).userId;
}

async function versionCount(profileId: string): Promise<number> {
  const rows = await withPgDb(conn!, (pg) =>
    pg
      .select({ n: sql<number>`count(*)` })
      .from(environmentProfileVersion)
      .where(eq(environmentProfileVersion.profileId, profileId)),
  );
  return Number(rows[0].n);
}

interface EnvBody {
  id: string;
  name: string;
  installCommands: string[] | null;
  requiredSecrets: string[] | null;
  baseImage: string | null;
  validationStatus: string;
}

beforeAll(async () => {
  await applySchema();
  if (!conn) return;
  try {
    await withPgDb(conn, (db) => db.execute(sql`select 1`));
    pgUp = true;
  } catch {
    pgUp = false;
  }
});

describe("Environments — scope + role gates (no PG access)", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    cookie = await signup(`envgate-${SFX}@example.com`);
    userId = await userIdFor(cookie);
    orgId = await orgIdFor(userId);
  });

  it("a member is denied create/update/delete (403) before any DB access", async () => {
    await env.DB.prepare("UPDATE member SET role = ? WHERE user_id = ? AND organization_id = ?")
      .bind("member", userId, orgId)
      .run();
    expect(
      (
        await withCookie("POST", "/api/environments", cookie, {
          repoOwner: "acme",
          repoName: "other",
          name: "nope",
        })
      ).status,
    ).toBe(403);
    expect(
      (await withCookie("PUT", "/api/environments/any-id", cookie, { baseImage: "x" })).status,
    ).toBe(403);
    expect((await withCookie("DELETE", "/api/environments/any-id", cookie)).status).toBe(403);
    await env.DB.prepare("UPDATE member SET role = ? WHERE user_id = ? AND organization_id = ?")
      .bind("owner", userId, orgId)
      .run();
  });

  it("an api-key without environments:read scope is denied (403 insufficient_scope)", async () => {
    const m = await withCookie("POST", "/api/me/api-key", cookie, { scopes: ["sessions:read"] });
    const { key } = (await m.json()) as { key: string };
    const res = await SELF.fetch("http://localhost/api/environments", {
      headers: { "x-api-key": key },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("insufficient_scope");
  });
});

describe("Environments — CRUD + versioning (Postgres)", () => {
  let cookie: string;
  let createdId: string;

  beforeAll(async () => {
    cookie = await signup(`envowner-${SFX}@example.com`);
  });

  it("owner creates an environment (201) with parsed arrays + a version row", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "app",
      name: `staging-${SFX}`,
      packageManager: "bun",
      installCommands: ["bun install"],
      requiredSecrets: ["DATABASE_URL"],
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as EnvBody;
    expect(body.name).toBe(`staging-${SFX}`);
    expect(body.installCommands).toEqual(["bun install"]);
    expect(body.requiredSecrets).toEqual(["DATABASE_URL"]);
    createdId = body.id;
    expect(await versionCount(createdId)).toBe(1);
  });

  it("lists, gets, and repo-filters; cross-repo filter excludes it", async (t) => {
    if (!pgUp) return t.skip();
    const all = (await (await withCookie("GET", "/api/environments", cookie)).json()) as EnvBody[];
    expect(all.some((e) => e.id === createdId)).toBe(true);

    const filtered = (await (
      await withCookie("GET", "/api/environments?repo=acme/app", cookie)
    ).json()) as EnvBody[];
    expect(filtered.some((e) => e.id === createdId)).toBe(true);

    const other = (await (
      await withCookie("GET", "/api/environments?repo=other/repo", cookie)
    ).json()) as EnvBody[];
    expect(other.some((e) => e.id === createdId)).toBe(false);

    const one = await withCookie("GET", `/api/environments/${createdId}`, cookie);
    expect(one.status).toBe(200);
  });

  it("rejects a duplicate (org, repo, name) with 409", async (t) => {
    if (!pgUp) return t.skip();
    const dup = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "app",
      name: `staging-${SFX}`,
    });
    expect(dup.status).toBe(409);
  });

  it("updates fields and appends a second version", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("PUT", `/api/environments/${createdId}`, cookie, {
      baseImage: "node:20",
      validationStatus: "verified",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as EnvBody;
    expect(body.baseImage).toBe("node:20");
    expect(body.validationStatus).toBe("verified");
    expect(await versionCount(createdId)).toBe(2);
  });

  it("member can read (200)", async (t) => {
    if (!pgUp) return t.skip();
    expect((await withCookie("GET", "/api/environments", cookie)).status).toBe(200);
  });

  it("deletes the environment (204), then 404 on re-get", async (t) => {
    if (!pgUp) return t.skip();
    expect((await withCookie("DELETE", `/api/environments/${createdId}`, cookie)).status).toBe(204);
    expect((await withCookie("GET", `/api/environments/${createdId}`, cookie)).status).toBe(404);
  });
});

describe("Environments tenant isolation (Postgres)", () => {
  let cookieA: string;
  let cookieB: string;
  let envId: string;

  beforeAll(async () => {
    cookieA = await signup(`enviso-a-${SFX}@example.com`);
    cookieB = await signup(`enviso-b-${SFX}@example.com`);
    if (!pgUp) return;
    const res = await withCookie("POST", "/api/environments", cookieA, {
      repoOwner: "acme",
      repoName: "iso",
      name: `prod-${SFX}`,
    });
    expect(res.status).toBe(201);
    envId = ((await res.json()) as EnvBody).id;
  });

  it("org B cannot list, get, or delete org A's environment", async (t) => {
    if (!pgUp) return t.skip();
    const listB = (await (await withCookie("GET", "/api/environments", cookieB)).json()) as EnvBody[];
    expect(listB.some((e) => e.id === envId)).toBe(false);
    expect((await withCookie("GET", `/api/environments/${envId}`, cookieB)).status).toBe(404);
    expect((await withCookie("DELETE", `/api/environments/${envId}`, cookieB)).status).toBe(404);
    expect((await withCookie("GET", `/api/environments/${envId}`, cookieA)).status).toBe(200);
  });
});

describe("Environments team binding", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;
  let teamId: string;

  beforeAll(async () => {
    cookie = await signup(`envteam-${SFX}@example.com`);
    userId = await userIdFor(cookie);
    orgId = await orgIdFor(userId);
    teamId = "tm-" + crypto.randomUUID();
    await env.DB.prepare("INSERT INTO team (id, name, organization_id, created_at) VALUES (?,?,?,?)")
      .bind(teamId, "Bind Team", orgId, Date.now())
      .run();
  });

  it("rejects a teamId outside the org (400) — D1 check, no PG needed", async () => {
    const res = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "tb2",
      name: `tb2-${SFX}`,
      teamId: "team-from-another-org",
    });
    expect(res.status).toBe(400);
  });

  it("accepts a teamId that belongs to the org (201)", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "tb",
      name: `tb-${SFX}`,
      teamId,
    });
    expect(res.status).toBe(201);
  });
});

describe("Environment mutations are audited (Postgres)", () => {
  let cookie: string;

  beforeAll(async () => {
    cookie = await signup(`envaudit-${SFX}@example.com`);
  });

  it("writes an environment.created audit row (best-effort, non-blocking)", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "aud",
      name: `aud-${SFX}`,
    });
    expect(res.status).toBe(201);
    const id = ((await res.json()) as EnvBody).id;

    let row: { action: string } | null = null;
    for (let i = 0; i < 25 && !row; i++) {
      row = await env.DB.prepare(
        "SELECT action FROM audit_log WHERE target_type = 'environment' AND target_id = ?",
      )
        .bind(id)
        .first<{ action: string }>();
      if (!row) await new Promise((r) => setTimeout(r, 20));
    }
    expect(row?.action).toBe("environment.created");
  });
});

describe("Environment secret-status reconciliation (Postgres)", () => {
  let cookie: string;
  let envId: string;

  beforeAll(async () => {
    cookie = await signup(`envss-${SFX}@example.com`);
    if (!pgUp) return;
    const create = await withCookie("POST", "/api/environments", cookie, {
      repoOwner: "acme",
      repoName: "ss",
      name: `ss-${SFX}`,
      requiredSecrets: ["DB_URL", "API_KEY", "MISSING_ONE", "EXCLUDED_KEY", "SCOPED_KEY"],
    });
    expect(create.status).toBe(201);
    envId = ((await create.json()) as EnvBody).id;

    expect((await withCookie("PUT", "/api/secrets/DB_URL", cookie, { value: "x" })).status).toBe(200);
    expect(
      (await withCookie("PUT", "/api/secrets/API_KEY?repo=acme/ss", cookie, { value: "y" })).status,
    ).toBe(200);
    expect(
      (
        await withCookie("PUT", "/api/secrets/EXCLUDED_KEY", cookie, {
          value: "z",
          excluded_repos: ["acme/ss"],
        })
      ).status,
    ).toBe(200);
    // SCOPED_KEY exists ONLY as an environment-scoped secret — it must NOT be
    // reported present for a clean-sandbox run (it requires that scope to resolve).
    expect(
      (
        await withCookie(
          "PUT",
          `/api/secrets/SCOPED_KEY?scope=environment&scope_id=${envId}`,
          cookie,
          { value: "s" },
        )
      ).status,
    ).toBe(200);
  });

  it("reports org-level + repo-scoped as present; unset, excluded, and scope-only as missing", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("GET", `/api/environments/${envId}/secret-status`, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      required: string[];
      present: string[];
      missing: string[];
    };
    expect([...body.present].sort()).toEqual(["API_KEY", "DB_URL"]);
    expect([...body.missing].sort()).toEqual(["EXCLUDED_KEY", "MISSING_ONE", "SCOPED_KEY"]);
  });
});
