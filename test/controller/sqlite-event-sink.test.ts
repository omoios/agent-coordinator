/**
 * Tests for SqlEventSink — the SQLite rung of the EventSink ladder.
 *
 * Uses a tiny in-memory FakeSqlExecutor that understands the exact SQL
 * shapes the real adapter emits, so the test is zero-config and runs
 * in milliseconds alongside the rest of the unit suite.
 *
 * Spec: docs/design/sandboxes-and-snapshots/architecture-ports.md §3
 */

import { describe, it, expect } from "vitest";
import { SqlEventSink } from "../../src/lib/controller/sqlite-event-sink";
import type { SqlExecutor } from "../../src/lib/controller/sqlite-event-sink";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";

// ---------------------------------------------------------------------------
// FakeSqlExecutor — in-memory Map<compositeKey, row> that parses the two SQL
// shapes SqlEventSink emits: INSERT OR IGNORE and SELECT max(seq).
// No `any` — rows are `unknown` until shaped by `query<T>`.
// ---------------------------------------------------------------------------

class FakeSqlExecutor implements SqlExecutor {
  /** Composite key: `${runId}::${seq}` */
  readonly #rows = new Map<string, unknown>();

  exec(sql: string, ...params: unknown[]): void {
    if (sql.includes("INSERT OR IGNORE")) {
      const runId = params[0] as string;
      const tenantId = params[1] as string;
      const type = params[2] as string;
      const data = params[3] as string;
      const seq = params[4] as number;
      const key = `${runId}::${seq}`;
      // Idempotent on (runId, seq) — first write wins.
      if (!this.#rows.has(key)) {
        this.#rows.set(key, { runId, tenantId, type, data, seq });
      }
      return;
    }
    throw new Error(`FakeSqlExecutor: unsupported exec SQL`);
  }

  query<T>(sql: string, ...params: unknown[]): T[] {
    if (sql.includes("SELECT max(seq)")) {
      const runId = params[0] as string;
      const prefix = `${runId}::`;
      let maxSeq: number | null = null;
      for (const key of this.#rows.keys()) {
        if (key.startsWith(prefix)) {
          const [, seqStr] = key.split("::");
          const seq = Number(seqStr);
          if (maxSeq === null || seq > maxSeq) maxSeq = seq;
        }
      }
      return [{ maxSeq }] as unknown as T[];
    }
    throw new Error(`FakeSqlExecutor: unsupported query SQL`);
  }

  /** Test helper: how many rows match an optional runId filter. */
  rowCount(runId?: string): number {
    if (runId === undefined) return this.#rows.size;
    const prefix = `${runId}::`;
    let count = 0;
    for (const key of this.#rows.keys()) {
      if (key.startsWith(prefix)) count++;
    }
    return count;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEvent(overrides?: Partial<AgentEvent>): AgentEvent {
  return {
    kind: "token",
    messageId: "msg-1",
    seq: 1,
    payload: { text: "hello" },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SqlEventSink", () => {
  it("append persists an event — resumeFrom returns its seq", async () => {
    const db = new FakeSqlExecutor();
    const sink = new SqlEventSink(db);

    await sink.append("run-a", "tenant-1", makeEvent({ seq: 1 }));

    expect(await sink.resumeFrom("run-a")).toBe(1);
    expect(db.rowCount("run-a")).toBe(1);
  });

  it("append is idempotent on same (runId, seq)", async () => {
    const db = new FakeSqlExecutor();
    const sink = new SqlEventSink(db);

    const event = makeEvent({ seq: 42 });
    await sink.append("run-a", "tenant-1", event);
    await sink.append("run-a", "tenant-1", event);

    expect(await sink.resumeFrom("run-a")).toBe(42);
    // Only one row — the second INSERT OR IGNORE was a no-op.
    expect(db.rowCount("run-a")).toBe(1);
  });

  it("resumeFrom returns -1 when the run has no events", async () => {
    const db = new FakeSqlExecutor();
    const sink = new SqlEventSink(db);

    expect(await sink.resumeFrom("run-empty")).toBe(-1);
  });

  it("resumeFrom returns the highest seq among multiple events", async () => {
    const db = new FakeSqlExecutor();
    const sink = new SqlEventSink(db);

    await sink.append("run-a", "t1", makeEvent({ seq: 1 }));
    await sink.append("run-a", "t1", makeEvent({ seq: 5 }));
    await sink.append("run-a", "t1", makeEvent({ seq: 3 }));

    expect(await sink.resumeFrom("run-a")).toBe(5);
    expect(db.rowCount("run-a")).toBe(3);
  });

  it("two runs are isolated — resumeFrom is per-run", async () => {
    const db = new FakeSqlExecutor();
    const sink = new SqlEventSink(db);

    await sink.append("run-a", "t1", makeEvent({ seq: 1 }));
    await sink.append("run-a", "t1", makeEvent({ seq: 2 }));
    await sink.append("run-b", "t2", makeEvent({ seq: 99 }));

    expect(await sink.resumeFrom("run-a")).toBe(2);
    expect(await sink.resumeFrom("run-b")).toBe(99);
    expect(db.rowCount("run-a")).toBe(2);
    expect(db.rowCount("run-b")).toBe(1);
    expect(db.rowCount()).toBe(3); // global count confirms isolation
  });

  it("accepts a custom table name via constructor options", async () => {
    const db = new FakeSqlExecutor();
    // Table name doesn't affect the fake's behavior since it only
    // matches on SQL keywords. This tests constructor plumbing.
    const sink = new SqlEventSink(db, { table: "custom_events" });

    await sink.append("run-a", "t1", makeEvent({ seq: 1 }));

    expect(await sink.resumeFrom("run-a")).toBe(1);
    expect(db.rowCount("run-a")).toBe(1);
  });
});
