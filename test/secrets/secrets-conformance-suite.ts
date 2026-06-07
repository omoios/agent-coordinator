/**
 * Shared SecretsManager conformance suite.
 *
 * The port-is-a-bundle rule: a port is `(interface, ≥1 real adapter, 1 fake
 * adapter, 1 contract test, 1 fault catalog)`. This is the contract test —
 * the SAME behavioural assertions run against EVERY adapter (FakeSecrets and
 * PgSecretsManager today), so "switch the adapter in and out" is provable, not
 * aspirational. If a new adapter diverges from the contract, this suite goes
 * red.
 *
 * Adapter-agnostic by construction: `tenant()` returns a fresh, unique tenant
 * id per call (the Pg store carries no FK on organization_id, so a random id is
 * a valid tenant for both the fake and the real store), and every test uses
 * fresh tenants so a shared instance never leaks state across cases.
 */

import { describe, expect, it } from "vitest";
import type { SecretsManager } from "../../src/lib/secrets/secrets-manager";

export interface SecretsConformanceCtx {
  /** Resolve a manager instance (a shared instance is fine; tests isolate by tenant). */
  make: () => SecretsManager | Promise<SecretsManager>;
  /** A fresh, globally-unique tenant id per call. */
  tenant: () => string;
}

const INVALID_KEYS = ["../etc", "a/b", "a\\b", "a;b", "a b", "a$b", "a\u0000b", ""];
const VALID_KEYS = ["GITHUB_TOKEN", "my-key", "my.key", "k1", "0"];

export function runSecretsManagerConformance(label: string, ctx: SecretsConformanceCtx): void {
  describe(`SecretsManager conformance — ${label}`, () => {
    it("CRUD round-trip: set → get → update → get → delete → get", async () => {
      const m = await ctx.make();
      const t = ctx.tenant();
      expect(await m.get({ tenantId: t, key: "API_KEY" })).toBeNull();
      await m.set({ tenantId: t, key: "API_KEY" }, "v1");
      expect(await m.get({ tenantId: t, key: "API_KEY" })).toBe("v1");
      await m.set({ tenantId: t, key: "API_KEY" }, "v2"); // overwrite in place
      expect(await m.get({ tenantId: t, key: "API_KEY" })).toBe("v2");
      await m.delete({ tenantId: t, key: "API_KEY" });
      expect(await m.get({ tenantId: t, key: "API_KEY" })).toBeNull();
    });

    it("get of an unknown key returns null", async () => {
      const m = await ctx.make();
      expect(await m.get({ tenantId: ctx.tenant(), key: "NOPE" })).toBeNull();
    });

    it("delete of an unknown key is idempotent (no throw)", async () => {
      const m = await ctx.make();
      await expect(m.delete({ tenantId: ctx.tenant(), key: "NOPE" })).resolves.toBeUndefined();
    });

    it("list returns keys only (never values) and reflects set/delete", async () => {
      const m = await ctx.make();
      const t = ctx.tenant();
      expect(await m.list({ tenantId: t })).toEqual([]);
      await m.set({ tenantId: t, key: "A" }, "secretA");
      await m.set({ tenantId: t, key: "B" }, "secretB");
      const keys = await m.list({ tenantId: t });
      expect([...keys].sort()).toEqual(["A", "B"]);
      expect(keys).not.toContain("secretA");
      expect(keys).not.toContain("secretB");
      await m.delete({ tenantId: t, key: "A" });
      expect((await m.list({ tenantId: t })).sort()).toEqual(["B"]);
    });

    it("cross-tenant isolation: B cannot read, list, or clobber A", async () => {
      const m = await ctx.make();
      const a = ctx.tenant();
      const b = ctx.tenant();
      await m.set({ tenantId: a, key: "SHARED" }, "a-value");

      expect(await m.get({ tenantId: b, key: "SHARED" })).toBeNull();
      expect(await m.list({ tenantId: b })).not.toContain("SHARED");

      await m.delete({ tenantId: b, key: "SHARED" }); // must not touch A's
      expect(await m.get({ tenantId: a, key: "SHARED" })).toBe("a-value");

      await m.set({ tenantId: b, key: "SHARED" }, "b-value"); // same key, different tenant
      expect(await m.get({ tenantId: a, key: "SHARED" })).toBe("a-value");
      expect(await m.get({ tenantId: b, key: "SHARED" })).toBe("b-value");
    });

    it("rejects invalid keys (path traversal, control char, metachars) on every method", async () => {
      const m = await ctx.make();
      const t = ctx.tenant();
      for (const bad of INVALID_KEYS) {
        await expect(m.set({ tenantId: t, key: bad }, "x")).rejects.toThrow(TypeError);
        await expect(m.get({ tenantId: t, key: bad })).rejects.toThrow(TypeError);
        await expect(m.delete({ tenantId: t, key: bad })).rejects.toThrow(TypeError);
      }
    });

    it("accepts valid keys (alnum, dash, underscore, dot)", async () => {
      const m = await ctx.make();
      const t = ctx.tenant();
      for (const ok of VALID_KEYS) {
        await m.set({ tenantId: t, key: ok }, "v");
        expect(await m.get({ tenantId: t, key: ok })).toBe("v");
      }
    });
  });
}
