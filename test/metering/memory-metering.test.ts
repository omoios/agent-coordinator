import { describe, it, expect } from "vitest";
import { MemoryMetering } from "../../src/lib/metering/memory-metering";
import type { Metering, QuotaDecision } from "../../src/lib/metering/metering";

describe("MemoryMetering", () => {
  // ── Meter ───────────────────────────────────────────────────────

  it("meter accumulates usage per (tenant, dimension)", async () => {
    const m = new MemoryMetering();
    await m.meter("tenant-a", "tokens", 100);
    await m.meter("tenant-a", "tokens", 50);
    await m.meter("tenant-a", "compute_seconds", 30);
    await m.meter("tenant-b", "tokens", 200);

    expect(await m.usage("tenant-a", "tokens")).toBe(150);
    expect(await m.usage("tenant-a", "compute_seconds")).toBe(30);
    expect(await m.usage("tenant-b", "tokens")).toBe(200);
  });

  it("zero and negative qty are no-ops", async () => {
    const m = new MemoryMetering();
    await m.meter("tenant-a", "tokens", 0);
    await m.meter("tenant-a", "tokens", -5);
    await m.meter("tenant-a", "tokens", Infinity);

    expect(await m.usage("tenant-a", "tokens")).toBe(0);
  });

  // ── Idempotent meter ────────────────────────────────────────────

  it("same idempotencyKey twice counts once", async () => {
    const m = new MemoryMetering();
    await m.meter("tenant-a", "tokens", 100, "key-1");
    await m.meter("tenant-a", "tokens", 100, "key-1");

    expect(await m.usage("tenant-a", "tokens")).toBe(100);
  });

  it("different idempotencyKeys each count", async () => {
    const m = new MemoryMetering();
    await m.meter("tenant-a", "tokens", 100, "key-1");
    await m.meter("tenant-a", "tokens", 100, "key-2");

    expect(await m.usage("tenant-a", "tokens")).toBe(200);
  });

  it("same idempotencyKey under DIFFERENT tenants meters both (no cross-tenant suppression)", async () => {
    const m = new MemoryMetering();
    await m.meter("tenant-a", "tokens", 100, "shared-key");
    await m.meter("tenant-b", "tokens", 100, "shared-key");

    expect(await m.usage("tenant-a", "tokens")).toBe(100);
    expect(await m.usage("tenant-b", "tokens")).toBe(100);
  });

  it("null idempotencyKey always counts (classic retry)", async () => {
    const m = new MemoryMetering();
    await m.meter("tenant-a", "tokens", 50);
    await m.meter("tenant-a", "tokens", 50);

    expect(await m.usage("tenant-a", "tokens")).toBe(100);
  });

  // ── checkQuota ──────────────────────────────────────────────────

  it("checkQuota allows usage under limit", async () => {
    const m = new MemoryMetering({ quotas: { tokens: 100 } });
    await m.meter("tenant-a", "tokens", 50);

    const d = await m.checkQuota("tenant-a", "tokens");
    expect(d).toEqual({ allow: true });
  });

  it("checkQuota denies usage at limit", async () => {
    const m = new MemoryMetering({ quotas: { tokens: 100 } });
    await m.meter("tenant-a", "tokens", 100);

    const d = await m.checkQuota("tenant-a", "tokens");
    expect(d).toEqual<QuotaDecision>({
      allow: false,
      dimension: "tokens",
      limit: 100,
      used: 100,
    });
  });

  it("checkQuota denies usage over limit", async () => {
    const m = new MemoryMetering({ quotas: { tokens: 100 } });
    await m.meter("tenant-a", "tokens", 150);

    const d = await m.checkQuota("tenant-a", "tokens");
    expect(d).toEqual<QuotaDecision>({
      allow: false,
      dimension: "tokens",
      limit: 100,
      used: 150,
    });
  });

  it("checkQuota is unlimited for dimensions without a configured quota", async () => {
    const m = new MemoryMetering({ quotas: { tokens: 100 } });
    await m.meter("tenant-a", "compute_seconds", 999);

    expect(await m.checkQuota("tenant-a", "compute_seconds")).toEqual({
      allow: true,
    });
  });

  // ── Usage scoped per tenant ─────────────────────────────────────

  it("usage is scoped per tenant", async () => {
    const m = new MemoryMetering({ quotas: { tokens: 100 } });
    await m.meter("tenant-a", "tokens", 100);
    await m.meter("tenant-b", "tokens", 50);

    expect(await m.usage("tenant-a", "tokens")).toBe(100);
    expect(await m.usage("tenant-b", "tokens")).toBe(50);

    // tenant-a is at limit; tenant-b is under.
    expect(await m.checkQuota("tenant-a", "tokens")).toMatchObject({
      allow: false,
    });
    expect(await m.checkQuota("tenant-b", "tokens")).toEqual({
      allow: true,
    });
  });

  // ── Zero-value quota = unlimited ────────────────────────────────

  it("zero or missing quota limit is treated as unlimited", async () => {
    const m = new MemoryMetering({ quotas: { tokens: 0 } });
    await m.meter("tenant-a", "tokens", 999);

    expect(await m.checkQuota("tenant-a", "tokens")).toEqual({
      allow: true,
    });
  });

  // ── Conformance: satisfies Metering ─────────────────────────────

  it("satisfies the Metering interface", () => {
    const m: Metering = new MemoryMetering();
    expect(m.name).toBe("memory");
  });
});
