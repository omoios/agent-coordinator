import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { eq, and } from "drizzle-orm";
import { resolveContext } from "../src/lib/resolve-context";
import {
  resetSchema,
  signupPrincipal,
  authFetch,
  withTestDb,
} from "./helpers/auth";
import {
  user,
  organization,
  member,
  team,
  teamMember,
  session,
} from "../src/db/pg/auth-schema";
import { sessionIndex } from "../src/db/pg/app-schema";

/**
 * Teams + RBAC slice (P1/P2):
 *  - Secret CRUD routes are layered with an org-ROLE gate on top of api-key
 *    scopes: owner/admin may write+delete, member is read-metadata only.
 *  - resolveContext gains a fail-closed `activeTeamId` validation (team must
 *    exist AND belong to the resolved org AND the user must be a team_member).
 *
 * Shared Postgres DB — every row is namespaced by a per-run unique suffix/id.
 */
const SFX = "rbac-" + crypto.randomUUID().slice(0, 8);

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
    await resetSchema();
    const principal = await signupPrincipal(`owner-${SFX}`);
    cookie = principal.cookie;
    userId = principal.userId;
    orgId = principal.orgId;
  });

  async function setRole(role: string) {
    await withTestDb((db) =>
      db
        .update(member)
        .set({ role })
        .where(and(eq(member.userId, userId), eq(member.organizationId, orgId))),
    );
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

describe("resolveContext active-team scope (fail-soft cross-org, fail-closed revoked)", () => {
  const u = "u-" + crypto.randomUUID();
  const orgA = "oA-" + crypto.randomUUID();
  const orgB = "oB-" + crypto.randomUUID();
  const teamA = "tA-" + crypto.randomUUID();
  // A team that lives in orgA but which `u` is NOT a member of (revoked-style).
  const teamANoMember = "tAx-" + crypto.randomUUID();

  beforeAll(async () => {
    await resetSchema();
    const now = new Date();
    await withTestDb(async (db) => {
      await db.insert(user).values({
        id: u,
        name: "TeamUser",
        email: `teamuser-${SFX}@example.com`,
        createdAt: now,
        updatedAt: now,
      });
      // Two orgs the user belongs to; a team that lives in orgA only.
      for (const [oid, slug] of [
        [orgA, `orga-${SFX}`],
        [orgB, `orgb-${SFX}`],
      ] as const) {
        await db.insert(organization).values({
          id: oid,
          name: oid,
          slug,
          createdAt: now,
        });
        await db.insert(member).values({
          id: "m-" + crypto.randomUUID(),
          organizationId: oid,
          userId: u,
          role: "owner",
          createdAt: now,
        });
      }
      await db.insert(team).values({
        id: teamA,
        name: "Team A",
        organizationId: orgA,
        createdAt: now,
      });
      await db.insert(teamMember).values({
        id: "tm-" + crypto.randomUUID(),
        teamId: teamA,
        userId: u,
        createdAt: now,
      });
      // teamANoMember is in orgA but has NO team_member row for `u`.
      await db.insert(team).values({
        id: teamANoMember,
        name: "Team A (no member)",
        organizationId: orgA,
        createdAt: now,
      });
    });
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

  it("drops a non-existent active team rather than locking the user out (fail-soft)", async () => {
    const ctx = await resolveContext(env, u, orgA, "no-such-team");
    expect(ctx.organizationId).toBe(orgA);
    expect(ctx.teamId).toBeUndefined();
  });

  it("drops a cross-org active team (stale after an org switch) rather than 403ing", async () => {
    // teamA lives in orgA; resolving under orgB (where the user is also a member)
    // must NOT reject — the team simply does not apply to orgB, so it is dropped.
    const ctx = await resolveContext(env, u, orgB, teamA);
    expect(ctx.organizationId).toBe(orgB);
    expect(ctx.teamId).toBeUndefined();
  });

  it("FAILS CLOSED when the team is in the active org but membership was revoked", async () => {
    // teamANoMember belongs to orgA but `u` is not a member of it — a real
    // privilege concern, so resolveContext must reject.
    await expect(resolveContext(env, u, orgA, teamANoMember)).rejects.toThrow(
      /Active team membership revoked/,
    );
  });
});

describe("Session-route RBAC matrix (org role gate)", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;
  let sessionId: string;

  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal(`session-rbac-${SFX}`);
    cookie = principal.cookie;
    userId = principal.userId;
    orgId = principal.orgId;
  });

  async function setRole(role: string) {
    await withTestDb((db) =>
      db
        .update(member)
        .set({ role })
        .where(and(eq(member.userId, userId), eq(member.organizationId, orgId))),
    );
  }

  it("owner can create a session (POST /api/sessions) and stop it", async () => {
    await setRole("owner");
    const createRes = await withCookie("POST", "/api/sessions", cookie, {
      title: `owner-${SFX}`,
    });
    expect(createRes.status).toBe(201);
    const body = (await createRes.json()) as { id: string };
    sessionId = body.id;

    // Stop the session — 409 means "no sandbox running" (not an RBAC denial)
    const stopRes = await withCookie("POST", `/api/sessions/${sessionId}/stop`, cookie);
    expect(stopRes.status).not.toBe(403);
  });

  it("admin can create a session (POST /api/sessions) and stop it", async () => {
    await setRole("admin");
    const createRes = await withCookie("POST", "/api/sessions", cookie, {
      title: `admin-${SFX}`,
    });
    expect(createRes.status).toBe(201);

    // Insert a PG session_index row for the stop test
    const adminSessionId = `admin-session-${SFX}`;
    await withTestDb((db) =>
      db.insert(sessionIndex).values({
        id: adminSessionId,
        organizationId: orgId,
        createdByUserId: userId,
        title: `admin-stop-${SFX}`,
        status: "active",
      }),
    );

    const stopRes = await withCookie("POST", `/api/sessions/${adminSessionId}/stop`, cookie);
    expect(stopRes.status).not.toBe(403);
  });

  it("member can create a session (201, session:create granted)", async () => {
    await setRole("member");
    const createRes = await withCookie("POST", "/api/sessions", cookie, {
      title: `member-${SFX}`,
    });
    expect(createRes.status).toBe(201);
  });

  it("member cannot stop a session (403 insufficient_role)", async () => {
    await setRole("member");

    // First create a session as owner, then try to stop as member
    await setRole("owner");
    const createRes = await withCookie("POST", "/api/sessions", cookie, {
      title: `member-stop-${SFX}`,
    });
    expect(createRes.status).toBe(201);
    const body = (await createRes.json()) as { id: string };
    const stopSessionId = body.id;

    await setRole("member");
    const stopRes = await withCookie("POST", `/api/sessions/${stopSessionId}/stop`, cookie);
    expect(stopRes.status).toBe(403);
    const err = (await stopRes.json()) as { error: string };
    expect(err.error).toBe("insufficient_role");
  });

  it("restores owner role for isolation", async () => {
    await setRole("owner");
  });
});

describe("Run-route RBAC matrix (org role gate)", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal(`run-rbac-${SFX}`);
    cookie = principal.cookie;
    userId = principal.userId;
    orgId = principal.orgId;
  });

  async function setRole(role: string) {
    await withTestDb((db) =>
      db
        .update(member)
        .set({ role })
        .where(and(eq(member.userId, userId), eq(member.organizationId, orgId))),
    );
  }

  it("owner can list runs (GET /api/runs — may be 503 if no Hyperdrive, but not 403)", async () => {
    await setRole("owner");
    const res = await withCookie("GET", "/api/runs", cookie);
    // Run store may be unavailable (503 in test env), but RBAC gate should pass
    // (not 403 insufficient_role)
    expect([200, 503]).toContain(res.status);
    if (res.status === 200) {
      expect(Array.isArray(await res.json())).toBe(true);
    }
  });

  it("admin can list runs (no 403)", async () => {
    await setRole("admin");
    const res = await withCookie("GET", "/api/runs", cookie);
    expect([200, 503]).toContain(res.status);
  });

  it("member can list runs (run:read is granted to member role)", async () => {
    await setRole("member");
    const res = await withCookie("GET", "/api/runs", cookie);
    expect([200, 503]).toContain(res.status);
  });
});

describe("Teams enabled via Better Auth org plugin (end-to-end)", () => {
  let cookie: string;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    await resetSchema();
    const principal = await signupPrincipal(`teamlead-${SFX}`);
    cookie = principal.cookie;
    userId = principal.userId;
    orgId = principal.orgId;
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

    const teamRows = await withTestDb((db) =>
      db
        .select({ id: team.id, name: team.name })
        .from(team)
        .where(and(eq(team.organizationId, orgId), eq(team.name, name)))
        .limit(1),
    );
    expect(teamRows.length).toBeGreaterThan(0);
    const createdTeam = teamRows[0];
    expect(createdTeam.name).toBe(name);

    // set-active-team requires team membership (Better Auth findTeamMember) and
    // persists session.active_team_id — proving the session column exists.
    await withTestDb((db) =>
      db.insert(teamMember).values({
        id: "tm-" + crypto.randomUUID(),
        teamId: createdTeam.id,
        userId,
        createdAt: new Date(),
      }),
    );
    const setActive = await orgFetch("/api/auth/organization/set-active-team", {
      teamId: createdTeam.id,
    });
    expect(setActive.status).toBe(200);

    const sessRows = await withTestDb((db) =>
      db
        .select({ t: session.activeTeamId })
        .from(session)
        .where(eq(session.activeTeamId, createdTeam.id))
        .limit(1),
    );
    expect(sessRows[0]?.t).toBe(createdTeam.id);
  });
});
