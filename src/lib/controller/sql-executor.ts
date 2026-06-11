/**
 * SqlExecutor — the minimal SQL surface SqlEventSink needs.
 *
 * Extracted from sqlite-event-sink.ts so callers that need only the interface
 * (e.g. the SessionDO building a DO-specific adapter) don't import the
 * concrete adapter, keeping the composition-root guard happy.
 *
 * Runtime-agnostic duck-type: CF DO ctx.storage.sql, Node better-sqlite3,
 * Bun sqlite, and an in-memory fake all satisfy it.
 */
export interface SqlExecutor {
  /** Run a statement that returns no rows (INSERT, CREATE, …). */
  exec(sql: string, ...params: unknown[]): void;

  /** Run a query and return typed rows. */
  query<T>(sql: string, ...params: unknown[]): T[];
}
