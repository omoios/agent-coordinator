import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";
import { resolveContext } from "../src/lib/resolve-context";

/**
 * Teams + RBAC slice (P1/P2):
 *  - Secret CRUD routes are layered with an org-ROLE gate on top of api-key
 *    scopes: owner/admin may write+delete, member is read-metadata only.
 *  - resolveContext gains a fail-closed `activeTeamId` validation (team must
 *    exist AND belong to the resolved org AND the user must be a team_member).
 *
 * isolatedStorage is false (shared D1), so everything is suffixed/namespaced.
 */
const SFX = "rbac-" + crypto.randomUUID().slice(0, 8);

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function signup(email: string): Promise<string> {
  const res = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "RBAC Tester" }),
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

describe("Secret-route RBAC matrix (org role gate)", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    await applySchema();
    cookie = await signup(`owner-${SFX}@example.com`);
    const me = await withCookie("GET", "/api/me", cookie);
    expect(me.status).toBe(200);
    userId = ((await me.json()) as { userId: string }).userId;
    const row = await env.DB.prepare(
      "SELECT organization_id AS org FROM member WHERE user_id = ?",
    )
      .bind(userId)
      .first<{ org: string }>();
    if (!row) throw new Error("signed-up user has no membership");
    orgId = row.org;
  });

  async function setRole(role: string) {
    await env.DB.prepare(
      "UPDATE member SET role = ? WHERE user_id = ? AND organization_id = ?",
    )
      .bind(role, userId, orgId)
      .run();
  }

  it("owner can read, write, and delete secrets", async () => {
    await setRole("owner");
    const key = `OWNER_${SFX}`;
    expect((await withCookie("GET", "/api/secrets", cookie)).status).toBe(200);
    expect(
      (await withCookie("PUT", `/api/secrets/${key}`, cookie, { value: "v1" })).status,
    ).toBe(200);
    expect((await withCookie("DELETE", `/api/secrets/${key}`, cookie)).status).toBe(204);
  });

  it("admin can read, write, and delete secrets", async () => {
    await setRole("admin");
    const key = `ADMIN_${SFX}`;
    expect((await withCookie("GET", "/api/secrets", cookie)).status).toBe(200);
    expect(
      (await withCookie("PUT", `/api/secrets/${key}`, cookie, { value: "v1" })).status,
    ).toBe(200);
    expect((await withCookie("DELETE", `/api/secrets/${key}`, cookie)).status).toBe(204);
  });

  it("member can read metadata but is denied write and delete (403 insufficient_role)", async () => {
    await setRole("member");
    // read_metadata is allowed for members
    expect((await withCookie("GET", "/api/secrets", cookie)).status).toBe(200);

    const put = await withCookie("PUT", `/api/secrets/MEMBER_${SFX}`, cookie, { value: "v1" });
    expect(put.status).toBe(403);
    expect(((await put.json()) as { error: string }).error).toBe("insufficient_role");

    const del = await withCookie("DELETE", `/api/secrets/MEMBER_${SFX}`, cookie);
    expect(del.status).toBe(403);
    expect(((await del.json()) as { error: string }).error).toBe("insufficient_role");
  });

  it("restores owner role for isolation", async () => {
    await setRole("owner");
    expect(
      (await withCookie("PUT", `/api/secrets/RESTORE_${SFX}`, cookie, { value: "v1" })).status,
    ).toBe(200);
  });
});

describe("resolveContext active-team scope (fail closed)", () => {
  const u = "u-" + crypto.randomUUID();
  const orgA = "oA-" + crypto.randomUUID();
  const orgB = "oB-" + crypto.randomUUID();
  const teamA = "tA-" + crypto.randomUUID();

  beforeAll(async () => {
    await applySchema();
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?,?,?,?,?)",
    )
      .bind(u, "TeamUser", `teamuser-${SFX}@example.com`, now, now)
      .run();
    // Two orgs the user belongs to; a team that lives in orgA only.
    for (const [oid, slug] of [
      [orgA, `orga-${SFX}`],
      [orgB, `orgb-${SFX}`],
    ] as const) {
      await env.DB.prepare(
        "INSERT INTO organization (id, name, slug, created_at) VALUES (?,?,?,?)",
      )
        .bind(oid, oid, slug, now)
        .run();
      await env.DB.prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?,?,?,?,?)",
      )
        .bind("m-" + crypto.randomUUID(), oid, u, "owner", now)
        .run();
    }
    await env.DB.prepare(
      "INSERT INTO team (id, name, organization_id, created_at) VALUES (?,?,?,?)",
    )
      .bind(teamA, "Team A", orgA, now)
      .run();
    await env.DB.prepare(
      "INSERT INTO team_member (id, team_id, user_id, created_at) VALUES (?,?,?,?)",
    )
      .bind("tm-" + crypto.randomUUID(), teamA, u, now)
      .run();
  });

  it("returns teamId for a valid team membership within the resolved org", async () => {
    const ctx = await resolveContext(env, u, orgA, teamA);
    expect(ctx.organizationId).toBe(orgA);
    expect(ctx.teamId).toBe(teamA);
  });

  it("omits teamId when no active team is requested (backward compatible)", async () => {
    const ctx = await resolveContext(env, u, orgA);
    expect(ctx.organizationId).toBe(orgA);
    expect(ctx.teamId).toBeUndefined();
  });

  it("throws when the active team does not exist / user is not a member", async () => {
    await expect(resolveContext(env, u, orgA, "no-such-team")).rejects.toThrow(
      /Active team not found or membership revoked/,
    );
  });

  it("throws when the team belongs to a different org than the resolved one (cross-org)", async () => {
    // teamA lives in orgA; resolving under orgB (where the user is also a member)
    // must reject — a team must belong to the resolved org.
    await expect(resolveContext(env, u, orgB, teamA)).rejects.toThrow(
      /Active team not found or membership revoked/,
    );
  });
});

describe("Teams enabled via Better Auth org plugin (end-to-end)", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    await applySchema();
    cookie = await signup(`teamlead-${SFX}@example.com`);
    const me = await withCookie("GET", "/api/me", cookie);
    userId = ((await me.json()) as { userId: string }).userId;
    const row = await env.DB.prepare(
      "SELECT organization_id AS org FROM member WHERE user_id = ?",
    )
      .bind(userId)
      .first<{ org: string }>();
    if (!row) throw new Error("no membership");
    orgId = row.org;
  });

  // Better Auth org routes enforce a trusted-Origin (CSRF) check, unlike the
  // app's custom /api/* routes. The test env trusts http://localhost.
  function orgFetch(path: string, body: object) {
    return SELF.fetch(`http://localhost${path}`, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "Content-Type": "application/json",
        Origin: "http://localhost",
      },
      body: JSON.stringify(body),
    });
  }

  it("owner can create a team and it persists (teams.enabled wired)", async () => {
    // Better Auth resolves the team:create permission against the session's
    // ACTIVE organization, so select it first (mirrors the real client flow).
    const activeRes = await orgFetch("/api/auth/organization/set-active", {
      organizationId: orgId,
    });
    expect(activeRes.status).toBe(200);

    const name = `Team ${SFX}`;
    const res = await orgFetch("/api/auth/organization/create-team", { name });
    expect([200, 201]).toContain(res.status);
    const team = await env.DB.prepare(
      "SELECT id, name FROM team WHERE organization_id = ? AND name = ?",
    )
      .bind(orgId, name)
      .first<{ id: string; name: string }>();
    expect(team).toBeTruthy();
    expect(team?.name).toBe(name);

    // set-active-team requires team membership (Better Auth findTeamMember) and
    // persists session.active_team_id — proving the session column exists.
    await env.DB.prepare(
      "INSERT INTO team_member (id, team_id, user_id, created_at) VALUES (?,?,?,?)",
    )
      .bind("tm-" + crypto.randomUUID(), team!.id, userId, Date.now())
      .run();
    const setActive = await orgFetch("/api/auth/organization/set-active-team", {
      teamId: team!.id,
    });
    expect(setActive.status).toBe(200);
    const sess = await env.DB.prepare(
      "SELECT active_team_id AS t FROM session WHERE active_team_id = ?",
    )
      .bind(team!.id)
      .first<{ t: string }>();
    expect(sess?.t).toBe(team!.id);
  });
});
