import { eq, and, asc } from "drizzle-orm";
import { createDb } from "../db/schema";
import { member, organization, team, teamMember } from "../db/auth-schema";

export type AppContext = {
  userId: string;
  organizationId: string;
  teamId?: string;
};

export async function resolveContext(
  env: { DB: D1Database },
  userId: string,
  activeOrganizationId?: string | null,
  activeTeamId?: string | null,
): Promise<AppContext> {
  const db = createDb(env.DB);

  async function withTeam(organizationId: string): Promise<AppContext> {
    if (activeTeamId == null) return { userId, organizationId };
    const tm = await db.query.teamMember.findFirst({
      where: and(eq(teamMember.teamId, activeTeamId), eq(teamMember.userId, userId)),
    });
    const t = tm
      ? await db.query.team.findFirst({
          where: and(eq(team.id, activeTeamId), eq(team.organizationId, organizationId)),
        })
      : null;
    if (!tm || !t) {
      throw new Error("Active team not found or membership revoked");
    }
    return { userId, organizationId, teamId: activeTeamId };
  }

  const memberships = await db.query.member.findMany({
    where: eq(member.userId, userId),
    with: { organization: true },
    orderBy: asc(member.createdAt),
  });

  if (memberships.length === 0) {
    const orgId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const slug = `personal-${userId.slice(0, 8)}`;

    await db.insert(organization).values({
      id: orgId,
      name: "Personal Workspace",
      slug,
      createdAt: new Date(),
      metadata: JSON.stringify({ kind: "personal" }),
    });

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
