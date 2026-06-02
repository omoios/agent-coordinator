import { describe, it, expect } from "vitest";
import { encrypt, decrypt, decryptWithFallback } from "../src/lib/crypto";

// Two distinct 64-hex-char master keys (current + previous, for rotation).
const KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const PREVIOUS_KEY =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const ORG_A = "org_aaaaaaaaaaaaaaaaaaaa";
const ORG_B = "org_bbbbbbbbbbbbbbbbbbbb";
const SECRET = "sk-zai-coding-plan-EXAMPLE-not-a-real-key";

// These tests cover the decrypt path + cross-tenant key separation, which had
// NO direct coverage before (route.test.ts only exercised set/list/delete).

describe("tenant secret crypto — cross-tenant isolation", () => {
  it("round-trips a value within the same org", async () => {
    const payload = await encrypt(KEY, ORG_A, SECRET);
    expect(await decrypt(KEY, ORG_A, payload)).toBe(SECRET);
  });

  it("org B cannot decrypt org A's ciphertext (per-org key derivation)", async () => {
    const payload = await encrypt(KEY, ORG_A, SECRET);
    await expect(decrypt(KEY, ORG_B, payload)).rejects.toThrow();
  });

  it("same plaintext + same master key in two orgs yields different ciphertext", async () => {
    const a = await encrypt(KEY, ORG_A, "identical-plaintext");
    const b = await encrypt(KEY, ORG_B, "identical-plaintext");
    expect(a.encryptedValue).not.toBe(b.encryptedValue);
  });

  it("uses a fresh IV per encryption (no IV reuse)", async () => {
    const a = await encrypt(KEY, ORG_A, "x");
    const b = await encrypt(KEY, ORG_A, "x");
    expect(a.iv).not.toBe(b.iv);
  });

  it("tampered ciphertext fails the GCM auth tag (no silent corruption)", async () => {
    const payload = await encrypt(KEY, ORG_A, SECRET);
    const tampered = {
      ...payload,
      encryptedValue: flipFirstHex(payload.encryptedValue),
    };
    await expect(decrypt(KEY, ORG_A, tampered)).rejects.toThrow();
  });
});

describe("tenant secret crypto — key rotation", () => {
  it("decrypts a previous-key value via fallback (usedKey=previous)", async () => {
    const payload = await encrypt(PREVIOUS_KEY, ORG_A, SECRET);
    const result = await decryptWithFallback(KEY, PREVIOUS_KEY, ORG_A, payload);
    expect(result.value).toBe(SECRET);
    expect(result.usedKey).toBe("previous");
  });

  it("uses the current key when it works (usedKey=current)", async () => {
    const payload = await encrypt(KEY, ORG_A, SECRET);
    const result = await decryptWithFallback(KEY, PREVIOUS_KEY, ORG_A, payload);
    expect(result.value).toBe(SECRET);
    expect(result.usedKey).toBe("current");
  });

  it("throws when neither current nor previous key can decrypt", async () => {
    const payload = await encrypt(PREVIOUS_KEY, ORG_A, SECRET);
    await expect(
      decryptWithFallback(KEY, undefined, ORG_A, payload),
    ).rejects.toThrow();
  });
});

function flipFirstHex(hex: string): string {
  const flipped = hex[0] === "0" ? "1" : "0";
  return flipped + hex.slice(1);
}
