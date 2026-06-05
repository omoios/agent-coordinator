import { describe, it, expect } from "vitest";
import { FakeGateway } from "../../src/lib/gateway/fake-gateway";
import type { ModelGateway } from "../../src/lib/gateway/model-gateway";

describe("FakeGateway", () => {
  // ── Mint ───────────────────────────────────────────────────────

  it("mintRunKey returns a key and baseUrl", async () => {
    const gw = new FakeGateway({ baseUrl: "http://test.local" });
    const key = await gw.mintRunKey({
      runId: "run-1",
      allowedRoutes: ["/chat/completions"],
    });

    expect(key.key).toMatch(/^fake-key-/);
    expect(key.baseUrl).toBe("http://test.local");
    expect(key.expiresAt).toBeNull();
    expect(gw.isRevoked("run-1")).toBe(false);
  });

  it("mintRunKey with ttlSeconds sets expiresAt", async () => {
    const now = 1_000_000_000_000;
    const gw = new FakeGateway({ now: () => now });
    const key = await gw.mintRunKey({
      runId: "run-ttl",
      allowedRoutes: ["/chat/completions"],
      ttlSeconds: 300,
    });

    expect(key.expiresAt).toBe(now + 300_000);
  });

  it("mintRunKey without ttlSeconds sets expiresAt to null", async () => {
    const gw = new FakeGateway();
    const key = await gw.mintRunKey({
      runId: "run-no-ttl",
      allowedRoutes: ["/chat/completions"],
    });

    expect(key.expiresAt).toBeNull();
  });

  it("mintRunKey increments key counter", async () => {
    const gw = new FakeGateway();
    const k1 = await gw.mintRunKey({ runId: "a", allowedRoutes: ["/chat"] });
    const k2 = await gw.mintRunKey({ runId: "b", allowedRoutes: ["/chat"] });
    const k3 = await gw.mintRunKey({ runId: "c", allowedRoutes: ["/chat"] });

    expect(k1.key).toBe("fake-key-1");
    expect(k2.key).toBe("fake-key-2");
    expect(k3.key).toBe("fake-key-3");
  });

  it("mintRunKey with maxSpendCents stores the cap", async () => {
    const gw = new FakeGateway();
    await gw.mintRunKey({
      runId: "capped",
      allowedRoutes: ["/chat"],
      maxSpendCents: 500,
    });

    // The cap is recorded; here we verify via the calls array
    expect(gw.calls[0]).toMatchObject({
      method: "mintRunKey",
      args: expect.objectContaining({ maxSpendCents: 500 }),
    });
  });

  // ── Validation ─────────────────────────────────────────────────

  it("mintRunKey throws when allowedRoutes is empty", async () => {
    const gw = new FakeGateway();

    await expect(
      gw.mintRunKey({ runId: "bad", allowedRoutes: [] }),
    ).rejects.toThrow("allowedRoutes must not be empty");
  });

  // ── Usage ──────────────────────────────────────────────────────

  it("getUsage returns zeroes for unknown run", async () => {
    const gw = new FakeGateway();
    const usage = await gw.getUsage("nonexistent");

    expect(usage).toEqual({ spentCents: 0, tokens: 0 });
  });

  it("getUsage reflects recorded usage (seeded via setUsage)", async () => {
    const gw = new FakeGateway();
    gw.setUsage("run-spent", { spentCents: 42, tokens: 1000 });

    const usage = await gw.getUsage("run-spent");
    expect(usage).toEqual({ spentCents: 42, tokens: 1000 });
  });

  it("getUsage returns recorded usage even after revoke", async () => {
    const gw = new FakeGateway();
    gw.setUsage("run-both", { spentCents: 99, tokens: 500 });
    await gw.revokeRunKey("run-both");

    const usage = await gw.getUsage("run-both");
    expect(usage).toEqual({ spentCents: 99, tokens: 500 });
  });

  // ── Revoke ─────────────────────────────────────────────────────

  it("revokeRunKey marks the run as revoked", async () => {
    const gw = new FakeGateway();
    await gw.mintRunKey({ runId: "revocable", allowedRoutes: ["/chat"] });

    expect(gw.isRevoked("revocable")).toBe(false);

    await gw.revokeRunKey("revocable");
    expect(gw.isRevoked("revocable")).toBe(true);
  });

  it("isRevoked returns false for unknown run", async () => {
    const gw = new FakeGateway();
    expect(gw.isRevoked("never-seen")).toBe(false);
  });

  // ── Call recording ─────────────────────────────────────────────

  it("records every method invocation in calls array", async () => {
    const gw = new FakeGateway();
    await gw.mintRunKey({ runId: "r1", allowedRoutes: ["/chat"] });
    await gw.getUsage("r1");
    await gw.revokeRunKey("r1");

    expect(gw.calls).toHaveLength(3);
    expect(gw.calls[0].method).toBe("mintRunKey");
    expect(gw.calls[1].method).toBe("getUsage");
    expect(gw.calls[2].method).toBe("revokeRunKey");
  });

  // ── Constructor defaults ───────────────────────────────────────

  it("defaults baseUrl when not provided", async () => {
    const gw = new FakeGateway();
    const key = await gw.mintRunKey({
      runId: "default-url",
      allowedRoutes: ["/chat"],
    });

    expect(key.baseUrl).toBe("http://fake-gateway.invalid");
  });

  it("defaults now to Date.now when not provided", async () => {
    const before = Date.now();
    const gw = new FakeGateway();
    const key = await gw.mintRunKey({
      runId: "real-now",
      allowedRoutes: ["/chat"],
      ttlSeconds: 10,
    });
    const after = Date.now();

    expect(key.expiresAt).not.toBeNull();
    expect(key.expiresAt! >= before + 10_000).toBe(true);
    expect(key.expiresAt! <= after + 10_000).toBe(true);
  });

  // ── Conformance: satisfies ModelGateway ────────────────────────

  it("satisfies the ModelGateway interface", () => {
    const gw: ModelGateway = new FakeGateway();
    expect(gw.name).toBe("fake");
  });
});
