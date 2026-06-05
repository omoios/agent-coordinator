/**
 * EventSink + PgEventSink + MemoryEventSink — ingestion-time event log
 * (decoupled-architecture.md §8).
 *
 * The controller appends each normalized AgentEvent to the sink before
 * forwarding to the client. The sink is the single-source-of-truth for
 * the event timeline; readers reconstruct ordering via `ORDER BY seq`.
 *
 * PgEventSink uses ON CONFLICT (run_id, seq) DO NOTHING for idempotent
 * re-append — the M0 UNIQUE index guarantees exactly one copy per seq.
 *
 * Spec: docs/design/sandboxes-and-snapshots/decoupled-architecture.md
 * Invariants: .opencode/rules/ provider-neutral, DI-only, top-level import type.
 */

import { eq, sql } from "drizzle-orm";
import { agentRunEvents } from "../../db/agent-runs-schema";
import type { PgDatabase } from "../../db/pg/client";
import type { AgentEvent } from "../agent/coding-agent";

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface EventSink {
  /**
   * Persist one agent event for the given run (tenant-scoped).
   * Idempotent on (runId, seq) — a duplicate call is a no-op.
   */
  append(runId: string, tenantId: string, event: AgentEvent): Promise<void>;

  /**
   * Return the highest persisted seq for a run, or -1 when the run has no
   * events yet. Used by the controller to resume the event pump after a
   * restart without re-emitting everything.
   */
  resumeFrom(runId: string): Promise<number>;
}

// ---------------------------------------------------------------------------
// Postgres implementation (DI drizzle handle)
// ---------------------------------------------------------------------------

export class PgEventSink implements EventSink {
  readonly #db: PgDatabase;

  constructor(db: PgDatabase) {
    this.#db = db;
  }

  async append(
    runId: string,
    tenantId: string,
    event: AgentEvent,
  ): Promise<void> {
    await this.#db
      .insert(agentRunEvents)
      .values({
        runId,
        tenantId,
        type: event.kind,
        data: JSON.stringify(event.payload),
        seq: event.seq,
      })
      .onConflictDoNothing({
        target: [agentRunEvents.runId, agentRunEvents.seq],
      });
  }

  async resumeFrom(runId: string): Promise<number> {
    const rows = await this.#db
      .select({ maxSeq: sql<number>`max(${agentRunEvents.seq})` })
      .from(agentRunEvents)
      .where(eq(agentRunEvents.runId, runId))
      .limit(1);

    const maxSeq = rows[0]?.maxSeq;
    return maxSeq !== null && maxSeq !== undefined ? maxSeq : -1;
  }
}

// ---------------------------------------------------------------------------
// In-memory implementation (for tests)
// ---------------------------------------------------------------------------

export class MemoryEventSink implements EventSink {
  readonly #events = new Map<string, AgentEvent[]>();

  async append(
    runId: string,
    _tenantId: string,
    event: AgentEvent,
  ): Promise<void> {
    let list = this.#events.get(runId);
    if (!list) {
      list = [];
      this.#events.set(runId, list);
    }
    // Dedup by seq — idempotent append.
    if (!list.some((e) => e.seq === event.seq)) {
      list.push(event);
    }
  }

  async resumeFrom(runId: string): Promise<number> {
    const list = this.#events.get(runId);
    if (!list || list.length === 0) return -1;
    return Math.max(...list.map((e) => e.seq));
  }

  /** Test helper: snapshot all events for a run (sorted by seq). */
  eventsFor(runId: string): readonly AgentEvent[] {
    const list = this.#events.get(runId);
    if (!list) return [];
    return [...list].sort((a, b) => a.seq - b.seq);
  }
}
