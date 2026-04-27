import { eq, and } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { sessionIndex } from "../db/app-schema";
import type { AppContext } from "./resolve-context";
import type { Schema } from "../db/schema";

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
