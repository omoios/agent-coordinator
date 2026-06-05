import { eq, and, asc } from "drizzle-orm";
import { getPgDb } from "../db/pg/pool";
import { member, organization, team, teamMember } from "../db/pg/auth-schema";
import { createLogger } from "./logger";
import type { Context } from "hono";
import { createSessionRepo } from "./session-repo";
import { requireAuth, type Bindings, type Variables } from "./route-auth";
import { requireScope } from "./require-scope";

const log = createLogger("resolve-context");

export type AppContext = {
  userId: string;
  organizationId: string;
  teamId?: string;
};

export async function resolveContext(
  env: { HYPERDRIVE: { connectionString: string } },
  userId: string,
  activeOrganizationId?: string | null,
  activeTeamId?: string | null,
): Promise<AppContext> {
  const db = getPgDb(env.HYPERDRIVE.connectionString);

  async function withTeam(organizationId: string): Promise<AppContext> {
    if (activeTeamId == null) return { userId, organizationId };

    // Does the active team belong to the org we just resolved?
    const t = await db.query.team.findFirst({
      where: and(eq(team.id, activeTeamId), eq(team.organizationId, organizationId)),
    });
    if (!t) {
      // The active team is not part of the resolved org — it belongs to a
      // different org (e.g. the active org was switched and the team pointer is
      // now stale) or no longer exists. It simply does not apply here, so we
      // DROP the team context rather than lock the user out of a valid org
      // membership. Fail-SOFT on cross-org / stale teams.
      return { userId, organizationId };
    }

    // The team IS in this org: the user must still be a member of it. A revoked
    // team membership within the active org is a real privilege concern, so we
    // fail CLOSED here (a team-scoped secret must never resolve for a non-member).
    const tm = await db.query.teamMember.findFirst({
      where: and(eq(teamMember.teamId, activeTeamId), eq(teamMember.userId, userId)),
    });
    if (!tm) {
      throw new Error("Active team membership revoked");
    }
    return { userId, organizationId, teamId: activeTeamId };
  }

  const memberships = await db.query.member.findMany({
    where: eq(member.userId, userId),
    with: { organization: true },
    orderBy: asc(member.createdAt),
  });

  if (memberships.length === 0) {
    const slug = `personal-${userId.slice(0, 8)}`;

    // Check if a Personal Workspace already exists for this user (race condition
    // guard: the signup hook in auth.ts may have just created one). We look for
    // an org with our slug AND a member record for this user, which is the
    // invariant a successful personal-workspace creation produces.
    const existingOrg = await db.query.organization.findFirst({
      where: eq(organization.slug, slug),
      with: { members: true },
    });

    if (existingOrg && existingOrg.members.some((m) => m.userId === userId)) {
      log.warn("personal.workspace.already.exists", { userId, orgId: existingOrg.id });
      return await withTeam(existingOrg.id);
    }

    const orgId = crypto.randomUUID();
    const memberId = crypto.randomUUID();

    try {
      await db.insert(organization).values({
        id: orgId,
        name: "Personal Workspace",
        slug,
        createdAt: new Date(),
        metadata: JSON.stringify({ kind: "personal" }),
      });
    } catch (err: unknown) {
      // Unique constraint on slug — another path (signup hook) won the race.
      // Find the org the other path created and use it.
      const winner = await db.query.organization.findFirst({
        where: eq(organization.slug, slug),
      });
      if (winner) {
        log.warn("personal.workspace.race.lost", { userId, orgId: winner.id });
        return await withTeam(winner.id);
      }
      // Slug was claimed but we can't find it — rethrow
      throw err;
    }

    await db.insert(member).values({
      id: memberId,
      organizationId: orgId,
      userId,
      role: "owner",
      createdAt: new Date(),
    });

    return await withTeam(orgId);
  }

  // If session specifies an active organization, it MUST be valid (fail closed)
  if (activeOrganizationId != null) {
    const activeMembership = memberships.find(
      (m) => m.organizationId === activeOrganizationId && m.organization,
    );
    if (!activeMembership) {
      throw new Error("Active organization not found or membership revoked");
    }
    return await withTeam(activeMembership.organizationId);
  }

  // No active org specified — fall back to earliest membership (deterministic via createdAt orderBy)
  const defaultMembership = memberships.find((m) => m.organization);
  if (!defaultMembership) {
    throw new Error("User has no valid organization memberships");
  }

  return await withTeam(defaultMembership.organizationId);
}

// ── DO Route Helper — resolves session + optionally checks auth ─────────────────
// If the session exists in Postgres (real session), requireAuth and verify org.
// If the session doesn't exist (sandbox), allow passthrough (DO handles auth).
export async function resolveSessionAndDo(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  sessionId: string,
  requiredScope?: string,
): Promise<
  { doStub: DurableObjectStub; response: undefined } | { doStub: undefined; response: Response }
> {
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const repo = createSessionRepo(db);
  const sessionRow = await repo.getOrgBySessionId(sessionId);

  if (sessionRow) {
    const authError = await requireAuth(c);
    if (authError) return { doStub: undefined, response: authError };
    // Defense in depth: verify the authenticated user belongs to the session's org
    const userOrgId = c.get("organizationId");
    if (userOrgId !== sessionRow.organizationId) {
      return { doStub: undefined, response: c.json({ error: "Session not found" }, 404) };
    }
    // api-key scope check (gated on a real session — sandbox handshakes carry no
    // api-key principal and are grandfathered/allowed by requireScope).
    if (requiredScope) {
      const scopeError = requireScope(requiredScope)(c);
      if (scopeError) return { doStub: undefined, response: scopeError };
    }
  }

  const doId = sessionRow
    ? `${sessionRow.organizationId}:${sessionId}`
    : `sandbox:${sessionId}`;
  const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
  return { doStub, response: undefined };
}