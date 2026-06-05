/**
 * MemoryRepository — in-memory implementation of Repository for tests and
 * single-process use.  Records are stored in a Map keyed by `${tenantId}\0${id}`
 * so that get/query are naturally tenant-scoped and independent stores never
 * collide.
 *
 * Transactions use snapshot/rollback: before `fn` runs, a shallow copy of the
 * current entries is captured; if `fn` throws, the Map is restored from that
 * copy.  Nesting is not specially handled — there are no savepoints, so a nested
 * `transaction()` captures its own independent snapshot (single-level semantics).
 */

import type { RecordBase, Repository } from "./repository";

const KEY_SEP = "\0";

export class MemoryRepository<T extends RecordBase> implements Repository<T> {
  readonly name = "memory";

  readonly #store = new Map<string, T>();

  async get(tenantId: string, id: string): Promise<T | null> {
    return this.#store.get(`${tenantId}${KEY_SEP}${id}`) ?? null;
  }

  async put(record: T): Promise<void> {
    this.#store.set(`${record.tenantId}${KEY_SEP}${record.id}`, record);
  }

  async query(
    tenantId: string,
    filter: (r: T) => boolean,
  ): Promise<T[]> {
    const prefix = `${tenantId}${KEY_SEP}`;
    const results: T[] = [];
    for (const [k, v] of this.#store) {
      if (!k.startsWith(prefix)) continue;
      if (filter(v)) results.push(v);
    }
    return results;
  }

  async transaction<R>(fn: () => Promise<R>): Promise<R> {
    const snapshot = new Map(this.#store);
    try {
      return await fn();
    } catch (e) {
      // Roll back: restore every entry that existed before fn.
      // Entries created during fn are gone because snapshot does not hold them.
      this.#store.clear();
      for (const [k, v] of snapshot) {
        this.#store.set(k, v);
      }
      throw e;
    }
  }

  // -----------------------------------------------------------------------
  // Test helpers
  // -----------------------------------------------------------------------

  /** Expose raw entry count for test assertions. */
  get size(): number {
    return this.#store.size;
  }
}
