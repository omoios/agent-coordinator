/**
 * SqlEventSink — EventSink backed by any SQL executor that speaks
 * `exec(sql, ...params)` / `query<T>(sql, ...params)`.
 *
 * This is the **SQLite rung** of the EventSink ladder (architecture-ports.md §3):
 * the cheapest persistent slot between MemoryEventSink and PgEventSink.
 * Runtime-agnostic via the SqlExecutor duck-type — DO ctx.storage.sql,
 * Node better-sqlite3, Bun sqlite, and an in-memory fake all implement it.
 *
 * Idempotency: INSERT OR IGNORE on (run_id, seq) — duplicate appends are
 * no-ops exactly like the Postgres adapter's ON CONFLICT DO NOTHING.
 *
 * Spec: docs/design/sandboxes-and-snapshots/architecture-ports.md
 * Invariants (.opencode/rules/): provider-neutral, DI-only, top-level import type.
 */

import type { AgentEvent } from "../agent/coding-agent";
import type { EventSink } from "./event-sink";

// ---------------------------------------------------------------------------
// Port — the shape any SQL backend must satisfy
// ---------------------------------------------------------------------------

export interface SqlExecutor {
  /** Run a statement that returns no rows (INSERT, CREATE, …). */
  exec(sql: string, ...params: unknown[]): void;

  /** Run a query and return typed rows. */
  query<T>(sql: string, ...params: unknown[]): T[];
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

export class SqlEventSink implements EventSink {
  readonly #db: SqlExecutor;
  readonly #table: string;

  constructor(db: SqlExecutor, opts?: { table?: string }) {
    this.#db = db;
    this.#table = opts?.table ?? "agent_run_events";
  }

  async append(
    runId: string,
    tenantId: string,
    event: AgentEvent,
  ): Promise<void> {
    this.#db.exec(
      `INSERT OR IGNORE INTO ${this.#table} (run_id, tenant_id, type, data, seq) VALUES (?, ?, ?, ?, ?)`,
      runId,
      tenantId,
      event.kind,
      JSON.stringify(event.payload),
      event.seq,
    );
  }

  async resumeFrom(runId: string): Promise<number> {
    const rows = this.#db.query<{ maxSeq: number | null }>(
      `SELECT max(seq) as maxSeq FROM ${this.#table} WHERE run_id = ?`,
      runId,
    );

    const maxSeq = rows[0]?.maxSeq;
    return maxSeq != null ? maxSeq : -1;
  }
}
