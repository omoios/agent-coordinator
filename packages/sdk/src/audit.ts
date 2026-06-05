import type { AgentCoordinator } from "./client.js";

/**
 * A single audit-log row as returned by `GET /api/audit`. Org-scoped and
 * owner-only on the backend; newest-first, capped server-side.
 */
export interface AuditEntry {
  id: string;
  organizationId: string;
  userId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: string | null;
  createdAt: string | null;
  [k: string]: unknown;
}

/** Read-only access to the org audit log. Requires the `audit:read` scope. */
export class AuditResource {
  constructor(private client: AgentCoordinator) {}

  /** List the caller's org audit entries, newest first. */
  async list(): Promise<AuditEntry[]> {
    return this.client._call<AuditEntry[]>("/api/audit");
  }
}
