import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Schema } from "../db/schema";
import { auditLog } from "../db/app-schema";

export type AuditEvent = {
  organizationId: string;
  userId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: string;
};

export function createAuditLogger(db: DrizzleD1Database<Schema>) {
  return {
    async log(event: AuditEvent): Promise<void> {
      await db.insert(auditLog).values({
        id: crypto.randomUUID(),
        organizationId: event.organizationId,
        userId: event.userId,
        action: event.action,
        targetType: event.targetType,
        targetId: event.targetId,
        metadata: event.metadata ?? null,
      });
    },
  };
}
