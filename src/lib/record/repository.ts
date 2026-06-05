/**
 * Record + Repository — generic data-access port for tenant-scoped record storage.
 *
 * Implementations (memory, D1, Postgres, etc.) provide get, put, query, and
 * transaction.  Every operation is TENANT-SCOPED via `tenantId` — an implementation
 * MUST NEVER return or mutate records belonging to a different tenant.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md §3
 */

export interface RecordBase {
  id: string;
  tenantId: string;
}

export interface Repository<T extends RecordBase> {
  /** Provider name (e.g. "memory", "d1", "pg"). */
  readonly name: string;

  /** Fetch a single record by tenant+id, or null when not found. */
  get(tenantId: string, id: string): Promise<T | null>;

  /** Upsert a record. Replaces any existing record with the same (tenantId, id). */
  put(record: T): Promise<void>;

  /**
   * Return every record for `tenantId` that satisfies `filter`.
   * The implementation MUST only evaluate `filter` against records of the
   * matching tenant — a naive full-scan that leaks tenant boundaries is a bug.
   */
  query(tenantId: string, filter: (r: T) => boolean): Promise<T[]>;

  /**
   * Run `fn` inside an isolated transaction.  If `fn` throws, the store is
   * rolled back to its state before the transaction started.  Nested
   * transactions are NOT required (a single-shot implementation MAY throw).
   */
  transaction<R>(fn: () => Promise<R>): Promise<R>;
}
