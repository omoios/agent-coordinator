import { and, eq, notInArray, sql } from "drizzle-orm";
import { apiKeyPolicy, agentRuns } from "../db/pg/schema";
import type { PgDatabase } from "../db/pg/client";
import {
  normalizeRestrictions,
  normalizeLimits,
  type ApiKeyRestrictions,
  type ApiKeyLimits,
} from "./api-key-restrictions";

/**
 * Per-API-key governance policy, read from / written to Postgres
 * (`api_key_policy`). The apikey IDENTITY lives in D1 (Better Auth); this is its
 * POLICY, kept beside `agent_runs` so the spawn gate enforces against one store.
 * A missing row == unrestricted/uncapped (preserves pre-policy key behaviour).
 *
 * The JSON shapes are the canonical `ApiKeyRestrictions` / `ApiKeyLimits` from
 * api-key-restrictions.ts — the same definitions the validator/normalizer and
 * the spawn-gate enforcement use.
 */
export interface KeyPolicy {
  apiKeyId: string;
  tenantId: string;
  restrictions: ApiKeyRestrictions;
  limits: ApiKeyLimits;
}

/** Run statuses that are NOT active (terminal flush reasons in agent_runs). */
const TERMINAL_RUN_STATUSES = ["completed", "failed", "stopped", "deleted"];

export interface ApiKeyPolicyRepo {
  /**
   * Load a key's policy, tenant-scoped (fail-closed: a row whose tenant_id does
   * not match resolves to null, same as "no policy"). Returns null when there is
   * no row — callers MUST treat null as unrestricted/uncapped.
   */
  load(apiKeyId: string, tenantId: string): Promise<KeyPolicy | null>;
  /**
   * Upsert a key's policy on (api_key_id). Inputs are normalized before persist.
   * Pass `null` for a dimension to clear it (== unrestricted/uncapped).
   */
  upsert(input: {
    apiKeyId: string;
    tenantId: string;
    restrictions?: ApiKeyRestrictions | Record<string, unknown> | null;
    limits?: ApiKeyLimits | Record<string, unknown> | null;
  }): Promise<void>;
  /** Drop a key's policy (e.g. on key revocation). Idempotent. */
  remove(apiKeyId: string): Promise<void>;
  /**
   * Count this key's currently-active (non-terminal) runs for the tenant.
   * INERT until `agent_runs` holds in-flight rows — it is flushed on terminal
   * transitions only, so today this returns 0 and any concurrency cap passes.
   */
  countActiveRuns(apiKeyId: string, tenantId: string): Promise<number>;
}

export function createApiKeyPolicyRepo(db: PgDatabase): ApiKeyPolicyRepo {
  return {
    async load(apiKeyId, tenantId) {
      const row = await db.query.apiKeyPolicy.findFirst({
        where: and(
          eq(apiKeyPolicy.apiKeyId, apiKeyId),
          eq(apiKeyPolicy.tenantId, tenantId),
        ),
      });
      if (!row) return null;
      return {
        apiKeyId: row.apiKeyId,
        tenantId: row.tenantId,
        restrictions: normalizeRestrictions(
          (row.restrictions as Record<string, unknown> | null) ?? undefined,
        ),
        limits: normalizeLimits(
          (row.limits as Record<string, unknown> | null) ?? undefined,
        ),
      };
    },

    async upsert(input) {
      const restrictions = input.restrictions
        ? normalizeRestrictions(input.restrictions as Record<string, unknown>)
        : null;
      const limits = input.limits
        ? normalizeLimits(input.limits as Record<string, unknown>)
        : null;
      await db
        .insert(apiKeyPolicy)
        .values({
          apiKeyId: input.apiKeyId,
          tenantId: input.tenantId,
          restrictions,
          limits,
        })
        .onConflictDoUpdate({
          target: apiKeyPolicy.apiKeyId,
          set: {
            tenantId: input.tenantId,
            restrictions,
            limits,
            updatedAt: sql`now()`,
          },
        });
    },

    async remove(apiKeyId) {
      await db.delete(apiKeyPolicy).where(eq(apiKeyPolicy.apiKeyId, apiKeyId));
    },

    async countActiveRuns(apiKeyId, tenantId) {
      const rows = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(agentRuns)
        .where(
          and(
            eq(agentRuns.apiKeyId, apiKeyId),
            eq(agentRuns.tenantId, tenantId),
            notInArray(agentRuns.status, TERMINAL_RUN_STATUSES),
          ),
        );
      return Number(rows[0]?.n ?? 0);
    },
  };
}
