/**
 * MemoryBlobStore contract tests.
 *
 * Verifies the five BlobStore invariants:
 *   1. put+get round-trip returns identical bytes.
 *   2. put with bytes > maxBytes throws BlobTooLargeError.
 *   3. TTL blob is deleted by gc() after expiry and get returns null.
 *   4. Pinned blob is never deleted by gc() — get still returns bytes.
 *   5. get on an unknown handle returns null.
 */

import { describe, it, expect } from "vitest";
import { MemoryBlobStore } from "../../src/lib/blob/memory-blob-store";
import { BlobTooLargeError, type BlobHandle } from "../../src/lib/blob/blob-store";

describe("MemoryBlobStore", () => {
  describe("put / get", () => {
    it("round-trips bytes", async () => {
      const store = new MemoryBlobStore();
      const bytes = new Uint8Array([1, 2, 3, 4]);
      const handle = await store.put("tenant-1", bytes);

      expect(handle.tenantId).toBe("tenant-1");
      expect(handle.bytes).toBe(4);
      expect(handle.pinned).toBe(false);

      const got = await store.get(handle);
      expect(got).toEqual(bytes);
    });

    it("returns a defensive copy", async () => {
      const store = new MemoryBlobStore();
      const original = new Uint8Array([10, 20, 30]);
      const handle = await store.put("t1", original);

      // Mutating the caller's buffer should not affect the stored blob.
      original[0] = 99;

      const got = await store.get(handle);
      expect(got).toEqual(new Uint8Array([10, 20, 30]));
    });
  });

  describe("size limit", () => {
    it("throws BlobTooLargeError when bytes exceed maxBytes", async () => {
      const store = new MemoryBlobStore({ maxBytes: 3 });
      const bytes = new Uint8Array([1, 2, 3, 4]);

      const err = await expect(
        store.put("tenant-1", bytes),
      ).rejects.toThrow(BlobTooLargeError);
    });

    it("accepts a blob exactly at maxBytes", async () => {
      const store = new MemoryBlobStore({ maxBytes: 3 });
      const bytes = new Uint8Array([1, 2, 3]);

      const handle = await store.put("tenant-1", bytes);
      expect(handle.bytes).toBe(3);
    });
  });

  describe("GC — TTL expiry", () => {
    it("deletes an expired ttl blob", async () => {
      const store = new MemoryBlobStore();
      const handle = await store.put("t1", new Uint8Array([1, 2]));

      await store.gcPolicy(handle, { kind: "ttl", expiresAt: 100 });

      // GC before expiry — blob still alive.
      const before = await store.gc(50);
      expect(before).toBe(0);
      expect(await store.get(handle)).toEqual(new Uint8Array([1, 2]));

      // GC after expiry — blob is removed.
      const deleted = await store.gc(101);
      expect(deleted).toBe(1);

      const got = await store.get(handle);
      expect(got).toBeNull();
    });

    it("does not delete a ttl blob that has not expired yet", async () => {
      const store = new MemoryBlobStore();
      const handle = await store.put("t1", new Uint8Array([42]));
      await store.gcPolicy(handle, { kind: "ttl", expiresAt: 200 });

      const deleted = await store.gc(100);
      expect(deleted).toBe(0);
      expect(await store.get(handle)).toEqual(new Uint8Array([42]));
    });
  });

  describe("GC — pin protection", () => {
    it("pinned blob survives gc", async () => {
      const store = new MemoryBlobStore();
      const handle = await store.put("t1", new Uint8Array([1, 2]));

      await store.pin(handle);

      const deleted = await store.gc(Number.POSITIVE_INFINITY);
      expect(deleted).toBe(0);

      const got = await store.get(handle);
      expect(got).toEqual(new Uint8Array([1, 2]));
    });

    it("blob pinned via gcPolicy({ kind: 'pin' }) also survives gc", async () => {
      const store = new MemoryBlobStore();
      const handle = await store.put("t1", new Uint8Array([5, 6]));

      await store.gcPolicy(handle, { kind: "pin" });

      const deleted = await store.gc(Number.POSITIVE_INFINITY);
      expect(deleted).toBe(0);
      expect(await store.get(handle)).toEqual(new Uint8Array([5, 6]));
    });

    it("pin overrides a prior ttl policy", async () => {
      const store = new MemoryBlobStore();
      const handle = await store.put("t1", new Uint8Array([7, 8]));

      // First set a TTL that would expire.
      await store.gcPolicy(handle, { kind: "ttl", expiresAt: 0 });
      // Then pin — should protect it.
      await store.pin(handle);

      const deleted = await store.gc(Number.POSITIVE_INFINITY);
      expect(deleted).toBe(0);
      expect(await store.get(handle)).toEqual(new Uint8Array([7, 8]));
    });
  });

  describe("GC — mixed blobs", () => {
    it("only deletes expired non-pinned blobs", async () => {
      const store = new MemoryBlobStore();

      const pinned = await store.put("t1", new Uint8Array([1]));
      const expired = await store.put("t1", new Uint8Array([2]));
      const alive = await store.put("t1", new Uint8Array([3]));

      await store.pin(pinned);
      await store.gcPolicy(expired, { kind: "ttl", expiresAt: 50 });
      await store.gcPolicy(alive, { kind: "ttl", expiresAt: 200 });

      const deleted = await store.gc(100);
      expect(deleted).toBe(1); // only `expired`

      expect(await store.get(pinned)).toEqual(new Uint8Array([1]));
      expect(await store.get(expired)).toBeNull();
      expect(await store.get(alive)).toEqual(new Uint8Array([3]));
    });
  });

  describe("edge cases", () => {
    it("get on unknown handle returns null", async () => {
      const store = new MemoryBlobStore();
      const got = await store.get({
        id: "nonexistent",
        tenantId: "t",
        bytes: 0,
        pinned: false,
      });
      expect(got).toBeNull();
    });

    it("gc on an empty store returns 0", async () => {
      const store = new MemoryBlobStore();
      const deleted = await store.gc(Date.now());
      expect(deleted).toBe(0);
    });

    it("gc on store with only pinned blobs returns 0", async () => {
      const store = new MemoryBlobStore();
      const h1 = await store.put("t1", new Uint8Array([1]));
      const h2 = await store.put("t2", new Uint8Array([2]));
      await store.pin(h1);
      await store.pin(h2);

      const deleted = await store.gc(Number.POSITIVE_INFINITY);
      expect(deleted).toBe(0);
    });

    it("rejects cross-tenant handles in get/pin/gcPolicy", async () => {
      const store = new MemoryBlobStore();
      const bytes = new Uint8Array([1, 2, 3]);
      const handle = await store.put("A", bytes);

      // Fake handle with same id but different tenantId
      const wrong: BlobHandle = {
        id: handle.id,
        tenantId: "B",
        bytes: handle.bytes,
        pinned: handle.pinned,
      };

      // get: cross-tenant yields null (A's bytes are not leaked)
      expect(await store.get(wrong)).toBeNull();
      // get: same tenant still works
      expect(await store.get(handle)).toEqual(bytes);

      // pin: cross-tenant is a no-op — A's blob stays unpinned
      await store.pin(wrong);
      await store.gcPolicy(handle, { kind: "ttl", expiresAt: 0 });
      expect(await store.gc(100)).toBe(1); // A's blob gets GC'd

      // gcPolicy: cross-tenant is a no-op — A's blob stays unpinned
      const handle2 = await store.put("A", bytes);
      const wrong2: BlobHandle = {
        id: handle2.id,
        tenantId: "B",
        bytes: handle2.bytes,
        pinned: handle2.pinned,
      };
      await store.gcPolicy(wrong2, { kind: "pin" });
      await store.gcPolicy(handle2, { kind: "ttl", expiresAt: 0 });
      expect(await store.gc(200)).toBe(1); // still gets GC'd
    });
  });
});
