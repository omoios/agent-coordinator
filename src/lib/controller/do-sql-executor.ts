import type { SqlExecutor } from "./sql-executor";

/**
 * Adapt a Cloudflare Durable Object's SqlStorage to the SqlExecutor port.
 *
 * Functional composition, à la Drizzle's `drizzle(client)`: inject the
 * connection — the DO's `ctx.storage.sql` — once and get back a configured
 * SqlExecutor to hand to any consumer (SqlEventSink today; DoSqliteSessionState
 * next). The port is the contract; this is the single CF-specific adapter for
 * it, so swapping the SQL backend means writing another factory, never
 * touching the consumers (DIP + open/closed).
 *
 * SqlStorage is an ambient Workers global, so no import is needed for the type.
 */
export function createDoSqlExecutor(sql: SqlStorage): SqlExecutor {
  return {
    exec(statement: string, ...params: unknown[]): void {
      sql.exec(statement, ...params);
    },
    query<T>(statement: string, ...params: unknown[]): T[] {
      // CF SqlStorage.exec returns a SqlStorageCursor for SELECT statements;
      // toArray() materializes Record<string, SqlStorageValue>[]. The cast is
      // the documented library boundary — the projected columns match T.
      return sql.exec(statement, ...params).toArray() as unknown as T[];
    },
  };
}
