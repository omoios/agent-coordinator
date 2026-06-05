/**
 * FakeSecrets — in-memory SecretsManager for tests (architecture-ports.md §6).
 *
 * Storage is a `Map<string, string>` keyed by `"${tenantId}\0${key}"`.
 * Every operation is tenant-scoped: get/list/delete only ever see the ref's
 * tenant.  `set` / `get` / `delete` throw `TypeError` when the key fails
 * `isValidSecretKey`.
 */

import type { SecretsManager, SecretRef, EphemeralCred } from "./secrets-manager";
import { isValidSecretKey } from "./secrets-manager";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compositeKey(ref: SecretRef): string {
  return `${ref.tenantId}\0${ref.key}`;
}

function assertValidKey(ref: SecretRef): void {
  if (!isValidSecretKey(ref.key)) {
    throw new TypeError(`Invalid secret key: ${JSON.stringify(ref.key)}`);
  }
}


// ---------------------------------------------------------------------------
// Internal cred record
// ---------------------------------------------------------------------------

interface CredRecord {
  handle: string;
  value: string;
  scope: string;
  tenantId: string;
  expiresAt: number;
  revoked: boolean;
}

// ---------------------------------------------------------------------------
// Fake
// ---------------------------------------------------------------------------

export class FakeSecrets implements SecretsManager {
  readonly name = "fake";

  private readonly _store = new Map<string, string>();
  private readonly _creds = new Map<string, CredRecord>();
  private readonly _tenantCreds = new Map<string, Set<string>>();
  private _credCounter = 0;
  private readonly _now: () => number;

  /** Inject a custom clock via `opts.now`. */
  constructor(opts?: { now?: () => number }) {
    this._now = opts?.now ?? (() => Date.now());
  }

  // -- lifecycle (test helpers) -----------------------------------------------

  /** Remove every stored secret and credential. Used between tests. */
  reset(): void {
    this._store.clear();
    this._creds.clear();
    this._tenantCreds.clear();
    this._credCounter = 0;
  }

  // -- SecretsManager ---------------------------------------------------------

  async get(ref: SecretRef): Promise<string | null> {
    assertValidKey(ref);
    return this._store.get(compositeKey(ref)) ?? null;
  }

  async set(ref: SecretRef, value: string): Promise<void> {
    assertValidKey(ref);
    this._store.set(compositeKey(ref), value);
  }

  async list(scope: { tenantId: string }): Promise<string[]> {
    const prefix = `${scope.tenantId}\0`;
    const keys: string[] = [];
    for (const [composite] of this._store) {
      if (composite.startsWith(prefix)) {
        keys.push(composite.slice(prefix.length));
      }
    }
    return keys.sort();
  }

  async delete(ref: SecretRef): Promise<void> {
    assertValidKey(ref);
    this._store.delete(compositeKey(ref));
  }

  // -- Ephemeral credentials -------------------------------------------------

  async mint(
    tenantId: string,
    scope: string,
    ttlSeconds: number,
  ): Promise<EphemeralCred> {
    if (!scope || typeof scope !== "string" || !scope.trim()) {
      throw new TypeError("scope must be a non-empty string");
    }
    if (typeof ttlSeconds !== "number" || ttlSeconds <= 0 || !Number.isFinite(ttlSeconds)) {
      throw new TypeError("ttlSeconds must be a positive number");
    }

    const n = ++this._credCounter;
    const handle = `cred-${n}`;
    const value = `fake-secret-${n}`;
    const now = this._now();
    const expiresAt = now + ttlSeconds * 1000;

    const record: CredRecord = {
      handle,
      value,
      scope,
      tenantId,
      expiresAt,
      revoked: false,
    };

    this._creds.set(handle, record);
    let tenantSet = this._tenantCreds.get(tenantId);
    if (!tenantSet) {
      tenantSet = new Set();
      this._tenantCreds.set(tenantId, tenantSet);
    }
    tenantSet.add(handle);

    return { handle, value, scope, expiresAt };
  }

  async revoke(handle: string): Promise<void> {
    const record = this._creds.get(handle);
    if (record) {
      record.revoked = true;
    }
    // Idempotent no-op for unknown handles
  }

  /** Test helper: check whether a handle has been revoked. */
  isRevoked(handle: string): boolean {
    return this._creds.get(handle)?.revoked ?? false;
  }
}
