import { eq, and } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { tenantSecret } from "../db/app-schema";
import { encrypt, decrypt } from "./crypto";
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
};

export function createSecretRepo(db: DrizzleD1Database<Schema>) {
  return {
    /**
     * Encrypt and store a secret value for an organization.
     * If the key already exists, it is overwritten.
     */
    async set(
      ctx: AppContext,
      encryptionKey: string,
      input: { key: string; value: string },
    ): Promise<void> {
      const encrypted = await encrypt(
        encryptionKey,
        ctx.organizationId,
        input.value,
      );

      await db
        .insert(tenantSecret)
        .values({
          id: crypto.randomUUID(),
          organizationId: ctx.organizationId,
          key: input.key,
          encryptedValue: encrypted.encryptedValue,
          keyVersion: encrypted.keyVersion,
          keyId: encrypted.keyId,
          iv: encrypted.iv,
          tag: encrypted.tag,
          createdByUserId: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [tenantSecret.organizationId, tenantSecret.key],
          set: {
            encryptedValue: encrypted.encryptedValue,
            keyVersion: encrypted.keyVersion,
            keyId: encrypted.keyId,
            iv: encrypted.iv,
            tag: encrypted.tag,
            updatedAt: new Date(),
          },
        });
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
     */
    async list(ctx: AppContext): Promise<SecretListItem[]> {
      const rows = await db.query.tenantSecret.findMany({
        where: eq(tenantSecret.organizationId, ctx.organizationId),
        columns: {
          key: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      return rows;
    },

    /**
     * Delete a secret key for an organization.
     * Returns true if a row was deleted, false if not found.
     */
    async delete(ctx: AppContext, key: string): Promise<boolean> {
      const result = await db
        .delete(tenantSecret)
        .where(
          and(
            eq(tenantSecret.organizationId, ctx.organizationId),
            eq(tenantSecret.key, key),
          ),
        )
        .returning();
      return result.length > 0;
    },

    /**
     * Retrieve and decrypt all secrets for an organization.
     * Returns a record of key -> decrypted value.
     * Keys that fail decryption are silently skipped.
     */
    async getAllDecrypted(
      ctx: AppContext,
      encryptionKey: string,
    ): Promise<Record<string, string>> {
      const rows = await db.query.tenantSecret.findMany({
        where: eq(tenantSecret.organizationId, ctx.organizationId),
      });

      const result: Record<string, string> = {};
      for (const row of rows) {
        try {
          const decrypted = await decrypt(encryptionKey, ctx.organizationId, {
            encryptedValue: row.encryptedValue,
            iv: row.iv,
            tag: row.tag,
          });
          result[row.key] = decrypted;
        } catch {
          // Skip secrets that fail decryption (key rotation, corruption, etc.)
          // Log silently or consider adding structured logging here
        }
      }
      return result;
    },
  };
}
