/**
 * MemorySessionState — in-memory SessionStateLog for tests and the walking skeleton.
 *
 * No external dependencies; all state lives in Maps keyed by tenantId.
 * Every async method is synchronous under the hood (no I/O, no locks) —
 * the async signature matches the port contract.
 *
 * FAULT PHILOSOPHY (port-catalog.md §7): every hostile input must REJECT with a
 * typed Error OR be a clear no-op/notify — never silently corrupt or crash.
 * An unknown tenantId is a no-op (returns defaults / empty structures).
 */

import type { SessionEvent, SessionStateLog, SessionStatus } from "./session-state";

export class MemorySessionState implements SessionStateLog {
  readonly name = "memory";

  /** Per-tenant ordered event log (seq ∈ [1, ∞)). */
  readonly #events = new Map<string, Array<SessionEvent & { seq: number }>>();

  /** Per-tenant cursor counter. */
  readonly #seq = new Map<string, number>();

  /** Per-tenant FIFO prompt queue. */
  readonly #queue = new Map<string, string[]>();

  /** Per-tenant session status. */
  readonly #status = new Map<string, SessionStatus>();

  // ── SessionStateLog ──────────────────────────────────────────

  async append(tenantId: string, event: SessionEvent): Promise<number> {
    const cursor = (this.#seq.get(tenantId) ?? 0) + 1;
    this.#seq.set(tenantId, cursor);

    const stored: SessionEvent & { seq: number } = { ...event, seq: cursor };

    let list = this.#events.get(tenantId);
    if (!list) {
      list = [];
      this.#events.set(tenantId, list);
    }
    list.push(stored);

    return cursor;
  }

  async readSince(
    tenantId: string,
    cursor: number,
  ): Promise<Array<SessionEvent & { seq: number }>> {
    const list = this.#events.get(tenantId);
    if (!list) return [];
    return list.filter((e) => e.seq > cursor);
  }

  async enqueue(tenantId: string, prompt: string): Promise<void> {
    let q = this.#queue.get(tenantId);
    if (!q) {
      q = [];
      this.#queue.set(tenantId, q);
    }
    q.push(prompt);
  }

  async updateStatus(tenantId: string, status: SessionStatus): Promise<void> {
    this.#status.set(tenantId, status);
  }

  async status(tenantId: string): Promise<SessionStatus> {
    return this.#status.get(tenantId) ?? "active";
  }

  async queueDepth(tenantId: string): Promise<number> {
    return this.#queue.get(tenantId)?.length ?? 0;
  }
}
