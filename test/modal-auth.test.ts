import { describe, it, expect } from "vitest";
import { generateModalToken, verifyModalToken } from "../src/lib/modal-auth";

/**
 * Unit coverage for the shared Modal HMAC scheme used by the validation
 * callback. Sign/verify roundtrip, secret mismatch, tampering, and the replay
 * window (now is injectable so the time-bound is deterministic).
 */
describe("modal-auth HMAC tokens", () => {
  const SECRET = "shared-secret";

  it("verifies a freshly generated token", async () => {
    const t = await generateModalToken(SECRET);
    expect(t).toMatch(/^Bearer \d+\.[0-9a-f]+$/);
    expect(await verifyModalToken(SECRET, t)).toBe(true);
  });

  it("rejects a token signed with a different secret", async () => {
    const t = await generateModalToken("other-secret");
    expect(await verifyModalToken(SECRET, t)).toBe(false);
  });

  it("rejects a tampered signature", async () => {
    const t = await generateModalToken(SECRET);
    const tampered = t.slice(0, -1) + (t.endsWith("a") ? "b" : "a");
    expect(await verifyModalToken(SECRET, tampered)).toBe(false);
  });

  it("rejects a stale timestamp (beyond the replay window)", async () => {
    const t = await generateModalToken(SECRET);
    const ts = Number(/^Bearer (\d+)\./.exec(t)![1]);
    expect(await verifyModalToken(SECRET, t, { now: ts + 10 * 60 * 1000 })).toBe(false);
    // still valid just inside the window
    expect(await verifyModalToken(SECRET, t, { now: ts + 60 * 1000 })).toBe(true);
  });

  it("rejects a far-future timestamp (clock-skew bound)", async () => {
    const t = await generateModalToken(SECRET);
    const ts = Number(/^Bearer (\d+)\./.exec(t)![1]);
    expect(await verifyModalToken(SECRET, t, { now: ts - 10 * 60 * 1000 })).toBe(false);
  });

  it("rejects missing, malformed, or unconfigured input", async () => {
    expect(await verifyModalToken(SECRET, null)).toBe(false);
    expect(await verifyModalToken(SECRET, "Bearer xyz")).toBe(false);
    expect(await verifyModalToken(SECRET, "garbage")).toBe(false);
    expect(await verifyModalToken("", "Bearer 123.abcdef")).toBe(false);
  });
});
