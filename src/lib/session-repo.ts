import { eq, and } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { sessionIndex } from "../db/app-schema";
import type { AppContext } from "./resolve-context";
import type { Schema } from "../db/schema";

/**
 * Session Repository
 *
 * DO Routing Key Format: ${organizationId}:${sessionId}
 *
 * Sessions are owned by the organization active at creation time.
 * The DO ID format enforces tenant isolation - Org A cannot route
 * to Org B's SessionDO by design.
 *
 * All queries are scoped to organizationId for defense in depth.
 */
export function createSessionRepo(db: DrizzleD1Database<Schema>) {
  return {
    async create(ctx: AppContext, input: { title: string }) {
      const id = crypto.randomUUID();
      const [row] = await db
        .insert(sessionIndex)
        .values({
          id,
          organizationId: ctx.organizationId,
          createdByUserId: ctx.userId,
          title: input.title,
        })
        .returning();
      return row;
    },

    async listByOrg(organizationId: string) {
      return db.query.sessionIndex.findMany({
        where: eq(sessionIndex.organizationId, organizationId),
      });
    },

    // Unscoped lookup: returns org info for sandbox routing.
    // SessionDO handles auth internally; this is only used to determine
    // which DO to route the sandbox WebSocket to.
    async getOrgBySessionId(id: string) {
      return db.query.sessionIndex.findFirst({
        where: eq(sessionIndex.id, id),
        columns: { organizationId: true },
      });
    },

    // Org-scoped query: enforces that sessions can only be accessed
    // by the organization that owns them (defense in depth)
    async getById(id: string, organizationId: string) {
      return db.query.sessionIndex.findFirst({
        where: and(
          eq(sessionIndex.id, id),
          eq(sessionIndex.organizationId, organizationId),
        ),
      });
    },

    async updateById(ctx: AppContext, id: string, input: { title?: string; status?: string }) {
      const [row] = await db
        .update(sessionIndex)
        .set(input)
        .where(
          and(
            eq(sessionIndex.id, id),
            eq(sessionIndex.organizationId, ctx.organizationId),
          ),
        )
        .returning();
      return row ?? null;
    },

    async deleteById(ctx: AppContext, id: string): Promise<boolean> {
      const result = await db
        .delete(sessionIndex)
        .where(
          and(
            eq(sessionIndex.id, id),
            eq(sessionIndex.organizationId, ctx.organizationId),
          ),
        )
        .returning();
      return result.length > 0;
    },
  };
}
