/**
 * BlobStore port — durable handle + pin/ttl GC policy (port-catalog.md §3).
 *
 * A blob is an opaque byte sequence identified by a durable handle. The caller
 * pins blobs it still needs; unpinned blobs are eligible for GC by time-based
 * expiry or an explicit pin-policy set via gcPolicy(). This is the fix for
 * "Modal deleted our resources" — the controller never relies on a handle
 * it hasn't pinned.
 *
 * Adapters: MemoryBlobStore, LocalFsBlobStore, S3BlobStore, …
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md
 */

/** Opaque handle returned by put(). The caller stores it and passes it back
 * to read, pin, or set the GC policy. Carries tenantId so the controller
 * can verify it owns the handle. */
export interface BlobHandle {
  id: string;
  tenantId: string;
  /** Size in bytes (read-only metadata; set at put time). */
  bytes: number;
  /** Snapshot of the pin state at handle-creation time.
   *  The real state is on the adapter; use pin()/gcPolicy() to mutate. */
  pinned: boolean;
}

/** GC policy applied to a handle after initial storage.
 *  - `{ kind: "pin" }` — the blob is protected from GC (same effect as pin()).
 *  - `{ kind: "ttl"; expiresAt }` — the blob is deleted by gc() once
 *    the caller-provided timestamp (ms epoch) is in the past. */
export type GcPolicy =
  | { kind: "pin" }
  | { kind: "ttl"; expiresAt: number };

/** Every port error should carry a discriminant so the caller can handle
 *  it without parsing a message string. */
export class BlobStoreError extends Error {
  readonly name: string = "BlobStoreError";
}

/** Thrown by put() when the byte count exceeds the store's configured max. */
export class BlobTooLargeError extends BlobStoreError {
  readonly name: string = "BlobTooLargeError";
  readonly bytes: number;
  readonly maxBytes: number;

  constructor(bytes: number, maxBytes: number) {
    super(
      `Blob of ${bytes} bytes exceeds the maximum of ${maxBytes} bytes`,
    );
    this.bytes = bytes;
    this.maxBytes = maxBytes;
  }
}

export interface BlobStore {
  /** Adapter label — "memory" | "fs" | "s3" … — never a hardcoded default. */
  readonly name: string;

  /** Store bytes and return a durable handle. The blob is NOT pinned by
   *  default — call pin() or gcPolicy() to protect it from GC.
   *  @throws BlobTooLargeError when bytes exceed the configured limit. */
  put(tenantId: string, bytes: Uint8Array): Promise<BlobHandle>;

  /** Retrieve the stored bytes by handle. Returns null when the blob has
   *  been GC'd or the handle was never stored (i.e. the caller held a
   *  handle that was evicted before being pinned). */
  get(handle: BlobHandle): Promise<Uint8Array | null>;

  /** Mark the blob as pinned — it will NEVER be removed by gc(). Idempotent:
   *  calling pin() on an already-pinned blob is a no-op. */
  pin(handle: BlobHandle): Promise<void>;

  /** Set (or overwrite) the GC policy for a handle.
   *  A `{ kind: "pin" }` policy is equivalent to calling pin().
   *  A `{ kind: "ttl" }` policy replaces any prior pin state — the blob
   *  becomes unpinned and will be deleted by gc() after expiresAt. */
  gcPolicy(handle: BlobHandle, policy: GcPolicy): Promise<void>;

  /** Run GC: delete all non-pinned, expired blobs. Returns the count of
   *  blobs actually removed. `now` is a caller-provided epoch ms timestamp
   *  (typically Date.now()) so the test can control time. */
  gc(now: number): Promise<number>;
}
