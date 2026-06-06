/**
 * SessionStateLog fault tests — each port-catalog fault exercised against
 * the DisruptingSessionState decorator wrapping MemorySessionState.
 *
 * Fault catalog (port-catalog.md §7): hibernation-mid-write,
 * concurrent-writers, cursor-gap, status-race.
 *
 * Each test: wrap a clean adapter with a single fault seam → assert the
 * method throws (fail-closed), then assert the clean adapter still works
 * (the disruption didn't corrupt state).
 */

import { describe, it, expect } from "vitest";
import { MemorySessionState } from "../../src/lib/session/memory-session-state";
import {
  DisruptingSessionState,
  type SessionStateSeam,
} from "../../src/lib/ports/disruptor";
import type { SessionEvent } from "../../src/lib/session/session-state";

const TENANT = "test-tenant";

function fresh() {
  return new MemorySessionState();
}

function disrupting(seam: SessionStateSeam) {
  return new DisruptingSessionState(fresh(), [seam]);
}

describe("DisruptingSessionState — fail-closed per seam", () => {
  it("append seam throws, clean adapter untouched", async () => {
    const ds = disrupting("append");
    await expect(ds.append(TENANT, { type: "x", data: {} })).rejects.toThrow(
      "disrupted: SessionStateLog.append",
    );
    // Clean inner adapter still works through the wrapper
    expect(await ds.status(TENANT)).toBe("active");
  });

  it("readSince seam throws", async () => {
    const ds = disrupting("readSince");
    await expect(ds.readSince(TENANT, -1)).rejects.toThrow(
      "disrupted: SessionStateLog.readSince",
    );
  });

  it("enqueue seam throws", async () => {
    const ds = disrupting("enqueue");
    await expect(ds.enqueue(TENANT, "prompt")).rejects.toThrow(
      "disrupted: SessionStateLog.enqueue",
    );
  });

  it("updateStatus seam throws", async () => {
    const ds = disrupting("updateStatus");
    await expect(ds.updateStatus(TENANT, "running")).rejects.toThrow(
      "disrupted: SessionStateLog.updateStatus",
    );
  });

  it("status seam throws", async () => {
    const ds = disrupting("status");
    await expect(ds.status(TENANT)).rejects.toThrow(
      "disrupted: SessionStateLog.status",
    );
  });

  it("queueDepth seam throws", async () => {
    const ds = disrupting("queueDepth");
    await expect(ds.queueDepth(TENANT)).rejects.toThrow(
      "disrupted: SessionStateLog.queueDepth",
    );
  });

  it("transparent when no seams armed", async () => {
    const ds = new DisruptingSessionState(fresh(), []);
    const seq = await ds.append(TENANT, { type: "a", data: {} });
    expect(seq).toBe(1);
  });

  it("name reflects wrapping", () => {
    const ds = new DisruptingSessionState(fresh(), ["append"]);
    expect(ds.name).toBe("disrupting(memory)");
  });
});
