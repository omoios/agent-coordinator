/**
 * MemoryMetering — in-memory Metering adapter for tests and the all-Fakes
 * walking skeleton (port-catalog.md §3, cross-cutting).
 *
 * - Usage is per (tenantId, dimension) in a Map<string, number>.
 * - `meter()` with a non-null idempotencyKey de-dupes on retry.
 * - `checkQuota()` honours the DI-constructed per-dimension quotas.
 * - Dimensions with no configured limit (or limit ≤ 0) are always allowed.
 *
 * FAULT PHILOSOPHY:
 *   Non-positive qty is silently ignored (no-op / notify).
 *   All other inputs produce deterministic results — no silent corruption.
 */

import type { Metering, QuotaDecision } from "./metering";

export interface MemoryMeteringOpts {
  /**
   * Per-dimension quota limits (dimension → limit).
   * A limit ≤ 0 is treated as unlimited (omitted).
   */
  quotas?: Record<string, number>;
}

export class MemoryMetering implements Metering {
  readonly name = "memory";

  /** Key = `${tenantId}:${dimension}`, value = accumulated count. */
  readonly #usage = new Map<string, number>();

  /** De-dupe set for idempotency keys, scoped per tenant (tenantId + "\0" + idempotencyKey). */
  readonly #idempotencyKeys = new Set<string>();

  /** Per-dimension quota limits (dimension → limit). */
  readonly #quotas: ReadonlyMap<string, number>;

  constructor(opts?: MemoryMeteringOpts) {
    this.#quotas = new Map(
      Object.entries(opts?.quotas ?? {}).filter(([_, v]) => v > 0),
    );
  }

  async meter(
    tenantId: string,
    dimension: string,
    qty: number,
    idempotencyKey?: string,
  ): Promise<void> {
    // Non-positive qty is a no-op (fault: silent no-op / notify).
    if (qty <= 0) return;
    if (!Number.isFinite(qty)) return;

    if (idempotencyKey != null) {
      const dedupKey = `${tenantId}\0${idempotencyKey}`;
      if (this.#idempotencyKeys.has(dedupKey)) return; // de-dup
      this.#idempotencyKeys.add(dedupKey);
    }

    const key = `${tenantId}:${dimension}`;
    const current = this.#usage.get(key) ?? 0;
    this.#usage.set(key, current + qty);
  }

  async usage(tenantId: string, dimension: string): Promise<number> {
    return this.#usage.get(`${tenantId}:${dimension}`) ?? 0;
  }

  async checkQuota(
    tenantId: string,
    dimension: string,
  ): Promise<QuotaDecision> {
    const limit = this.#quotas.get(dimension);

    // No configured limit → always allow (unlimited).
    if (limit == null) return { allow: true };

    const used = await this.usage(tenantId, dimension);
    if (used >= limit) {
      return { allow: false, dimension, limit, used };
    }
    return { allow: true };
  }
}
