/**
 * SessionStateLog — "the DO, as an interface" (port-catalog.md §3).
 *
 * A tenant-scoped append-only event log + status + prompt queue. The Durable
 * Object and the in-memory Fake share this contract, so the same conformance
 * test runs against both.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md
 * Invariants: provider-neutral, DI-only, top-level import type.
 */

export interface SessionEvent {
  /** Monotonically increasing sequence number; assigned by append, not the caller. */
  seq?: number;
  /** Event type discriminator (e.g. "session.created", "agent.message"). */
  type: string;
  /** Opaque payload. MUST be readonly — consumers never mutate. */
  data: Readonly<Record<string, unknown>>;
}

export type SessionStatus =
  | "active"
  | "spawning"
  | "running"
  | "stopped"
  | "failed";

export interface SessionStateLog {
  /** Adapter label — "memory", "do-sqlite", "pg-pubsub"; never a model/provider default. */
  readonly name: string;

  /**
   * Append an event to the tenant's log. The `seq` field on the stored event
   * is assigned by this method and returned as the cursor.
   */
  append(tenantId: string, event: SessionEvent): Promise<number>;

  /**
   * Return stored events whose seq > cursor, in append order.
   * Pass -1 to read the full log.
   * Returns an empty array when cursor exceeds the highest seq.
   */
  readSince(
    tenantId: string,
    cursor: number,
  ): Promise<Array<SessionEvent & { seq: number }>>;

  /** Enqueue a prompt string for the tenant's FIFO. */
  enqueue(tenantId: string, prompt: string): Promise<void>;

  /** Overwrite the tenant's session status. */
  updateStatus(tenantId: string, status: SessionStatus): Promise<void>;

  /** Current session status. Defaults to "active" when no explicit status has been set. */
  status(tenantId: string): Promise<SessionStatus>;

  /** Number of queued prompts. */
  queueDepth(tenantId: string): Promise<number>;
}
