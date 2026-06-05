/**
 * SecretsManager port — get/set/list/delete tenant-scoped secrets.
 *
 * Follows the ESO GenericStore convention (architecture-ports.md §6).
 * Every backend (FakeSecrets, AES-GCM+SQLite, Vault, cloud-SM) implements
 * this interface so the domain core never depends on a concrete secret store.
 *
 * Invariants:
 *   - `list` returns **keys only**, never values.
 *   - `set` / `get` / `delete` scope strictly to the ref's tenantId.
 *   - All mutation methods reject keys that fail `isValidSecretKey`.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SecretRef {
  tenantId: string;
  key: string;
}

/**
 * An ephemeral credential minted by the SecretsManager.
 *
 * `handle` is the revocation key, `value` is the actual secret,
 * `scope` describes the credential's purpose (e.g. a run id),
 * and `expiresAt` is a unix-epoch-millis expiry after which
 * the credential should be considered invalid.
 */
export interface EphemeralCred {
  handle: string;
  value: string;
  scope: string;
  expiresAt: number;
}

export interface SecretsManager {
  readonly name: string;

  /** Look up a secret by ref; returns `null` when the key does not exist. */
  get(ref: SecretRef): Promise<string | null>;

  /** Create or overwrite a secret. */
  set(ref: SecretRef, value: string): Promise<void>;

  /** Return every key for the given tenant — **never** their values. */
  list(scope: { tenantId: string }): Promise<string[]>;

  /** Remove a single secret. Succeeds even when the key does not exist. */
  delete(ref: SecretRef): Promise<void>;

  // -- Ephemeral credentials (optional) ------------------------------------

  /**
   * Mint an ephemeral credential scoped to a tenant.
   * The credential expires after ttlSeconds.
   */
  mint?(
    tenantId: string,
    scope: string,
    ttlSeconds: number,
  ): Promise<EphemeralCred>;

  /** Revoke an ephemeral credential by handle. Idempotent for unknown handles. */
  revoke?(handle: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Key validation (mirrors src/lib/mcp-config.ts validation)
// ---------------------------------------------------------------------------

/**
 * Reject control characters.
 * Covers 0x00–0x1F (C0 controls) plus 0x7F (DEL).
 */
const CONTROL_RE = /[\x00-\x1f\x7f]/;

/**
 * Allow only alphanumerics, underscore, dash, and dot.
 * Position-independent — the full key must consist exclusively of
 * these characters.
 */
const ALLOWED_CHARS_RE = /^[a-zA-Z0-9_.-]+$/;

/**
 * Reject `..` (path-traversal hazard, even when surrounded by allowed chars).
 */
const DOTDOT_RE = /\.\./;

/**
 * Return `true` when `key` is a valid secret key.
 *
 * A valid key:
 *  - is a non-empty string
 *  - contains no control characters
 *  - contains only alphanumerics, underscore, dash, and dot
 *  - does NOT contain `..`
 *
 * This rejects every value that could be used for shell injection,
 * path traversal, or env-var smuggling (mirrors mcp-config.ts validation).
 */
export function isValidSecretKey(key: string): boolean {
  if (typeof key !== "string" || key.length === 0) return false;
  if (CONTROL_RE.test(key)) return false;
  if (!ALLOWED_CHARS_RE.test(key)) return false;
  if (DOTDOT_RE.test(key)) return false;
  return true;
}
