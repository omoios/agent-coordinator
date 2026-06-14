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

/**
 * The chat SPA's bootstrap key name. On a fresh login the SPA mints its own key
 * via POST /api/me/api-key with THIS name and no explicit scopes
 * (packages/chat/src/lib/control-plane.ts:mintAppKey). The mint handler grants
 * APP_BOOTSTRAP_SCOPES for this name so every Settings page works out of the box.
 */
export const APP_BOOTSTRAP_KEY_NAME = "chat-spa";

/**
 * Scopes for the SPA bootstrap key (APP_BOOTSTRAP_KEY_NAME) — the full app-working
 * set, so a fresh login drives sessions, runs, secrets, models, environments,
 * audit, and key-minting without manual per-user scope patching. Distinct from
 * DEFAULT_SCOPES, which stays least-privilege for every OTHER self-minted key
 * (CI/automation) — keep that split; do NOT fold these together. Still bounded by
 * the minter's org role at mint time (scopeGrantableByRole): an owner gets all of
 * these, a narrower custom role gets the grantable subset. Grants nothing the
 * minter could not request explicitly.
 */
export const APP_BOOTSTRAP_SCOPES: KnownScope[] = [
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

/**
 * Maps each api-key scope to the RBAC capability (resource:action from
 * lib/permissions.ts) it implies. Used to bound a HUMAN's minted-key scope by their
 * org role — a member should not be able to mint a key carrying a scope their role's
 * capabilities don't cover. `null` = the scope has no capability equivalent and is
 * enforced at its route instead (e.g. `audit:read` is owner-gated on GET /api/audit),
 * so it is not bounded here.
 */
export const SCOPE_CAPABILITY: Record<KnownScope, { resource: string; action: string } | null> = {
  "sessions:read": { resource: "session", action: "read" },
  "sessions:write": { resource: "session", action: "create" },
  "sessions:stop": { resource: "session", action: "stop" },
  "sessions:connect": { resource: "session", action: "read" },
  "runs:read": { resource: "run", action: "read" },
  "runs:write": { resource: "run", action: "read" }, // no run:write capability exists; gate on run:read
  "secrets:read": { resource: "secret", action: "read_metadata" },
  "secrets:write": { resource: "secret", action: "create" },
  "environments:read": { resource: "environment", action: "read" },
  "environments:write": { resource: "environment", action: "create" },
  "audit:read": null, // route-enforced (owner-only on GET /api/audit)
  "keys:mint": { resource: "key", action: "create" },
};

/**
 * Whether a principal whose role grants are `grants` may grant `scope` to a key it
 * mints. Scopes with no capability mapping (null) are route-enforced and always
 * grantable here. Pure — `grants` is a role's statement map (ROLE_STATEMENTS[role]).
 */
export function scopeGrantableByRole(
  grants: Record<string, readonly string[]> | undefined,
  scope: string,
): boolean {
  if (!isKnownScope(scope)) return false;
  const cap = SCOPE_CAPABILITY[scope];
  if (cap === null) return true; // route-enforced, not bounded at mint
  return !!grants?.[cap.resource]?.includes(cap.action);
}
