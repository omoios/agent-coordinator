/**
 * LocalProvider conformance + lifecycle tests.
 *
 * Uses MemorySandboxStore so the suite runs in the Workers test pool
 * (no node:fs dependency). The filesystem-backed FsSandboxStore is
 * exercised via manual smoke / local dev.
 */

import { describe, it, expect } from "vitest";
import {
  LocalProvider,
  MemorySandboxStore,
} from "../../src/lib/sandbox/local-provider";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";

describe("LocalProvider (memory store)", () => {
  // ── create ──────────────────────────────────────────────────────

  it("create returns a valid handle", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    expect(handle.provider).toBe("local");
    expect(handle.sandboxId.length).toBeGreaterThan(0);
    expect(handle.sandboxId).toBe(handle.providerObjectId);

    const status = await provider.getStatus(handle);
    expect(status.state).toBe("running");
  });

  it("create persists state (survives adapter re-creation)", async () => {
    const store = new MemorySandboxStore();
    const p1 = new LocalProvider(store);
    const handle = await p1.create({} as never, {} as never);

    const p2 = new LocalProvider(store);
    const status = await p2.getStatus(handle);
    expect(status.state).toBe("running");
  });

  // ── restore ─────────────────────────────────────────────────────

  it("restore returns handle with restoredFrom", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.restore(
      {} as never,
      { provider: "local", ref: "snap-1", runId: "r1", takenAt: 0, reason: "manual" },
      {} as never,
    );
    expect(handle.provider).toBe("local");
    expect(provider.getRecord(handle.sandboxId)?.restoredFrom).toBe("snap-1");
  });

  // ── stop ────────────────────────────────────────────────────────

  it("stop transitions running → completed", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.stop(handle);
    expect((await provider.getStatus(handle)).state).toBe("completed");
  });

  it("stop is idempotent on terminal sandboxes", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.stop(handle);
    await provider.stop(handle);
    expect((await provider.getStatus(handle)).state).toBe("completed");
  });

  it("stop of destroyed sandbox throws (record gone)", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.destroy(handle);
    await expect(provider.stop(handle)).rejects.toThrow(/Unknown/);
  });

  // ── destroy ─────────────────────────────────────────────────────

  it("destroy transitions to destroyed and removes record", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.destroy(handle);
    expect(provider.getRecord(handle.sandboxId)).toBeUndefined();
  });

  // ── snapshot ────────────────────────────────────────────────────

  it("snapshot returns ref from running sandbox", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    const ref = await provider.snapshot(handle, "manual");
    expect(ref.provider).toBe("local");
    expect(ref.ref.length).toBeGreaterThan(0);
    expect(ref.runId).toBe(handle.sandboxId);
    expect(ref.reason).toBe("manual");
  });

  it("snapshot rejects terminal sandboxes", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.stop(handle);
    await expect(provider.snapshot(handle, "manual")).rejects.toThrow(/terminal/);
  });

  it("snapshot rejects paused sandboxes", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.pause!(handle);
    await expect(provider.snapshot(handle, "manual")).rejects.toThrow(/running/);
  });

  // ── reattach ────────────────────────────────────────────────────

  it("reattach returns handle for running sandbox", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    const reattached = await provider.reattach(handle);
    expect(reattached).not.toBeNull();
    expect(reattached!.sandboxId).toBe(handle.sandboxId);
  });

  it("reattach returns null for terminal sandbox", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.stop(handle);
    expect(await provider.reattach(handle)).toBeNull();
  });

  it("reattach returns null for unknown sandbox", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    expect(await provider.reattach({ provider: "local", sandboxId: "nope", providerObjectId: "nope" })).toBeNull();
  });

  // ── lifecycle transitions ───────────────────────────────────────

  it("pause → paused → resume → running", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.pause!(handle);
    expect((await provider.getStatus(handle)).state).toBe("paused");
    await provider.resume!(handle);
    expect((await provider.getStatus(handle)).state).toBe("running");
  });

  it("completed → archive → archived", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.stop(handle);
    await provider.archive!(handle);
    expect((await provider.getStatus(handle)).state).toBe("archived");
  });

  it("fork creates independent sandbox with parentId", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const parent = await provider.create({} as never, {} as never);
    const forked = await provider.fork!(parent, "forked");
    expect(forked.parentId).toBe(parent.sandboxId);
    expect((await provider.getStatus(forked)).state).toBe("running");
    expect((await provider.getStatus(parent)).state).toBe("running");
  });

  // ── resize ──────────────────────────────────────────────────────

  it("resize updates resources", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await provider.resize!(handle, { cpu: 4, memory: 8192, disk: 50000 });
    expect(provider.getRecord(handle.sandboxId)?.resources).toEqual({ cpu: 4, memory: 8192, disk: 50000 });
  });

  it("resize rejects disk decrease", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    await expect(
      provider.resize!(handle, { cpu: 1, memory: 1000, disk: 500 }),
    ).rejects.toThrow(/cannot decrease/i);
  });

  // ── transitionTo ────────────────────────────────────────────────

  it("transitionTo rejects illegal transitions", async () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    const handle = await provider.create({} as never, {} as never);
    expect(() => provider.transitionTo(handle.sandboxId, "destroyed"))
      .toThrow(/Invalid state transition/);
  });

  // ── identity ────────────────────────────────────────────────────

  it("name is local", () => {
    const provider = new LocalProvider(new MemorySandboxStore());
    expect(provider.name).toBe("local");
  });
});
