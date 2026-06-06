/**
 * DoSqliteSessionState — real SessionStateLog adapter backed by a SqlExecutor
 * port (the DO's SQLite, accessed through the same abstraction SqlEventSink
 * uses). Survives hibernation: the DO wakes with its SQLite intact, the
 * SqlExecutor is re-injected from the memoized this.sqlExecutor, and this
 * adapter reconstructs the session state from the persisted tables.
 *
 * Tables (idempotent CREATE IF NOT EXISTS):
 *   session_state_events(tenant_id, seq, type, data) — the append-only log
 *   session_state_queue(tenant_id, seq, prompt)        — the FIFO prompt queue
 *   session_state_status(tenant_id, status)             — per-tenant session status
 *
 * DIP: depends on SqlExecutor (our port), never on SqlStorage (CF concrete).
 * Swapping the SQL backend = a new factory for SqlExecutor, never touching
 * this adapter or its consumers.
 *
 * Spec: src/lib/session/session-state.ts
 * Invariants: provider-neutral, DI-only, top-level import type.
 */

import type { SessionEvent, SessionStateLog, SessionStatus } from "./session-state";
import type { SqlExecutor } from "../controller/sql-executor";

export class DoSqliteSessionState implements SessionStateLog {
  readonly name = "do-sqlite";

  /** The configured SqlExecutor port (e.g. createDoSqlExecutor(sql)).
   *  Same instance reused by SqlEventSink (S2) and this adapter (S3). */
  private readonly db: SqlExecutor;

  constructor(db: SqlExecutor) {
    this.db = db;
    this.#initTables();
  }

  // ── SessionStateLog ──────────────────────────────────────────────

  async append(tenantId: string, event: SessionEvent): Promise<number> {
    const rows = this.db.query<{ max_seq: number }>(
      "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM session_state_events WHERE tenant_id = ?",
      tenantId,
    );
    const seq = 1 + (rows[0]?.max_seq ?? 0);

    this.db.exec(
      "INSERT INTO session_state_events (tenant_id, seq, type, data) VALUES (?, ?, ?, ?)",
      tenantId,
      seq,
      event.type,
      JSON.stringify(event.data),
    );

    return seq;
  }

  async readSince(
    tenantId: string,
    cursor: number,
  ): Promise<Array<SessionEvent & { seq: number }>> {
    const rows = this.db.query<{ seq: number; type: string; data: string }>(
      "SELECT seq, type, data FROM session_state_events WHERE tenant_id = ? AND seq > ? ORDER BY seq ASC",
      tenantId,
      cursor,
    );

    return rows.map((r) => ({
      seq: r.seq,
      type: r.type,
      data: JSON.parse(r.data) as Readonly<Record<string, unknown>>,
    }));
  }

  async enqueue(tenantId: string, prompt: string): Promise<void> {
    const rows = this.db.query<{ max_seq: number }>(
      "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM session_state_queue WHERE tenant_id = ?",
      tenantId,
    );
    const seq = 1 + (rows[0]?.max_seq ?? 0);

    this.db.exec(
      "INSERT INTO session_state_queue (tenant_id, seq, prompt) VALUES (?, ?, ?)",
      tenantId,
      seq,
      prompt,
    );
  }

  async updateStatus(tenantId: string, status: SessionStatus): Promise<void> {
    this.db.exec(
      "INSERT OR REPLACE INTO session_state_status (tenant_id, status) VALUES (?, ?)",
      tenantId,
      status,
    );
  }

  async status(tenantId: string): Promise<SessionStatus> {
    const rows = this.db.query<{ status: string }>(
      "SELECT status FROM session_state_status WHERE tenant_id = ?",
      tenantId,
    );
    return (rows[0]?.status as SessionStatus) ?? "active";
  }

  async queueDepth(tenantId: string): Promise<number> {
    const rows = this.db.query<{ cnt: number }>(
      "SELECT COUNT(*) AS cnt FROM session_state_queue WHERE tenant_id = ?",
      tenantId,
    );
    return rows[0]?.cnt ?? 0;
  }

  // ── Internal ─────────────────────────────────────────────────────

  #initTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session_state_events (
        tenant_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (tenant_id, seq)
      )
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session_state_queue (
        tenant_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        PRIMARY KEY (tenant_id, seq)
      )
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session_state_status (
        tenant_id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'active'
      )
    `);
  }
}
