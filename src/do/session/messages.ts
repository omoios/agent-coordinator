// Message + artifact table data-access — extracted from session-do.ts (slice D4).
//
// These are the pure-SQLite read/write helpers for the DO's `messages`,
// `artifacts`, and `events` tables. They take the DO's `SqlStorage` and do no
// dispatch, broadcast, or HTTP work — that orchestration (and the FIFO
// `processMessageQueue` dispatcher, which IS the single-actor coordination core)
// stays on the DO. The DO's HTTP handlers wrap the SELECT helpers in a Response;
// its lifecycle code calls the INSERT/UPDATE/DELETE helpers directly.
import type { ProcessingMessage } from "../session-do";

/** Hard cap on retained messages — older rows are trimmed on each enqueue. */
const MAX_MESSAGES = 1000;

const MESSAGE_COLUMNS =
  "id, author_id, content, status, started_at, error_message, created_at";

export function selectMessages(sql: SqlStorage): Record<string, SqlStorageValue>[] {
  return [
    ...sql.exec(`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY created_at ASC`),
  ];
}

export function selectMessage(
  sql: SqlStorage,
  id: string,
): Record<string, SqlStorageValue> | undefined {
  return [...sql.exec(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`, id)][0];
}

export function selectArtifacts(sql: SqlStorage): Record<string, SqlStorageValue>[] {
  return [
    ...sql.exec(
      "SELECT id, type, url, metadata, created_at FROM artifacts ORDER BY created_at ASC",
    ),
  ];
}

export interface MessageEventRow {
  id: string;
  type: string;
  data: unknown;
  created_at: number;
}

export function selectMessageEvents(sql: SqlStorage, messageId: string): MessageEventRow[] {
  const rows = [
    ...sql.exec(
      "SELECT id, type, data, created_at FROM events WHERE message_id = ? ORDER BY created_at ASC, rowid ASC",
      messageId,
    ),
  ];
  return rows.map((r) => ({
    id: String(r.id),
    type: String(r.type),
    data: r.data ? JSON.parse(String(r.data)) : null,
    created_at: Number(r.created_at),
  }));
}

export function insertEvent(sql: SqlStorage, event: Record<string, unknown>): void {
  const id = crypto.randomUUID();
  const eventType = String(event.type || "unknown");
  const messageId = event.messageId as string | null;
  // ackId is set on critical events in processSandboxEvent; null otherwise.
  // OR IGNORE + the partial-unique events_ack_id_uidx index dedups a re-sent
  // critical event (same ackId) to a single persisted row. Non-critical events
  // (ack_id NULL) are never constrained, so they always persist.
  const ackId = (event.ackId as string | undefined) ?? null;

  sql.exec(
    "INSERT OR IGNORE INTO events (id, type, data, message_id, ack_id) VALUES (?, ?, ?, ?, ?)",
    id,
    eventType,
    JSON.stringify(event),
    messageId,
    ackId,
  );
}

export function insertMessage(
  sql: SqlStorage,
  id: string,
  authorId: string,
  content: string,
): void {
  sql.exec(
    "INSERT INTO messages (id, author_id, content) VALUES (?, ?, ?)",
    id,
    authorId,
    content,
  );
}

export function getProcessingMessage(sql: SqlStorage): ProcessingMessage | null {
  const rows = [
    ...sql.exec(
      "SELECT id, author_id, started_at FROM messages WHERE status = 'processing' LIMIT 1",
    ),
  ];
  if (rows.length === 0) return null;

  const row = rows[0];
  return {
    id: String(row.id),
    author_id: String(row.author_id),
    started_at: Number(row.started_at),
  };
}

export function markMessageFailed(sql: SqlStorage, id: string, errorMessage: string): void {
  sql.exec(
    "UPDATE messages SET status = 'failed', error_message = ? WHERE id = ?",
    errorMessage,
    id,
  );
}

/** Mark the in-flight (processing) message completed. The FIFO drain that follows
 * is the DO's job — this helper only mutates the row. */
export function markProcessingCompleted(sql: SqlStorage): void {
  sql.exec(
    "UPDATE messages SET status = 'completed', completed_at = unixepoch('subsecond') WHERE status = 'processing'",
  );
}

export function countPendingMessages(sql: SqlStorage): number {
  const row = [
    ...sql.exec("SELECT COUNT(*) as cnt FROM messages WHERE status = 'pending'"),
  ][0];
  return row ? Number(row.cnt) : 0;
}

/** Trim the message log to MAX_MESSAGES (newest kept) and drop ws-client mappings
 * older than 24h. Both are best-effort housekeeping run on each enqueue. */
export function cleanupOldMessages(sql: SqlStorage): void {
  sql.exec(
    `
      DELETE FROM messages WHERE id NOT IN (
        SELECT id FROM messages ORDER BY created_at DESC LIMIT ?
      )
    `,
    MAX_MESSAGES,
  );

  const staleThreshold = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);
  sql.exec("DELETE FROM ws_client_mapping WHERE created_at < ?", staleThreshold);
}
