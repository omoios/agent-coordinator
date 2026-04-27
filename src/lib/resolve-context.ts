import { eq, asc } from "drizzle-orm";
import { createDb } from "../db/schema";
import { member, organization } from "../db/auth-schema";

export type AppContext = {
  userId: string;
  organizationId: string;
};

export async function resolveContext(
  env: { DB: D1Database },
  userId: string,
  activeOrganizationId?: string | null,
): Promise<AppContext> {
  const db = createDb(env.DB);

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

    return { userId, organizationId: orgId };
  }

  // If session specifies an active organization, it MUST be valid (fail closed)
  if (activeOrganizationId != null) {
    const activeMembership = memberships.find(
      (m) => m.organizationId === activeOrganizationId && m.organization,
    );
    if (!activeMembership) {
      throw new Error("Active organization not found or membership revoked");
    }
    return { userId, organizationId: activeMembership.organizationId };
  }

  // No active org specified — fall back to earliest membership (deterministic via createdAt orderBy)
  const defaultMembership = memberships.find((m) => m.organization);
  if (!defaultMembership) {
    throw new Error("User has no valid organization memberships");
  }

  return { userId, organizationId: defaultMembership.organizationId };
}
