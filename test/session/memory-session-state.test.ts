/**
 * MemorySessionState contract tests.
 *
 * Every append → readSince round-trip, status lifecycle, and queue operation
 * is exercised here. The same test shape will run against the Durable Object
 * adapter once it exists.
 *
 * FAULT PHILOSOPHY (port-catalog.md §7): unknown tenantId is a no-op (returns
 * defaults / empty structures) — never silently corrupt or crash.
 */

import { describe, it, expect } from "vitest";
import { MemorySessionState } from "../../src/lib/session/memory-session-state";
import type { SessionEvent, SessionStateLog } from "../../src/lib/session/session-state";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TENANT = "test-tenant";

function fresh(): MemorySessionState {
  return new MemorySessionState();
}

// ---------------------------------------------------------------------------
// append — cursor assignment & data preservation
// ---------------------------------------------------------------------------

describe("append", () => {
  it("assigns increasing cursors", async () => {
    const s = fresh();
    const ev1: SessionEvent = { type: "a", data: {} };
    const ev2: SessionEvent = { type: "b", data: {} };

    const c1 = await s.append(TENANT, ev1);
    const c2 = await s.append(TENANT, ev2);

    expect(c1).toBe(1);
    expect(c2).toBe(2);
    expect(c2).toBeGreaterThan(c1);
  });

  it("preserves type and data from the original event", async () => {
    const s = fresh();
    const cursor = await s.append(TENANT, {
      type: "session.created",
      data: { foo: "bar", count: 42 },
    });

    const events = await s.readSince(TENANT, -1);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("session.created");
    expect(events[0].data).toEqual({ foo: "bar", count: 42 });
    expect(events[0].seq).toBe(cursor);
  });

  it("tenants have independent cursor sequences", async () => {
    const s = fresh();

    const c1 = await s.append(TENANT, { type: "a", data: {} });
    const c2 = await s.append("other-tenant", { type: "b", data: {} });

    // Both tenants start at 1
    expect(c1).toBe(1);
    expect(c2).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// readSince — cursor-based pagination
// ---------------------------------------------------------------------------

describe("readSince", () => {
  it("returns only events with seq > cursor", async () => {
    const s = fresh();
    await s.append(TENANT, { type: "e1", data: {} });
    await s.append(TENANT, { type: "e2", data: {} });
    await s.append(TENANT, { type: "e3", data: {} });

    const events = await s.readSince(TENANT, 1);
    expect(events).toHaveLength(2);
    expect(events[0].seq).toBe(2);
    expect(events[1].seq).toBe(3);
  });

  it("cursor gap tolerance — readSince(99) on 3 events => []", async () => {
    const s = fresh();
    await s.append(TENANT, { type: "e1", data: {} });
    await s.append(TENANT, { type: "e2", data: {} });
    await s.append(TENANT, { type: "e3", data: {} });

    const events = await s.readSince(TENANT, 99);
    expect(events).toHaveLength(0);
  });

  it("readSince(-1) returns all events", async () => {
    const s = fresh();
    await s.append(TENANT, { type: "e1", data: {} });
    await s.append(TENANT, { type: "e2", data: {} });
    await s.append(TENANT, { type: "e3", data: {} });

    const events = await s.readSince(TENANT, -1);
    expect(events).toHaveLength(3);
  });

  it("returns empty for an unknown tenant", async () => {
    const s = fresh();
    const events = await s.readSince("unknown-tenant", -1);
    expect(events).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// enqueue / queueDepth — FIFO prompt queue
// ---------------------------------------------------------------------------

describe("enqueue / queueDepth", () => {
  it("enqueue grows queueDepth", async () => {
    const s = fresh();
    expect(await s.queueDepth(TENANT)).toBe(0);

    await s.enqueue(TENANT, "prompt1");
    expect(await s.queueDepth(TENANT)).toBe(1);

    await s.enqueue(TENANT, "prompt2");
    expect(await s.queueDepth(TENANT)).toBe(2);
  });

  it("queueDepth defaults to 0 for unknown tenant", async () => {
    const s = fresh();
    expect(await s.queueDepth("never-seen")).toBe(0);
  });

  it("tenants have independent queues", async () => {
    const s = fresh();
    await s.enqueue(TENANT, "a");
    await s.enqueue("other-tenant", "b");

    expect(await s.queueDepth(TENANT)).toBe(1);
    expect(await s.queueDepth("other-tenant")).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// updateStatus / status — session lifecycle
// ---------------------------------------------------------------------------

describe("updateStatus / status", () => {
  it("defaults to active", async () => {
    const s = fresh();
    expect(await s.status(TENANT)).toBe("active");
  });

  it("updateStatus reflected in status", async () => {
    const s = fresh();
    await s.updateStatus(TENANT, "spawning");
    expect(await s.status(TENANT)).toBe("spawning");

    await s.updateStatus(TENANT, "running");
    expect(await s.status(TENANT)).toBe("running");

    await s.updateStatus(TENANT, "stopped");
    expect(await s.status(TENANT)).toBe("stopped");

    await s.updateStatus(TENANT, "failed");
    expect(await s.status(TENANT)).toBe("failed");
  });

  it("status returns active for unknown tenant", async () => {
    const s = fresh();
    expect(await s.status("never-seen")).toBe("active");
  });

  it("tenants have independent status", async () => {
    const s = fresh();
    await s.updateStatus(TENANT, "running");
    await s.updateStatus("other-tenant", "failed");

    expect(await s.status(TENANT)).toBe("running");
    expect(await s.status("other-tenant")).toBe("failed");
  });
});

// ---------------------------------------------------------------------------
// Adapter identity
// ---------------------------------------------------------------------------

describe("adapter identity", () => {
  it("name is memory", () => {
    const s = fresh();
    expect(s.name).toBe("memory");
  });

  it("satisfies the SessionStateLog interface", () => {
    const log: SessionStateLog = new MemorySessionState();
    expect(log.name).toBe("memory");
  });
});
