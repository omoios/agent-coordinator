/**
 * PgSecretsManager — the REAL adapter for the {@link SecretsManager} port,
 * backed by the Postgres `tenant_secret` store (per-tenant AES-GCM via
 * {@link createSecretRepo}). It is the production-grade counterpart to
 * {@link FakeSecrets}: both satisfy the same conformance suite, so the domain
 * can swap one for the other behind the port without changing a line of caller
 * code.
 *
 * Scope: this adapter speaks the port's flat `(tenantId, key)` contract, which
 * maps to ORG-scoped secrets (`scope_type = "org"`, `scope_id = null`). The
 * richer scope model (team → repo → environment → user → run) and the
 * capability/access-policy resolution stay in the domain ABOVE the port
 * (see SessionDO.resolveEffectiveTenantSecrets) — the port intentionally
 * exposes only the simple per-tenant CRUD surface.
 *
 * `createSecretRepo` is constructed per call, matching the existing convention
 * (the spawn path's `fetchTenantSecrets` and the `PUT /api/secrets` route both
 * build it per request) — it is a cheap closure factory, not a connection.
 */

import { createSecretRepo } from "../secret-repo";
import type { PgDatabase } from "../../db/pg/pool";
import { isValidSecretKey } from "./secrets-manager";
import type { SecretRef, SecretsManager } from "./secrets-manager";

export interface PgSecretsManagerOptions {
  /**
   * The user id recorded as `created_by` on writes. Defaults to `"system"`.
   * (The `tenant_secret.created_by_user_id` column carries no FK, so a synthetic
   * principal is safe here; per-secret access policies are enforced above the
   * port, not by this adapter.)
   */
  actorUserId?: string;
  /** Previous encryption key for rotation fallback (threaded to secret-repo). */
  previousKey?: string;
}

/** Throw a TypeError for keys that fail the port's key validation. */
function assertValidKey(ref: SecretRef): void {
  if (!isValidSecretKey(ref.key)) {
    throw new TypeError(`Invalid secret key: ${JSON.stringify(ref.key)}`);
  }
}

export class PgSecretsManager implements SecretsManager {
  readonly name = "pg";

  readonly #db: PgDatabase;
  readonly #encryptionKey: string;
  readonly #actorUserId: string;
  readonly #previousKey: string | undefined;

  constructor(db: PgDatabase, encryptionKey: string, opts?: PgSecretsManagerOptions) {
    this.#db = db;
    this.#encryptionKey = encryptionKey;
    this.#actorUserId = opts?.actorUserId ?? "system";
    this.#previousKey = opts?.previousKey;
  }

  #repo() {
    return createSecretRepo(this.#db, { previousKey: this.#previousKey });
  }

  #ctx(tenantId: string) {
    return { userId: this.#actorUserId, organizationId: tenantId };
  }

  async get(ref: SecretRef): Promise<string | null> {
    assertValidKey(ref);
    return this.#repo().get(this.#ctx(ref.tenantId), this.#encryptionKey, ref.key);
  }

  async set(ref: SecretRef, value: string): Promise<void> {
    assertValidKey(ref);
    await this.#repo().set(this.#ctx(ref.tenantId), this.#encryptionKey, {
      key: ref.key,
      value,
    });
  }

  async list(scope: { tenantId: string }): Promise<string[]> {
    const items = await this.#repo().list(this.#ctx(scope.tenantId), { scope: "org" });
    return items.map((item) => item.key);
  }

  async delete(ref: SecretRef): Promise<void> {
    assertValidKey(ref);
    await this.#repo().delete(this.#ctx(ref.tenantId), ref.key);
  }
}
