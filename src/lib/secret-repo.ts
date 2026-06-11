import { eq, and, sql, isNull, isNotNull, desc, inArray } from "drizzle-orm";
import type { PgDatabase } from "../db/pg/pool";
import {
  tenantSecret,
  secretVersion,
  secretAccessPolicy,
} from "../db/pg/app-schema";
import { encrypt, decrypt, decryptWithFallback, SecretError, PROVIDER_API_KEYS } from "./crypto";
import type { Logger } from "./logger";
import type { AppContext } from "./resolve-context";

/**
 * Read filter: a secret is live unless explicitly `disabled`/`revoked`. A NULL
 * status means active (legacy/pre-lifecycle rows). Returned as a fresh fragment
 * per call so it can be composed into multiple `and(...)` clauses without
 * sharing a builder node. EVERY value-returning read path must apply this, or a
 * disabled secret leaks at the one unfiltered path.
 */
const activeStatusFilter = () =>
  sql`(${tenantSecret.status} = 'active' OR ${tenantSecret.status} IS NULL)`;

export type SecretRow = {
  id: string;
  organizationId: string;
  key: string;
  createdAt: Date;
  createdByUserId: string;
};

export type SecretListItem = {
  key: string;
  createdAt: Date;
  updatedAt: Date;
  repoOwner?: string | null;
  repoName?: string | null;
  excludedRepos?: string | null;
  /** Lifecycle status; null means active (legacy rows). Surfaced so operators
   *  can see and re-enable disabled/revoked secrets without a value read. */
  status?: "active" | "disabled" | "revoked" | null;
  /** Scope tuple. 'org' is ambient org-level; team/environment/user/run are
   *  scope-specific (they share repoOwner == null but must not be treated as
   *  ambient). Selected by list() so callers can distinguish them. */
  scopeType?: string | null;
  scopeId?: string | null;
};

/** Options for the secret repo's `list`: filter by repo, by org/repo scope, or by
 *  a specific non-org scope (team/environment/user). */
export type SecretListOptions = {
  repoOwner?: string;
  repoName?: string;
  scope?: "org" | "repo";
  /** Filter by specific non-org/repo scope type. Requires scopeType + scopeScopeId. */
  scopeType?: ScopeType;
  scopeScopeId?: string;
};

/** Options for the secret repo's `delete`: target a repo-scoped or non-org-scoped
 *  secret (omit for org-level). */
export type SecretDeleteOptions = {
  repoOwner?: string;
  repoName?: string;
  /** Scope type for non-repo, non-org deletions (team/environment/user). */
  scopeType?: ScopeType;
  /** Scope id for non-repo, non-org deletions (teamId/environmentProfileId/userId). */
  scopeScopeId?: string;
};

/** The generalized secret scope types, in precedence order (later wins on key collision). */
export const SCOPE_PRECEDENCE = [
  "org",
  "team",
  "repo",
  "environment",
  "user",
  "run",
] as const;

export type ScopeType = (typeof SCOPE_PRECEDENCE)[number];

/** Rank of a scope_type for precedence sorting (lower = applied first, higher = wins). */
const SCOPE_RANK: Record<ScopeType, number> = SCOPE_PRECEDENCE.reduce(
  (acc, type, idx) => {
    acc[type] = idx;
    return acc;
  },
  {} as Record<ScopeType, number>,
);

/** The principal a secret access policy can grant a capability to. */
export type AccessPrincipal = {
  type: "role" | "team" | "user";
  id: string;
};

/** The capabilities an access policy can grant. */
export type SecretCapability = "read_metadata" | "use_runtime";

/** Shape of a stored access-policy row, narrowed to what allowlist checks need. */
type PolicyRow = { capability: string; principalType: string; principalId: string };

/**
 * Allowlist test: do `principalKeys` (`"type:id"`) satisfy any policy that grants
 * `capability`? Pure — shared by checkAccessPolicy and the runtime resolver so the
 * two never drift.
 */
function principalSatisfiesPolicies(
  policies: readonly PolicyRow[],
  capability: SecretCapability,
  principalKeys: ReadonlySet<string>,
): boolean {
  return policies.some(
    (p) =>
      p.capability === capability &&
      principalKeys.has(`${p.principalType}:${p.principalId}`),
  );
}

/** Parse and normalize a repo slug like "owner/name". Returns [owner, name] or null if malformed. */
export function parseRepoSlug(slug: string): [string, string] | null {
  const trimmed = slug.trim();
  if (!trimmed) return null;
  const parts = trimmed.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!owner || !name) return null;
  return [owner, name];
}

/** Parse excluded_repos JSON string into normalized slugs. Throws on duplicates or malformed entries. */
export function parseExcludedRepos(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("excluded_repos must be a valid JSON array of 'owner/name' strings");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("excluded_repos must be a JSON array");
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    if (typeof entry !== "string") {
      throw new Error(`excluded_repos entry must be a string, got ${typeof entry}`);
    }
    const result = parseRepoSlug(entry);
    if (!result) {
      throw new Error(`Malformed repo slug in excluded_repos: '${entry}'`);
    }
    const slug = `${result[0]}/${result[1]}`;
    if (seen.has(slug)) {
      throw new Error(`Duplicate exclusion: '${slug}'`);
    }
    seen.add(slug);
    normalized.push(slug);
  }
  return normalized;
}

/**
 * A reference to a scope a secret may be withheld from, encoded in the
 * `exclusions` JSON column as "scopeType:scopeId" (or bare "scopeType" for
 * the org scope which has a null scope_id). Mirrors the legacy
 * excluded_repos contract (a list of repo slugs) but generalized.
 */
export type ScopeRef = { scopeType: ScopeType; scopeId: string | null };

/** Parse the per-row `exclusions` JSON column into normalized scope refs. */
export function parseExclusions(raw: string | null | undefined): ScopeRef[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const refs: ScopeRef[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string") continue;
    const idx = entry.indexOf(":");
    if (idx === -1) {
      // Legacy excluded_repos rows are backfilled verbatim as bare "owner/name"
      // slugs (no scopeType prefix). Normalize those to repo refs so exclusions
      // carried over from the pre-0013 excluded_repos column still apply.
      if (entry.includes("/")) {
        refs.push({ scopeType: "repo", scopeId: entry });
      } else {
        refs.push({ scopeType: entry as ScopeType, scopeId: null });
      }
    } else {
      refs.push({
        scopeType: entry.slice(0, idx) as ScopeType,
        scopeId: entry.slice(idx + 1),
      });
    }
  }
  return refs;
}

/** The resolution target: which concrete scope ids a run/request is bound to. */
export type SecretTarget = {
  repoOwner?: string;
  repoName?: string;
  environmentId?: string;
  teamId?: string;
  userId?: string;
  runId?: string;
  /**
   * The initiating run's principals (user + role + team). When provided,
   * getEffectiveSecrets enforces per-secret access policies: a secret carrying
   * any `use_runtime` policy rows is injected ONLY if one of these principals is
   * on its allowlist. Omitted (e.g. the getEffectiveForRepo shim / list paths) →
   * no policy narrowing, role grants are the only gate.
   */
  principals?: readonly AccessPrincipal[];
};

export type SecretRepoOptions = {
  /** Previous encryption key for rotation fallback. */
  previousKey?: string;
  /** Logger for key rotation diagnostics. */
  logger?: Logger;
};

export function createSecretRepo(
  db: PgDatabase,
  options?: SecretRepoOptions,
) {
  /**
   * Build the ordered list of applicable (scope_type, scope_id) selectors for a
   * resolution target. Order is precedence order (org first … run last); the
   * later entries win on key collision during merge.
   */
  function applicableScopes(target: SecretTarget): ScopeRef[] {
    const scopes: ScopeRef[] = [{ scopeType: "org", scopeId: null }];
    if (target.teamId) {
      scopes.push({ scopeType: "team", scopeId: target.teamId });
    }
    if (target.repoOwner && target.repoName) {
      scopes.push({
        scopeType: "repo",
        scopeId: `${target.repoOwner}/${target.repoName}`,
      });
    }
    if (target.environmentId) {
      scopes.push({ scopeType: "environment", scopeId: target.environmentId });
    }
    if (target.userId) {
      scopes.push({ scopeType: "user", scopeId: target.userId });
    }
    if (target.runId) {
      scopes.push({ scopeType: "run", scopeId: target.runId });
    }
    return scopes;
  }

  return {
    /**
     * Encrypt and store a secret value for an organization.
     * If the key already exists for the same scope, it is overwritten in place.
     * Every write also appends an immutable `secret_versions` row (monotonic
     * version per secret_id) capturing the ciphertext written.
     *
     * Optionally scope to a repo or set excluded_repos for org-level secrets.
     */
    async set(
      ctx: AppContext,
      encryptionKey: string,
      input: {
        key: string;
        value: string;
        repoOwner?: string;
        repoName?: string;
        excludedRepos?: string[];
        /**
         * Explicit non-org/repo scope (team | environment | user). Mutually
         * exclusive with repoOwner/repoName; ignored when those are set. The
         * caller is responsible for validating that `id` belongs to the org.
         */
        scope?: { type: ScopeType; id: string };
      },
    ): Promise<void> {
      // Resolve the target scope. Repo params take precedence (legacy path),
      // then an explicit generic scope, else org.
      let scopeType: ScopeType;
      let scopeId: string | null;
      let repoOwner: string | null = null;
      let repoName: string | null = null;
      if (input.repoOwner && input.repoName) {
        scopeType = "repo";
        scopeId = `${input.repoOwner}/${input.repoName}`;
        repoOwner = input.repoOwner;
        repoName = input.repoName;
      } else if (input.scope) {
        scopeType = input.scope.type;
        scopeId = input.scope.id;
      } else {
        scopeType = "org";
        scopeId = null;
      }
      const isOrg = scopeType === "org";

      const encrypted = await encrypt(
        encryptionKey,
        ctx.organizationId,
        input.value,
      );

      // excluded_repos / exclusions only apply to org-level secrets.
      const excludedReposStr =
        isOrg && input.excludedRepos ? JSON.stringify(input.excludedRepos) : null;
      const exclusionsStr =
        isOrg && input.excludedRepos && input.excludedRepos.length > 0
          ? JSON.stringify(input.excludedRepos.map((slug) => `repo:${slug}`))
          : null;

      // Upsert keyed on the FULL scope tuple (org, scope_type, scope_id, key).
      // Keying on repo_owner alone would collide org and team/env/user rows
      // (all of which have repo_owner IS NULL).
      const conditions = [
        eq(tenantSecret.organizationId, ctx.organizationId),
        eq(tenantSecret.key, input.key),
        eq(tenantSecret.scopeType, scopeType),
        scopeId === null
          ? isNull(tenantSecret.scopeId)
          : eq(tenantSecret.scopeId, scopeId),
      ];

      const updated = await db
        .update(tenantSecret)
        .set({
          encryptedValue: encrypted.encryptedValue,
          keyVersion: encrypted.keyVersion,
          keyId: encrypted.keyId,
          iv: encrypted.iv,
          tag: encrypted.tag,
          // Writing a new value reactivates a previously disabled/revoked secret:
          // the live value is being replaced, so it is active again.
          status: "active",
          updatedAt: new Date(),
          ...(isOrg ? { excludedRepos: excludedReposStr, exclusions: exclusionsStr } : {}),
        })
        .where(and(...conditions))
        .returning();

      let secretId: string;
      if (updated.length === 0) {
        secretId = crypto.randomUUID();
        await db.insert(tenantSecret).values({
          id: secretId,
          organizationId: ctx.organizationId,
          key: input.key,
          encryptedValue: encrypted.encryptedValue,
          keyVersion: encrypted.keyVersion,
          keyId: encrypted.keyId,
          iv: encrypted.iv,
          tag: encrypted.tag,
          status: "active",
          scopeType,
          scopeId,
          createdByUserId: ctx.userId,
          repoOwner,
          repoName,
          excludedRepos: excludedReposStr,
          exclusions: exclusionsStr,
        });
      } else {
        secretId = updated[0].id;
      }

      await this.appendVersion(ctx, secretId, encrypted, null);
    },

    /**
     * Append an immutable version row for a secret. Version numbers are
     * monotonic per secret_id. Never mutates an existing version row.
     */
    async appendVersion(
      ctx: AppContext,
      secretId: string,
      encrypted: {
        encryptedValue: string;
        keyVersion: number;
        keyId: string;
        iv: string;
        tag: string;
      },
      rotatedReason: string | null,
    ): Promise<number> {
      const latest = await db.query.secretVersion.findFirst({
        where: eq(secretVersion.secretId, secretId),
        orderBy: desc(secretVersion.version),
        columns: { version: true },
      });
      const nextVersion = (latest?.version ?? 0) + 1;

      await db.insert(secretVersion).values({
        id: crypto.randomUUID(),
        organizationId: ctx.organizationId,
        secretId,
        version: nextVersion,
        encryptedValue: encrypted.encryptedValue,
        keyVersion: encrypted.keyVersion,
        keyId: encrypted.keyId,
        iv: encrypted.iv,
        tag: encrypted.tag,
        createdByUserId: ctx.userId,
        rotatedReason,
      });

      return nextVersion;
    },

    /**
     * Restore a prior version's ciphertext as the live value on tenant_secret,
     * and record the restore as a new version row (so history stays append-only).
     * Returns the new (post-restore) version number, or null if the target
     * version/secret was not found for this org.
     */
    async rollback(
      ctx: AppContext,
      secretId: string,
      version: number,
    ): Promise<number | null> {
      const target = await db.query.secretVersion.findFirst({
        where: and(
          eq(secretVersion.organizationId, ctx.organizationId),
          eq(secretVersion.secretId, secretId),
          eq(secretVersion.version, version),
        ),
      });
      if (!target) return null;

      const restored = await db
        .update(tenantSecret)
        .set({
          encryptedValue: target.encryptedValue,
          keyVersion: target.keyVersion,
          keyId: target.keyId,
          iv: target.iv,
          tag: target.tag,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(tenantSecret.organizationId, ctx.organizationId),
            eq(tenantSecret.id, secretId),
          ),
        )
        .returning();
      if (restored.length === 0) return null;

      return this.appendVersion(
        ctx,
        secretId,
        {
          encryptedValue: target.encryptedValue,
          keyVersion: target.keyVersion,
          keyId: target.keyId,
          iv: target.iv,
          tag: target.tag,
        },
        `rollback_to_v${version}`,
      );
    },

    /**
     * Retrieve and decrypt a secret value for an organization.
     * Returns null if the key does not exist.
     */
    async get(
      ctx: AppContext,
      encryptionKey: string,
      key: string,
    ): Promise<string | null> {
      const row = await db.query.tenantSecret.findFirst({
        where: and(
          eq(tenantSecret.organizationId, ctx.organizationId),
          eq(tenantSecret.key, key),
          isNull(tenantSecret.repoOwner),
          activeStatusFilter(),
        ),
      });

      if (!row) return null;

      return decrypt(encryptionKey, ctx.organizationId, {
        encryptedValue: row.encryptedValue,
        iv: row.iv,
        tag: row.tag,
      });
    },

    /**
     * List all secret keys for an organization (no values returned).
     * Optionally filter by repo scope or org-level only.
     */
    async list(
      ctx: AppContext,
      options?: SecretListOptions,
    ): Promise<SecretListItem[]> {
      const conditions = [eq(tenantSecret.organizationId, ctx.organizationId)];

      if (options?.repoOwner && options?.repoName) {
        conditions.push(eq(tenantSecret.repoOwner, options.repoOwner));
        conditions.push(eq(tenantSecret.repoName, options.repoName));
      } else if (options?.scopeType && options?.scopeScopeId) {
        conditions.push(eq(tenantSecret.scopeType, options.scopeType));
        conditions.push(eq(tenantSecret.scopeId, options.scopeScopeId));
      } else if (options?.scope === "org") {
        conditions.push(isNull(tenantSecret.repoOwner));
      } else if (options?.scope === "repo") {
        conditions.push(isNotNull(tenantSecret.repoOwner));
      }

      const rows = await db.query.tenantSecret.findMany({
        where: and(...conditions),
        columns: {
          key: true,
          createdAt: true,
          updatedAt: true,
          repoOwner: true,
          repoName: true,
          excludedRepos: true,
          scopeType: true,
          scopeId: true,
          status: true,
        },
      });
      return rows as SecretListItem[];
    },

    /**
     * Delete a secret key for an organization.
     * Optionally scoped to a specific repo.
     * Returns true if a row was deleted, false if not found.
     */
    async delete(
      ctx: AppContext,
      key: string,
      options?: SecretDeleteOptions,
    ): Promise<boolean> {
      const conditions = [
        eq(tenantSecret.organizationId, ctx.organizationId),
        eq(tenantSecret.key, key),
      ];
      if (options?.repoOwner && options?.repoName) {
        conditions.push(eq(tenantSecret.repoOwner, options.repoOwner));
        conditions.push(eq(tenantSecret.repoName, options.repoName));
      } else if (options?.scopeType && options?.scopeScopeId) {
        conditions.push(eq(tenantSecret.scopeType, options.scopeType));
        conditions.push(eq(tenantSecret.scopeId, options.scopeScopeId));
      } else {
        conditions.push(isNull(tenantSecret.repoOwner));
      }

      const result = await db
        .delete(tenantSecret)
        .where(and(...conditions))
        .returning();
      return result.length > 0;
    },

    /**
     * Set a secret's lifecycle status (active/disabled/revoked) WITHOUT deleting
     * it — the disable/revoke entry point. Mutates the single per-scope-tuple row
     * in place (never inserts a status-discriminated duplicate, which would trip
     * the partial unique indexes). Scope resolution mirrors delete(): repo params,
     * else an explicit scope tuple, else the org/non-repo row. Returns true if a
     * row changed, false if no matching secret was found.
     */
    async setStatus(
      ctx: AppContext,
      key: string,
      status: "active" | "disabled" | "revoked",
      options?: {
        repoOwner?: string;
        repoName?: string;
        /** Scope type for non-repo, non-org targets (team/environment/user). */
        scopeType?: ScopeType;
        /** Scope id for non-repo, non-org targets (teamId/environmentProfileId/userId). */
        scopeScopeId?: string;
      },
    ): Promise<boolean> {
      const conditions = [
        eq(tenantSecret.organizationId, ctx.organizationId),
        eq(tenantSecret.key, key),
      ];
      if (options?.repoOwner && options?.repoName) {
        conditions.push(eq(tenantSecret.repoOwner, options.repoOwner));
        conditions.push(eq(tenantSecret.repoName, options.repoName));
      } else if (options?.scopeType && options?.scopeScopeId) {
        conditions.push(eq(tenantSecret.scopeType, options.scopeType));
        conditions.push(eq(tenantSecret.scopeId, options.scopeScopeId));
      } else {
        conditions.push(isNull(tenantSecret.repoOwner));
      }

      const updated = await db
        .update(tenantSecret)
        .set({ status, updatedAt: new Date() })
        .where(and(...conditions))
        .returning();
      return updated.length > 0;
    },

    /**
     * Retrieve and decrypt all secrets for an organization.
     * Returns a record of key -> decrypted value.
     * Provider keys (ANTHROPIC_API_KEY, etc.) that fail decryption throw.
     * Non-provider keys that fail decryption are silently skipped.
     * Key rotation: if ENCRYPTION_KEY_PREVIOUS is set, it's tried as fallback.
     */
    async getAllDecrypted(
      ctx: AppContext,
      encryptionKey: string,
      previousKey?: string,
    ): Promise<Record<string, string>> {
      const rows = await db.query.tenantSecret.findMany({
        where: and(
          eq(tenantSecret.organizationId, ctx.organizationId),
          activeStatusFilter(),
        ),
      });

      const result: Record<string, string> = {};
      for (const row of rows) {
        try {
          const decrypted = await decryptWithFallback(
            encryptionKey,
            previousKey,
            ctx.organizationId,
            {
              encryptedValue: row.encryptedValue,
              iv: row.iv,
              tag: row.tag,
            },
          );
          if (decrypted.usedKey === "previous" && options?.logger) {
            options.logger.info("secrets.key_rotation_fallback", {
              key: row.key,
              organization_id: ctx.organizationId,
            });
          }
          result[row.key] = decrypted.value;
        } catch (error) {
          if (PROVIDER_API_KEYS.has(row.key)) {
            // Provider key decryption failure must halt spawn
            throw SecretError.fromDecryptError(error, ctx.organizationId);
          }
          // Non-provider secrets that fail decryption are skipped
        }
      }
      return result;
    },

    /**
     * Retrieve repo-scoped secrets for a specific repository.
     * Returns a record of key -> decrypted value.
     * Provider keys that fail decryption throw.
     */
    async getRepoScoped(
      ctx: AppContext,
      encryptionKey: string,
      repoOwner: string,
      repoName: string,
      previousKey?: string,
    ): Promise<Record<string, string>> {
      const rows = await db.query.tenantSecret.findMany({
        where: and(
          eq(tenantSecret.organizationId, ctx.organizationId),
          eq(tenantSecret.repoOwner, repoOwner),
          eq(tenantSecret.repoName, repoName),
          activeStatusFilter(),
        ),
      });

      const result: Record<string, string> = {};
      for (const row of rows) {
        try {
          const decrypted = await decryptWithFallback(
            encryptionKey,
            previousKey,
            ctx.organizationId,
            {
              encryptedValue: row.encryptedValue,
              iv: row.iv,
              tag: row.tag,
            },
          );
          if (decrypted.usedKey === "previous" && options?.logger) {
            options.logger.info("secrets.key_rotation_fallback", {
              key: row.key,
              organization_id: ctx.organizationId,
            });
          }
          result[row.key] = decrypted.value;
        } catch (error) {
          if (PROVIDER_API_KEYS.has(row.key)) {
            throw SecretError.fromDecryptError(error, ctx.organizationId);
          }
        }
      }
      return result;
    },

    /**
     * Resolve the effective decrypted secret set for a target across all six
     * scopes (org → team → repo → environment → user → run). Precedence:
     * later scopes win on key collision.
     *
     * For each candidate row we honor its per-row `exclusions` (a JSON list of
     * "scopeType:scopeId" refs the secret is withheld from): if any applicable
     * scope of the target matches an exclusion, that row is skipped.
     *
     * Decryption uses decryptWithFallback (key rotation) and the provider-key
     * fail-hard contract: a provider key that won't decrypt halts (throws);
     * non-provider keys that fail decryption are skipped.
     */
    async getEffectiveSecrets(
      ctx: AppContext,
      encryptionKey: string,
      target: SecretTarget,
      previousKey?: string,
    ): Promise<Record<string, string>> {
      const scopes = applicableScopes(target);

      // Build the set of (scope_type, scope_id) selectors this target matches.
      const scopeMatchers = scopes.map((s) =>
        s.scopeId === null
          ? and(
              eq(tenantSecret.scopeType, s.scopeType),
              isNull(tenantSecret.scopeId),
            )
          : and(
              eq(tenantSecret.scopeType, s.scopeType),
              eq(tenantSecret.scopeId, s.scopeId),
            ),
      );

      const rows = await db.query.tenantSecret.findMany({
        where: and(
          eq(tenantSecret.organizationId, ctx.organizationId),
          sql`(${tenantSecret.scopeType} IS NOT NULL)`,
          // Disabled/revoked secrets are never injected into a sandbox.
          activeStatusFilter(),
          // OR across all applicable scope selectors.
          scopeMatchers.length === 1
            ? scopeMatchers[0]
            : sql.join(
                scopeMatchers.map((m) => sql`(${m})`),
                sql` OR `,
              ),
        ),
      });

      // Refs the target itself represents — used to test row exclusions.
      const targetRefKeys = new Set(
        scopes.map((s) => `${s.scopeType}:${s.scopeId ?? ""}`),
      );

      // Per-secret access-policy narrowing (use_runtime). Only when the caller
      // supplies the run's principals; one batched query keyed by secret id.
      const principalKeys = new Set(
        (target.principals ?? []).map((p) => `${p.type}:${p.id}`),
      );
      const policiesBySecret = new Map<string, PolicyRow[]>();
      if (target.principals && rows.length > 0) {
        const policyRows = await db.query.secretAccessPolicy.findMany({
          where: and(
            eq(secretAccessPolicy.organizationId, ctx.organizationId),
            inArray(
              secretAccessPolicy.secretId,
              rows.map((r) => r.id),
            ),
          ),
        });
        for (const p of policyRows) {
          const list = policiesBySecret.get(p.secretId) ?? [];
          list.push(p);
          policiesBySecret.set(p.secretId, list);
        }
      }

      // Sort by scope precedence so lower-ranked scopes apply first and
      // higher-ranked scopes overwrite (later wins).
      const ordered = [...rows].sort(
        (a, b) =>
          (SCOPE_RANK[(a.scopeType ?? "org") as ScopeType] ?? 0) -
          (SCOPE_RANK[(b.scopeType ?? "org") as ScopeType] ?? 0),
      );

      const result: Record<string, string> = {};
      for (const row of ordered) {
        // Per-row exclusions: skip if this row is withheld from any scope the
        // target matches.
        const exclusions = parseExclusions(row.exclusions);
        if (exclusions.length > 0) {
          const excluded = exclusions.some((ex) =>
            targetRefKeys.has(`${ex.scopeType}:${ex.scopeId ?? ""}`),
          );
          if (excluded) continue;
        }

        // Access-policy narrowing (per-capability): a secret that carries any
        // use_runtime policy row is withheld unless one of the run's principals
        // is on its use_runtime allowlist. Policies for other capabilities
        // (e.g. read_metadata) do not gate runtime injection.
        if (target.principals) {
          const rowPolicies = policiesBySecret.get(row.id);
          const hasRuntimePolicy = rowPolicies?.some(
            (p) => p.capability === "use_runtime",
          );
          if (
            hasRuntimePolicy &&
            !principalSatisfiesPolicies(rowPolicies!, "use_runtime", principalKeys)
          ) {
            continue;
          }
        }

        try {
          const decrypted = await decryptWithFallback(
            encryptionKey,
            previousKey,
            ctx.organizationId,
            {
              encryptedValue: row.encryptedValue,
              iv: row.iv,
              tag: row.tag,
            },
          );
          if (decrypted.usedKey === "previous" && options?.logger) {
            options.logger.info("secrets.key_rotation_fallback", {
              key: row.key,
              organization_id: ctx.organizationId,
            });
          }
          result[row.key] = decrypted.value;
        } catch (error) {
          if (PROVIDER_API_KEYS.has(row.key)) {
            throw SecretError.fromDecryptError(error, ctx.organizationId);
          }
          // Non-provider secrets that fail decryption are skipped.
        }
      }

      return result;
    },

    /**
     * Get effective secrets for a repo: (org secrets - exclusions) + repo secrets.
     * Repo-scoped values win on collision with org-level keys.
     *
     * THIN SHIM over getEffectiveSecrets so existing callers/tests keep passing.
     */
    async getEffectiveForRepo(
      ctx: AppContext,
      encryptionKey: string,
      repoOwner: string,
      repoName: string,
      previousKey?: string,
    ): Promise<Record<string, string>> {
      return this.getEffectiveSecrets(
        ctx,
        encryptionKey,
        { repoOwner, repoName },
        previousKey,
      );
    },

    /**
     * Decide whether a principal holds a capability on a secret.
     *
     * Allowlist-narrowing semantics, scoped PER CAPABILITY: if any
     * secret_access_policies rows exist for the secret *for this capability*,
     * only listed principals are granted it (`hasPolicies: true`, `allowed`
     * authoritative). Policies for a different capability are ignored here, so a
     * read_metadata allowlist never gates use_runtime (and vice-versa). Callers
     * fall back to role grants only when this returns `{ hasPolicies: false }`.
     */
    async checkAccessPolicy(
      ctx: AppContext,
      secretId: string,
      capability: SecretCapability,
      principals: AccessPrincipal[],
    ): Promise<{ hasPolicies: boolean; allowed: boolean }> {
      const policies = await db.query.secretAccessPolicy.findMany({
        where: and(
          eq(secretAccessPolicy.organizationId, ctx.organizationId),
          eq(secretAccessPolicy.secretId, secretId),
          eq(secretAccessPolicy.capability, capability),
        ),
      });

      if (policies.length === 0) {
        // No allowlist for this capability -> defer to role grants.
        return { hasPolicies: false, allowed: false };
      }

      const principalKeys = new Set(
        principals.map((p) => `${p.type}:${p.id}`),
      );
      const allowed = principalSatisfiesPolicies(policies, capability, principalKeys);

      return { hasPolicies: true, allowed };
    },
  };
}
