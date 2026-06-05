/**
 * MemoryBlobStore — in-memory BlobStore adapter for tests and single-process
 * dev (port-catalog.md §3). Every blob lives in a Map; GC is a linear scan.
 *
 * NOT for production use — blobs are lost on process restart.
 *
 * DI constructor: `new MemoryBlobStore({ maxBytes?: number })`.
 * When maxBytes is omitted, there is no size limit (Infinity).
 */

import type { BlobHandle, BlobStore, GcPolicy } from "./blob-store";
import { BlobTooLargeError } from "./blob-store";

// ---------------------------------------------------------------------------
// Internal entry
// ---------------------------------------------------------------------------

interface BlobEntry {
  id: string;
  tenantId: string;
  data: Uint8Array;
  pinned: boolean;
  gcPolicy: GcPolicy | null;
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

export class MemoryBlobStore implements BlobStore {
  readonly name = "memory";

  readonly #maxBytes: number;
  readonly #blobs = new Map<string, BlobEntry>();

  constructor(opts: { maxBytes?: number } = {}) {
    this.#maxBytes = opts.maxBytes ?? Number.POSITIVE_INFINITY;
  }

  async put(tenantId: string, bytes: Uint8Array): Promise<BlobHandle> {
    if (bytes.byteLength > this.#maxBytes) {
      throw new BlobTooLargeError(bytes.byteLength, this.#maxBytes);
    }

    const id = crypto.randomUUID();
    const entry: BlobEntry = {
      id,
      tenantId,
      data: bytes.slice(0), // defensive copy — caller may reuse the buffer
      pinned: false,
      gcPolicy: null,
    };

    this.#blobs.set(id, entry);

    return {
      id,
      tenantId,
      bytes: bytes.byteLength,
      pinned: false,
    };
  }

  async get(handle: BlobHandle): Promise<Uint8Array | null> {
    const entry = this.#blobs.get(handle.id);
    if (!entry || entry.tenantId !== handle.tenantId) return null;
    return entry.data.slice(0); // defensive copy
  }

  async pin(handle: BlobHandle): Promise<void> {
    const entry = this.#blobs.get(handle.id);
    if (!entry || entry.tenantId !== handle.tenantId) return;
    entry.pinned = true;
    // Pinning overrides any TTL policy since a pinned blob is never GC'd.
    if (entry.gcPolicy?.kind === "ttl") {
      entry.gcPolicy = null;
    }
  }

  async gcPolicy(handle: BlobHandle, policy: GcPolicy): Promise<void> {
    const entry = this.#blobs.get(handle.id);
    if (!entry || entry.tenantId !== handle.tenantId) return;

    entry.gcPolicy = policy;

    if (policy.kind === "pin") {
      entry.pinned = true;
    }
  }

  async gc(now: number): Promise<number> {
    let deleted = 0;

    for (const [id, entry] of this.#blobs) {
      if (entry.pinned) continue;

      if (
        entry.gcPolicy?.kind === "ttl" &&
        now > entry.gcPolicy.expiresAt
      ) {
        this.#blobs.delete(id);
        deleted++;
      }
    }

    return deleted;
  }
}
