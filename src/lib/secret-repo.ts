import { eq, and, sql, isNull, isNotNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { tenantSecret } from "../db/app-schema";
import { encrypt, decrypt, decryptWithFallback, SecretError, PROVIDER_API_KEYS } from "./crypto";
import type { Logger } from "./logger";
import type { AppContext } from "./resolve-context";
import type { Schema } from "../db/schema";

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
};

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

export type SecretRepoOptions = {
  /** Previous encryption key for rotation fallback. */
  previousKey?: string;
  /** Logger for key rotation diagnostics. */
  logger?: Logger;
};

export function createSecretRepo(
  db: DrizzleD1Database<Schema>,
  options?: SecretRepoOptions,
) {
  return {
    /**
     * Encrypt and store a secret value for an organization.
     * If the key already exists, it is overwritten.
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
      },
    ): Promise<void> {
      const encrypted = await encrypt(
        encryptionKey,
        ctx.organizationId,
        input.value,
      );

      const isRepoScoped = input.repoOwner && input.repoName;
      const excludedReposStr = input.excludedRepos
        ? JSON.stringify(input.excludedRepos)
        : null;

      // Build the WHERE clause for the upsert update.
      // For org-level secrets: match on org + key + repoOwner IS NULL
      // For repo-scoped secrets: match on org + key + repoOwner + repoName
      const conditions = [
        eq(tenantSecret.organizationId, ctx.organizationId),
        eq(tenantSecret.key, input.key),
      ];
      if (isRepoScoped) {
        conditions.push(eq(tenantSecret.repoOwner, input.repoOwner!));
        conditions.push(eq(tenantSecret.repoName, input.repoName!));
      } else {
        conditions.push(isNull(tenantSecret.repoOwner));
      }

      const updated = await db
        .update(tenantSecret)
        .set({
          encryptedValue: encrypted.encryptedValue,
          keyVersion: encrypted.keyVersion,
          keyId: encrypted.keyId,
          iv: encrypted.iv,
          tag: encrypted.tag,
          updatedAt: new Date(),
          ...(isRepoScoped ? {} : { excludedRepos: excludedReposStr }),
        })
        .where(and(...conditions))
        .returning();
      if (updated.length === 0) {
        await db.insert(tenantSecret).values({
          id: crypto.randomUUID(),
          organizationId: ctx.organizationId,
          key: input.key,
          encryptedValue: encrypted.encryptedValue,
          keyVersion: encrypted.keyVersion,
          keyId: encrypted.keyId,
          iv: encrypted.iv,
          tag: encrypted.tag,
          createdByUserId: ctx.userId,
          ...(isRepoScoped
            ? { repoOwner: input.repoOwner, repoName: input.repoName }
            : { excludedRepos: excludedReposStr }),
        });
      }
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
      options?: {
        repoOwner?: string;
        repoName?: string;
        scope?: "org" | "repo";
      },
    ): Promise<SecretListItem[]> {
      const conditions = [eq(tenantSecret.organizationId, ctx.organizationId)];

      if (options?.repoOwner && options?.repoName) {
        conditions.push(eq(tenantSecret.repoOwner, options.repoOwner));
        conditions.push(eq(tenantSecret.repoName, options.repoName));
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
        },
      });
      return rows;
    },

    /**
     * Delete a secret key for an organization.
     * Optionally scoped to a specific repo.
     * Returns true if a row was deleted, false if not found.
     */
    async delete(
      ctx: AppContext,
      key: string,
      options?: { repoOwner?: string; repoName?: string },
    ): Promise<boolean> {
      const conditions = [
        eq(tenantSecret.organizationId, ctx.organizationId),
        eq(tenantSecret.key, key),
      ];
      if (options?.repoOwner && options?.repoName) {
        conditions.push(eq(tenantSecret.repoOwner, options.repoOwner));
        conditions.push(eq(tenantSecret.repoName, options.repoName));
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
        where: eq(tenantSecret.organizationId, ctx.organizationId),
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
     * Get effective secrets for a repo: (org secrets - exclusions) + repo secrets.
     * Repo-scoped values win on collision with org-level keys.
     * Provider keys that fail decryption throw.
     */
    async getEffectiveForRepo(
      ctx: AppContext,
      encryptionKey: string,
      repoOwner: string,
      repoName: string,
      previousKey?: string,
    ): Promise<Record<string, string>> {
      const repoSlug = `${repoOwner}/${repoName}`;

      // Fetch all org-level secrets + repo-scoped secrets for this repo
      const rows = await db.query.tenantSecret.findMany({
        where: and(
          eq(tenantSecret.organizationId, ctx.organizationId),
          sql`(${tenantSecret.repoOwner} IS NULL OR (${tenantSecret.repoOwner} = ${repoOwner} AND ${tenantSecret.repoName} = ${repoName}))`,
        ),
      });

      const result: Record<string, string> = {};

      // Helper to decrypt a row with optional key rotation fallback
      const decryptRow = async (
        row: typeof rows[number],
      ): Promise<{ key: string; value: string }> => {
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
        return { key: row.key, value: decrypted.value };
      };

      // First pass: org-level secrets, applying exclusions
      for (const row of rows) {
        if (row.repoOwner !== null) continue; // skip repo-scoped for now

        // Check if this org secret is excluded for this repo
        if (row.excludedRepos) {
          try {
            const excluded: string[] = JSON.parse(row.excludedRepos);
            if (excluded.includes(repoSlug)) continue;
          } catch {
            // If excluded_repos is malformed, treat as no exclusions
          }
        }

        try {
          const decrypted = await decryptRow(row);
          result[decrypted.key] = decrypted.value;
        } catch (error) {
          if (PROVIDER_API_KEYS.has(row.key)) {
            throw SecretError.fromDecryptError(error, ctx.organizationId);
          }
        }
      }

      // Second pass: repo-scoped secrets override org-level on collision
      for (const row of rows) {
        if (row.repoOwner === null) continue;

        try {
          const decrypted = await decryptRow(row);
          result[decrypted.key] = decrypted.value;
        } catch (error) {
          if (PROVIDER_API_KEYS.has(row.key)) {
            throw SecretError.fromDecryptError(error, ctx.organizationId);
          }
        }
      }

      return result;
    },
  };
}
