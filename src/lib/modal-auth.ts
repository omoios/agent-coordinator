/**
 * Modal HMAC bearer tokens — the shared scheme for control-plane ⇄ Modal calls.
 *
 * Token format: `Bearer <timestampMs>.<hex HMAC-SHA256(MODAL_API_SECRET, timestampMs)>`.
 * The signature covers ONLY the timestamp, so a token is a time-boxed proof of
 * the shared secret (not a per-request signature). Outbound generators are also
 * (historically) inlined in session-do.ts:generateModalToken and
 * cron/repo-image-build.ts — keep the FORMAT in sync if you change it here.
 *
 * `verifyModalToken` is the inbound side: it authenticates a Modal→worker
 * callback. It recomputes the HMAC, compares in constant time, and rejects
 * stale timestamps (replay window). Use it on internal callback routes.
 */

const encoder = new TextEncoder();

async function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Build a `Bearer <ts>.<hmac>` token for an outbound call to Modal. */
export async function generateModalToken(secret: string | undefined): Promise<string> {
  if (!secret) throw new Error("MODAL_API_SECRET not configured");
  const timestamp = String(Date.now());
  const key = await importKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(timestamp));
  return `Bearer ${timestamp}.${toHex(signature)}`;
}

/** Constant-time compare of two equal-length hex strings. */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify an inbound `Authorization: Bearer <ts>.<hmac>` against MODAL_API_SECRET.
 * Returns true only if the HMAC matches AND the timestamp is within `maxAgeMs`
 * of `now` (default 5 min) — bounding replay. `now` is injectable for tests.
 */
export async function verifyModalToken(
  secret: string,
  authorizationHeader: string | null | undefined,
  opts: { maxAgeMs?: number; now?: number } = {},
): Promise<boolean> {
  if (!secret || !authorizationHeader) return false;
  const maxAgeMs = opts.maxAgeMs ?? 5 * 60 * 1000;
  const now = opts.now ?? Date.now();

  const match = /^Bearer\s+(\d+)\.([0-9a-f]+)$/.exec(authorizationHeader.trim());
  if (!match) return false;
  const [, timestamp, providedHex] = match;

  const age = now - Number(timestamp);
  if (!Number.isFinite(age) || age < -maxAgeMs || age > maxAgeMs) return false;

  const key = await importKey(secret);
  const expected = toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(timestamp)));
  return timingSafeEqualHex(expected, providedHex);
}
