/**
 * FakeSecrets unit tests — exhaustively covers the in-memory SecretsManager.
 *
 * Test surface (architecture-ports.md §7):
 *   - CRUD round-trip (set → get → update → get → delete → get)
 *   - Cross-tenant isolation (A cannot get/list/affect B's secrets)
 *   - `list` returns keys only, never values
 *   - Invalid keys (path traversal, shell metachars, control chars) throw TypeError
 *   - Valid keys (alnum, underscore, dash, dot) are accepted
 */

import { describe, it, expect } from "vitest";
import { FakeSecrets } from "../../src/lib/secrets/fake-secrets";
import { isValidSecretKey } from "../../src/lib/secrets/secrets-manager";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function secrets(): FakeSecrets {
  return new FakeSecrets();
}

// ---------------------------------------------------------------------------
// isValidSecretKey
// ---------------------------------------------------------------------------

describe("isValidSecretKey", () => {
  it("accepts plain alphanumeric keys", () => {
    expect(isValidSecretKey("plainkey")).toBe(true);
    expect(isValidSecretKey("a1b2c3")).toBe(true);
    expect(isValidSecretKey("my-secret-key")).toBe(true);
    expect(isValidSecretKey("my.secret.key")).toBe(true);
    expect(isValidSecretKey("my_secret_key")).toBe(true);
    expect(isValidSecretKey("a")).toBe(true);
    expect(isValidSecretKey("0")).toBe(true);
  });

  it("rejects empty string", () => {
    expect(isValidSecretKey("")).toBe(false);
  });

  it("rejects slash (path component separator)", () => {
    expect(isValidSecretKey("a/b")).toBe(false);
    expect(isValidSecretKey("/etc/passwd")).toBe(false);
  });

  it("rejects backslash", () => {
    expect(isValidSecretKey("a\\b")).toBe(false);
  });

  it("rejects double-dot (path traversal)", () => {
    expect(isValidSecretKey("..")).toBe(false);
    expect(isValidSecretKey("../etc")).toBe(false);
    expect(isValidSecretKey("a..b")).toBe(false);
    expect(isValidSecretKey("foo..bar")).toBe(false);
  });

  it("rejects semicolon (command chaining)", () => {
    expect(isValidSecretKey("a;b")).toBe(false);
  });

  it("rejects dollar sign (variable expansion)", () => {
    expect(isValidSecretKey("a$b")).toBe(false);
    expect(isValidSecretKey("$HOME")).toBe(false);
  });

  it("rejects ampersand (background / command separator)", () => {
    expect(isValidSecretKey("a&b")).toBe(false);
  });

  it("rejects pipe", () => {
    expect(isValidSecretKey("a|b")).toBe(false);
    expect(isValidSecretKey("|cat")).toBe(false);
  });

  it("rejects backtick (command substitution)", () => {
    expect(isValidSecretKey("`cat /etc/passwd`")).toBe(false);
  });

  it("rejects control characters", () => {
    expect(isValidSecretKey("a\nb")).toBe(false);
    expect(isValidSecretKey("a\tb")).toBe(false);
    expect(isValidSecretKey("a\0b")).toBe(false);
    expect(isValidSecretKey("\x1bkey")).toBe(false);
    expect(isValidSecretKey("\x7fkey")).toBe(false);
  });

  it("rejects whitespace-only key", () => {
    expect(isValidSecretKey(" ")).toBe(false);
    expect(isValidSecretKey("  ")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// FakeSecrets — CRUD
// ---------------------------------------------------------------------------

describe("FakeSecrets CRUD", () => {
  it("set then get returns the stored value", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "t1", key: "api-key" }, "sk-1234");
    await expect(mgr.get({ tenantId: "t1", key: "api-key" })).resolves.toBe("sk-1234");
  });

  it("get returns null for a non-existent key", async () => {
    const mgr = secrets();
    await expect(mgr.get({ tenantId: "t1", key: "missing" })).resolves.toBeNull();
  });

  it("overwrites an existing key (update)", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "t1", key: "key" }, "v1");
    await mgr.set({ tenantId: "t1", key: "key" }, "v2");
    await expect(mgr.get({ tenantId: "t1", key: "key" })).resolves.toBe("v2");
  });

  it("delete removes the value (subsequent get returns null)", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "t1", key: "ephemeral" }, "boom");
    await mgr.delete({ tenantId: "t1", key: "ephemeral" });
    await expect(mgr.get({ tenantId: "t1", key: "ephemeral" })).resolves.toBeNull();
  });

  it("delete on a non-existent key is a no-op", async () => {
    const mgr = secrets();
    // Should not throw
    await expect(mgr.delete({ tenantId: "t1", key: "nope" })).resolves.toBeUndefined();
  });

  it("full round-trip: set → get → update → get → list → delete → get", async () => {
    const mgr = secrets();

    await mgr.set({ tenantId: "t1", key: "github-token" }, "ghp_abc");
    await expect(mgr.get({ tenantId: "t1", key: "github-token" })).resolves.toBe("ghp_abc");

    await mgr.set({ tenantId: "t1", key: "github-token" }, "ghp_def");
    await expect(mgr.get({ tenantId: "t1", key: "github-token" })).resolves.toBe("ghp_def");

    const keys = await mgr.list({ tenantId: "t1" });
    expect(keys).toEqual(["github-token"]);

    await mgr.delete({ tenantId: "t1", key: "github-token" });
    await expect(mgr.get({ tenantId: "t1", key: "github-token" })).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Cross-tenant isolation
// ---------------------------------------------------------------------------

describe("FakeSecrets cross-tenant isolation", () => {
  it("tenant A's secret is invisible to tenant B (get)", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "alice", key: "token" }, "alice-secret");

    await expect(mgr.get({ tenantId: "bob", key: "token" })).resolves.toBeNull();
  });

  it("tenant A's secret is invisible to tenant B (list)", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "alice", key: "a-key" }, "a-val");
    await mgr.set({ tenantId: "alice", key: "b-key" }, "b-val");
    await mgr.set({ tenantId: "bob", key: "bob-only" }, "bob-val");

    const aliceKeys = await mgr.list({ tenantId: "alice" });
    expect(aliceKeys).toEqual(["a-key", "b-key"]);
    expect(aliceKeys).not.toContain("bob-only");
  });

  it("tenant delete does not affect another tenant's secret", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "alice", key: "shared-name" }, "alice-val");
    await mgr.set({ tenantId: "bob", key: "shared-name" }, "bob-val");

    await mgr.delete({ tenantId: "alice", key: "shared-name" });

    await expect(mgr.get({ tenantId: "alice", key: "shared-name" })).resolves.toBeNull();
    await expect(mgr.get({ tenantId: "bob", key: "shared-name" })).resolves.toBe("bob-val");
  });

  it("tenant IDs that are prefixes of one another do not leak", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "org", key: "k" }, "org-val");
    await mgr.set({ tenantId: "org-dept", key: "k" }, "dept-val");

    const orgKeys = await mgr.list({ tenantId: "org" });
    expect(orgKeys).toEqual(["k"]);

    await expect(mgr.get({ tenantId: "org", key: "k" })).resolves.toBe("org-val");
    await expect(mgr.get({ tenantId: "org-dept", key: "k" })).resolves.toBe("dept-val");
  });
});

// ---------------------------------------------------------------------------
// list returns keys, not values
// ---------------------------------------------------------------------------

describe("FakeSecrets list behavior", () => {
  it("returns keys sorted alphabetically", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "t1", key: "z-key" }, "zzz");
    await mgr.set({ tenantId: "t1", key: "a-key" }, "aaa");
    await mgr.set({ tenantId: "t1", key: "m-key" }, "mmm");

    const keys = await mgr.list({ tenantId: "t1" });
    expect(keys).toEqual(["a-key", "m-key", "z-key"]);
  });

  it("returns only strings (no values embedded)", async () => {
    const mgr = secrets();
    await mgr.set({ tenantId: "t1", key: "secret1" }, "super-secret-value-1");
    await mgr.set({ tenantId: "t1", key: "secret2" }, "super-secret-value-2");

    const keys = await mgr.list({ tenantId: "t1" });
    // Every entry is a plain key string, not a compound or value-including item
    for (const k of keys) {
      expect(typeof k).toBe("string");
      expect(k).not.toContain("super-secret");
    }
  });

  it("returns empty array for an unknown tenant", async () => {
    const mgr = secrets();
    await expect(mgr.list({ tenantId: "ghost" })).resolves.toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Invalid-key rejection
// ---------------------------------------------------------------------------

describe("FakeSecrets rejects invalid keys", () => {
  const INVALID_KEYS = [
    "../etc",
    "a;b",
    "a/b",
    "a\\b",
    "a$b",
    "a&b",
    "a|b",
    "a`b",
    "..",
    "a..b",
    "\nkey",
    "\x00key",
  ];

  for (const badKey of INVALID_KEYS) {
    it(`set throws for key ${JSON.stringify(badKey)}`, async () => {
      const mgr = secrets();
      await expect(mgr.set({ tenantId: "t", key: badKey }, "val")).rejects.toThrow(TypeError);
    });

    it(`get throws for key ${JSON.stringify(badKey)}`, async () => {
      const mgr = secrets();
      await expect(mgr.get({ tenantId: "t", key: badKey })).rejects.toThrow(TypeError);
    });

    it(`delete throws for key ${JSON.stringify(badKey)}`, async () => {
      const mgr = secrets();
      await expect(mgr.delete({ tenantId: "t", key: badKey })).rejects.toThrow(TypeError);
    });
  }

  it("list is never affected by invalid keys (it only iterates)", async () => {
    const mgr = secrets();
    // Store valid keys then try to list
    await mgr.set({ tenantId: "t", key: "valid-key" }, "ok");
    await expect(mgr.list({ tenantId: "t" })).resolves.toEqual(["valid-key"]);
  });
});

// ---------------------------------------------------------------------------
// Ephemeral credentials (mint / revoke)
// ---------------------------------------------------------------------------

describe("FakeSecrets mint/revoke", () => {
  it("mint returns a fully populated EphemeralCred", async () => {
    const mgr = secrets();
    const cred = await mgr.mint!("tenant-1", "run:abc", 3600);

    expect(cred.handle).toMatch(/^cred-\d+$/);
    expect(cred.value).toMatch(/^fake-secret-\d+$/);
    expect(cred.scope).toBe("run:abc");
    expect(cred.expiresAt).toBeGreaterThan(Date.now());
  });

  it("each mint produces a unique handle and value (counter increments)", async () => {
    const mgr = secrets();
    const a = await mgr.mint!("t", "scope-a", 60);
    const b = await mgr.mint!("t", "scope-b", 60);

    expect(a.handle).not.toBe(b.handle);
    expect(a.value).not.toBe(b.value);
  });

  it("revoke marks a cred as revoked", async () => {
    const mgr = secrets();
    const cred = await mgr.mint!("t", "scope", 3600);

    expect(mgr.isRevoked(cred.handle)).toBe(false);
    await mgr.revoke!(cred.handle);
    expect(mgr.isRevoked(cred.handle)).toBe(true);
  });

  it("mint with empty scope throws TypeError", async () => {
    const mgr = secrets();
    await expect(mgr.mint!("t", "", 3600)).rejects.toThrow(TypeError);
    await expect(mgr.mint!("t", "  ", 3600)).rejects.toThrow(TypeError);
  });

  it("mint with ttlSeconds <= 0 throws TypeError", async () => {
    const mgr = secrets();
    await expect(mgr.mint!("t", "scope", 0)).rejects.toThrow(TypeError);
    await expect(mgr.mint!("t", "scope", -1)).rejects.toThrow(TypeError);
    await expect(mgr.mint!("t", "scope", -Infinity)).rejects.toThrow(TypeError);
  });

  it("revoke of an unknown handle is a no-op (does not throw)", async () => {
    const mgr = secrets();
    await expect(mgr.revoke!("nonexistent-cred")).resolves.toBeUndefined();
    expect(mgr.isRevoked("nonexistent-cred")).toBe(false);
  });

  it("expiresAt respects the now DI option", async () => {
    const fakeNow = 1_000_000_000_000;
    const mgr = new FakeSecrets({ now: () => fakeNow });
    const cred = await mgr.mint!("t", "scope", 60);
    expect(cred.expiresAt).toBe(fakeNow + 60_000);
  });
});
