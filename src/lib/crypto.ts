/**
 * Per-tenant AES-GCM encryption using Web Crypto API
 *
 * Key derivation: HKDF-expand(ENCRYPTION_KEY, organization_id) to produce
 * a per-tenant key. This ensures tenants cannot decrypt each other's data
 * even with the same master key.
 */

const KEY_VERSION = 1;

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
