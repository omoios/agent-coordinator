/**
 * Per-tenant AES-GCM encryption using Web Crypto API
 *
 * Key derivation: HKDF-expand(ENCRYPTION_KEY, organization_id) to produce
 * a per-tenant key. This ensures tenants cannot decrypt each other's data
 * even with the same master key.
 *
 * Key rotation: ENCRYPTION_KEY_PREVIOUS can be set as a fallback. When
 * decryption with the current key fails (e.g. data was encrypted before a
 * key rotation), the previous key is tried automatically. Logs which key
 * version succeeded so operators can verify rotation progress.
 */

const KEY_VERSION = 1;

/** Error codes for secret-related failures. */
export const SecretErrorCode = {
  /** Decryption of a stored secret failed (key mismatch, corruption). */
  DECRYPTION_FAILED: "secret_decryption_failed",
  /** A required provider key is missing (no env var, no DB row). */
  MISSING_PROVIDER_KEY: "missing_provider_key",
  /** Access to a repo-scoped secret was denied by exclusion rules. */
  REPO_SCOPE_DENIED: "repo_scope_denied",
  /** Tenant provider key conflicts with a shared/injected key. */
  SHARED_KEY_CONFLICT: "shared_key_conflict",
  /** Provider API rejected the credential (401/403). */
  PROVIDER_AUTH_FAILURE: "provider_auth_failure",
  /** Model string is invalid or unsupported. */
  INVALID_MODEL: "invalid_model",
  /** Snapshot credential is stale (previous tenant's auth). */
  STALE_SNAPSHOT_CREDENTIAL: "stale_snapshot_credential",
} as const;

export type SecretErrorCodeValue = (typeof SecretErrorCode)[keyof typeof SecretErrorCode];

/**
 * Application-level error for secret pipeline failures.
 * Carries a machine-readable code alongside the human message.
 */
export class SecretError extends Error {
  constructor(
    message: string,
    public readonly code: SecretErrorCodeValue,
  ) {
    super(message);
    this.name = "SecretError";
  }

  /** Create a SecretError from a decrypt operation error. */
  static fromDecryptError(error: unknown, organizationId: string): SecretError {
    const message =
      error instanceof Error
        ? `Decryption failed for org ${organizationId}: ${error.message}`
        : `Decryption failed for org ${organizationId}`;
    return new SecretError(message, SecretErrorCode.DECRYPTION_FAILED);
  }

  /** Create a SecretError for a missing provider API key. */
  static missingProviderKey(key: string): SecretError {
    return new SecretError(
      `Provider API key "${key}" is missing or not configured for this organization`,
      SecretErrorCode.MISSING_PROVIDER_KEY,
    );
  }
}

/** The set of provider API keys that, if missing or undecryptable, must halt spawn. */
export const PROVIDER_API_KEYS = new Set([
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "FIREWORKS_API_KEY",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "DEEPSEEK_API_KEY",
  "TOGETHER_API_KEY",
  "ZAI_API_KEY",
  "OLLAMA_API_KEY",
]);

function textEncoder(): TextEncoder {
  return new TextEncoder();
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = Number.parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Derive a per-tenant AES-GCM key using HKDF.
 *
 * Uses the master ENCRYPTION_KEY as HMAC key material and
 * organization_id as the salt/info for derivation.
 */
async function deriveTenantKey(
  encryptionKeyHex: string,
  organizationId: string,
): Promise<CryptoKey> {
  // Import the master key as HMAC key material for HKDF
  const masterKeyBytes = hexToBytes(encryptionKeyHex);
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    masterKeyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  // HKDF-expand: use organization_id as the info string
  const derivedKeyBits = await crypto.subtle.sign(
    "HMAC",
    hmacKey,
    textEncoder().encode(`tenant-secret-key:${organizationId}`),
  );

  // Import as AES-GCM key
  return crypto.subtle.importKey(
    "raw",
    derivedKeyBits,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Generate a key ID for the encryption key (SHA-256 hash of the master key).
 */
async function deriveKeyId(encryptionKeyHex: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    hexToBytes(encryptionKeyHex),
  );
  return bytesToHex(new Uint8Array(digest)).slice(0, 16);
}

export interface EncryptedPayload {
  encryptedValue: string; // base64 ciphertext
  iv: string; // base64 IV
  tag: string; // base64 auth tag (included in ciphertext by AES-GCM, stored separately for clarity)
  keyVersion: number;
  keyId: string;
}

/**
 * Encrypt a plaintext value for a specific organization.
 *
 * Returns the encrypted payload with IV, auth tag, and key metadata
 * for storage alongside the ciphertext.
 */
export async function encrypt(
  encryptionKeyHex: string,
  organizationId: string,
  plaintext: string,
): Promise<EncryptedPayload> {
  const key = await deriveTenantKey(encryptionKeyHex, organizationId);
  const keyId = await deriveKeyId(encryptionKeyHex);

  // Generate random 96-bit IV (recommended for AES-GCM)
  const iv = crypto.getRandomValues(new Uint8Array(12));

  // Encrypt
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    textEncoder().encode(plaintext),
  );

  // AES-GCM appends the auth tag (16 bytes) to the ciphertext
  const ciphertextBytes = new Uint8Array(ciphertext);
  const payload = ciphertextBytes.slice(0, -16);
  const tag = ciphertextBytes.slice(-16);

  return {
    encryptedValue: bytesToHex(new Uint8Array(payload)),
    iv: bytesToHex(new Uint8Array(iv)),
    tag: bytesToHex(new Uint8Array(tag)),
    keyVersion: KEY_VERSION,
    keyId,
  };
}

/**
 * Decrypt a previously encrypted value.
 *
 * Requires the original IV and auth tag that were produced during encryption.
 */
export async function decrypt(
  encryptionKeyHex: string,
  organizationId: string,
  payload: {
    encryptedValue: string;
    iv: string;
    tag: string;
  },
): Promise<string> {
  const key = await deriveTenantKey(encryptionKeyHex, organizationId);

  // Reassemble: ciphertext + tag (AES-GCM expects them concatenated)
  const cipherBytes = hexToBytes(payload.encryptedValue);
  const tagBytes = hexToBytes(payload.tag);
  const combined = new Uint8Array(cipherBytes.length + tagBytes.length);
  combined.set(cipherBytes);
  combined.set(tagBytes, cipherBytes.length);

  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: hexToBytes(payload.iv) },
    key,
    combined,
  );

  return new TextDecoder().decode(plaintext);
}

export interface DecryptResult {
  value: string;
  /** Which key was used: "current" or "previous". */
  usedKey: "current" | "previous";
}

/**
 * Decrypt with automatic fallback to ENCRYPTION_KEY_PREVIOUS.
 * If decryption with the primary key fails and a previous key is provided,
 * it retries with the previous key. Returns which key succeeded.
 *
 * Throws SecretError if both keys fail.
 */
export async function decryptWithFallback(
  encryptionKeyHex: string,
  previousKeyHex: string | undefined,
  organizationId: string,
  payload: {
    encryptedValue: string;
    iv: string;
    tag: string;
  },
): Promise<DecryptResult> {
  try {
    const value = await decrypt(encryptionKeyHex, organizationId, payload);
    return { value, usedKey: "current" };
  } catch (primaryError) {
    if (!previousKeyHex) {
      throw SecretError.fromDecryptError(primaryError, organizationId);
    }
    try {
      const value = await decrypt(previousKeyHex, organizationId, payload);
      return { value, usedKey: "previous" };
    } catch {
      throw SecretError.fromDecryptError(primaryError, organizationId);
    }
  }
}
