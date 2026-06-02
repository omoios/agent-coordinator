/**
 * API-key least-privilege scopes. Scopes are `resource:action` strings stored on
 * the key as `Record<resource, action[]>` (the Better Auth `apikey.permissions`
 * column). Enforcement is an AND subset check: every required `resource:action`
 * must be present in the key's grant.
 *
 * Two deliberate carve-outs (see docs/design/security-designs/api-key-scopes.md):
 *  - Human principals (cookie/Bearer sessions) are full-scope; scopes are a
 *    least-privilege mechanism for machine API keys. Humans already pass
 *    resolveContext + per-route role checks.
 *  - Scope-less keys (permissions == null) are grandfathered to full access, so
 *    every key minted before this change keeps working. Enforcement therefore
 *    only bites NEW server-minted scoped keys.
 */
import type { Context } from "hono";

export type Scopes = Record<string, string[]> | null;
export type PrincipalKind = "user" | "apiKey";

/** The full taxonomy. Self-mint validates requested scopes against this set. */
export const KNOWN_SCOPES = [
  "sessions:read",
  "sessions:write",
  "sessions:stop",
  "sessions:connect",
  "runs:read",
  "runs:write",
  "secrets:read",
  "secrets:write",
  "audit:read",
  "environments:read",
  "environments:write",
  "keys:mint",
] as const;

export type KnownScope = (typeof KNOWN_SCOPES)[number];

/** Least-privilege default for self-minted keys: create/manage/stream/read your own runs. */
export const DEFAULT_SCOPES: KnownScope[] = [
  "sessions:read",
  "sessions:write",
  "sessions:stop",
  "sessions:connect",
  "runs:read",
  "runs:write",
];

export function isKnownScope(s: string): s is KnownScope {
  return (KNOWN_SCOPES as readonly string[]).includes(s);
}

/** Pure AND subset check. null scopes (grandfathered key) → allowed. */
export function hasScopes(scopes: Scopes, required: readonly string[]): boolean {
  if (scopes == null) return true;
  for (const r of required) {
    const [resource, action] = r.split(":");
    const allowed = scopes[resource];
    if (!Array.isArray(allowed) || !allowed.includes(action)) return false;
  }
  return true;
}

/** Convert a flat `["resource:action", ...]` list to `{ resource: [action, ...] }`. */
export function scopesToPermissions(list: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const s of list) {
    const [resource, action] = s.split(":");
    (out[resource] ??= []).push(action);
  }
  return out;
}

/**
 * Route guard. Returns a 403 Response when the principal is an api-key whose
 * scopes don't cover `required`; otherwise undefined (allow). Call AFTER
 * requireAuth (which sets principalKind + scopes on the context).
 */
export function requireScope(...required: string[]) {
  return (c: Context): Response | undefined => {
    if ((c.get("principalKind") as PrincipalKind | undefined) === "user") return undefined;
    const scopes = c.get("scopes") as Scopes | undefined;
    if (hasScopes(scopes ?? null, required)) return undefined;
    return c.json({ error: "insufficient_scope", required }, 403);
  };
}
