/**
 * Metering — "abstract any usage meter / quota store" (port-catalog.md §3).
 *
 * A dimension is a countable resource (e.g. "compute_seconds", "llm_tokens",
 * "sandbox_minutes"). meter() increments an accumulator; usage() reads it;
 * checkQuota() compares usage against the dimension's quota limit.
 *
 * FAULT PHILOSOPHY (port-catalog.md §7):
 *   Every hostile input MUST REJECT with a typed Error or be a clear
 *   no-op/notify — NEVER silently corrupt or crash.
 *
 * Adapters: MemoryMetering, D1Metering, PostgresMetering.
 */

export type QuotaDecision =
  | { allow: true }
  | { allow: false; dimension: string; limit: number; used: number };

export interface Metering {
  /** Adapter label — "memory" | "d1" | "postgres"; provider-neutral. */
  readonly name: string;

  /**
   * Record `qty` units consumed for (tenant, dimension).
   *
   * A repeated call with the same `idempotencyKey` MUST be a no-op
   * (at-least-once caller retry protection). When `idempotencyKey` is
   * omitted, every call counts (the default for once-only callers).
   */
  meter(
    tenantId: string,
    dimension: string,
    qty: number,
    idempotencyKey?: string,
  ): Promise<void>;

  /** Return the cumulative metered usage for (tenant, dimension). */
  usage(tenantId: string, dimension: string): Promise<number>;

  /**
   * Return `{ allow: true }` when usage is strictly below the quota limit,
   * or `{ allow: false, dimension, limit, used }` when usage >= limit.
   *
   * Dimensions without a configured limit are treated as unlimited → allow:true.
   */
  checkQuota(
    tenantId: string,
    dimension: string,
  ): Promise<QuotaDecision>;
}
