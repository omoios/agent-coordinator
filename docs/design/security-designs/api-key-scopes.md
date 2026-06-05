# API-Key Least-Privilege Scopes — Design

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Status: design only. Cross-checked against the live code and `node_modules/@better-auth/api-key@1.6.9` + `node_modules/better-auth/dist/plugins/access/access.mjs` on branch `docs/security-designs`.

## 0. Verified facts (the load-bearing ones)

- **`apikey.permissions` column EXISTS** in the DB (`drizzle/0004_add_apikey_table.sql:22` = `` `permissions` text, ``) and in the generated schema (`src/db/auth-schema.ts:127` = `permissions: text("permissions")`). The column is applied by the migration glob (vitest `readD1Migrations('./drizzle')`, wrangler `migrations_dir`). **No new migration and no `auth:generate` required to store scopes.** ✅
- **Better Auth permissions shape is `Record<string, string[]>`** — the create/verify zod schemas use `z.record(z.string(), z.array(z.string()))` (`node_modules/@better-auth/api-key/dist/index.mjs:583,1772`). ✅
- **`verifyApiKey` returns parsed `permissions` when not asked to enforce** — `returningApiKey.permissions = safeJSONParse(...)` is returned in the result (`index.mjs:1834`); two modes exist: Mode A (no `permissions` in the body → result carries `key.permissions`) and Mode B (pass `permissions` → BA runs `role(perms).authorize(required)` itself and 401s, `index.mjs:1667-1670`). We use **Mode A**. ✅
- **`role(statements).authorize(request, connector)` is an AND subset check** — exported from `better-auth/dist/plugins/access` (`access.mjs:5-31,46`); for each resource it does `requestedActions.every(a => allowedActions.includes(a))`, returning `{ success: false, error }` on miss. Exactly `resource:action`. ✅
- **`permissions` is SERVER-ONLY on `createApiKey`** — throws `SERVER_ONLY_PROPERTY` when `ctx.request || ctx.headers` is present AND `permissions !== undefined` (`index.mjs:724-725`). The self-mint route `POST /api/me/api-key` calls `auth.api.createApiKey({ body })` with no request/headers (`src/index.ts:299-307`), so it CAN set `permissions`. The Better Auth client route `/api/auth/api-key/create` CANNOT. This is the lever: scopes are set only through our server route. ✅
- **`expiresIn` is seconds**, days = `expiresIn/(3600*24)` (`index.mjs` create path); defaults `defaultExpiresIn: null`, `maxExpiresIn: 365`, `minExpiresIn: 1` day (`index.mjs:2095-2098`). 90d = `7776000`. Over-max throws `EXPIRES_IN_IS_TOO_LARGE` (`index.mjs:780,1498`). ✅
- **Current `/api/me/api-key`** stores only `metadata: { organizationId }`, no scopes, `expiresIn: body.expiresIn ?? null` — no default expiry (`src/index.ts:300-307`). ✅
- **`requireAuth` precedence** x-api-key → Bearer(`session.token`) → cookie (`src/index.ts:120-254`); the x-api-key verify result type (`:137-143`) reads only `referenceId` + `metadata` and **discards `permissions`**. The WS-upgrade route duplicates this inline (`src/index.ts:444-585`, x-api-key verify at `:486-528`, type at `:489-494`). ✅
- **No GitHub webhook handler / installation table / `GITHUB_WEBHOOK_SECRET`** today (grep across `src/` finds only the Slack/Linear placeholder at `src/do/session-do.ts:863`). So a real repo allowlist belongs to `github-entitlement.md`, not here. ✅

## 1. Scope taxonomy (`resource:action`, stored as `Record<resource, action[]>`)

Minimal set mapped to TODAY's routes. Convention: lowercase `resource:action`. Stored as `{ "<resource>": ["<action>", ...] }` so it plugs straight into `role(...).authorize(...)`.

| Scope | Stored as | Guards (route → `src/index.ts` line) | Pack forward-map (`key-scopes-and-restrictions.md`) |
|---|---|---|---|
| `sessions:read` | `{sessions:["read"]}` | GET `/api/sessions` (:587), GET `/api/sessions/:id` (:688), GET `/api/sessions/:id/messages*` (:366,:375,:385) | `agents:runs:read`, `logs:read` |
| `sessions:write` | `{sessions:["write"]}` | POST `/api/sessions` (:597), PATCH `/api/sessions/:id` (:699), POST `.../messages` (:422), POST `.../files` (:435), POST `.../start` (:404), POST `.../smoke-test` (:413) | `agents:runs:create` (later split `repos:write_branch` / `repos:open_pr`) |
| `sessions:stop` | `{sessions:["stop"]}` | POST `.../stop` (:395), DELETE `/api/sessions/:id` (:726) | `agents:runs:cancel` |
| `sessions:connect` | `{sessions:["connect"]}` | GET `.../ws` (:444), POST `.../ws` (:359) | `agents:runs:read` + stream |
| `secrets:read` | `{secrets:["read"]}` | GET `/api/secrets` (:781) — metadata only, never plaintext | `secrets:read_metadata` |
| `secrets:write` | `{secrets:["write"]}` | PUT `/api/secrets/:key` (:819), DELETE `/api/secrets/:key` (:910) | (dashboard-side secret mgmt; `secrets:use_runtime` is the DIFFERENT sandbox-side concept, stays out) |
| `audit:read` | `{audit:["read"]}` | GET `/api/audit` (:754) — ALSO requires org-owner role (§3) | `logs:read` / audit_events read |
| `keys:mint` | `{keys:["mint"]}` | POST `/api/me/api-key` (:270) | admin automation |

Notes:
- `messages:*` / `files:*` fold into `sessions:write`/`sessions:read` for MVP (Decision D1). Finer splits are purely additive — the helper accepts any resource string.
- `sessions:connect` is separated from `sessions:read` because the WS stream is the live data plane; some keys (CI-repair) may create+stop runs without an interactive stream. Cheap to fold back.
- Future `/v1/agent-runs` surface: keep `resource:action`; namespace deeper resources as the resource key (`agents:runs` with actions `["create","read","cancel"]`). `authorize` treats the whole string as the resource key — compatible.

## 2. Storage — `apikey.permissions` (no migration)

- **Write:** in the server-side self-mint route, pass `permissions` to `auth.api.createApiKey`. Better Auth JSON-stringifies it (`index.mjs:801,823`).
- **Read:** `verifyApiKey` (Mode A) returns `result.key.permissions` parsed to `Record<string,string[]> | null` (`index.mjs:1834`).
- The inline verify result type (`src/index.ts:137-143`) must be widened to include `permissions?: Record<string,string[]> | null`. Same for the WS inline type (`src/index.ts:489-494`).
- Do NOT use `metadata.scopes` — `permissions` is the first-class, BA-native field with the built-in `authorize` helper. (The repo's `metadata` already carries `organizationId`; leave it for org targeting only.)

## 3. Enforcement — `requireScope`

New helper `src/lib/require-scope.ts` (~40 lines). Add two context vars to `Variables` (`src/index.ts:39-44`): `scopes: Record<string,string[]> | null` and `principalKind: "user" | "apiKey"`.

```ts
// src/lib/require-scope.ts
import type { Context } from "hono";
import { role } from "better-auth/plugins/access"; // exports { createAccessControl, role }

export function requireScope(...required: string[]) {
  // required entries are "resource:action" strings
  return (c: Context): Response | undefined => {
    if (c.get("principalKind") === "user") return;   // human = full (D3)
    const scopes = c.get("scopes");
    if (scopes == null) return;                       // grandfather scope-less keys (D2)
    const request: Record<string, string[]> = {};
    for (const s of required) {
      const [res, act] = s.split(":");
      (request[res] ??= []).push(act);
    }
    if (!role(scopes).authorize(request, "AND").success) {
      return c.json({ error: "insufficient_scope", required }, 403);
    }
    return;
  };
}
```

(Confirmed: `role` is exported from `better-auth/dist/plugins/access/index.mjs:2` and `role(statements).authorize(request, "AND")` matches `access.mjs:5-31`.)

Wiring per route (after the existing `requireAuth` guard):
```ts
app.post("/api/sessions", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("sessions:write")(c);
  if (scopeError) return scopeError;
  ... // existing body
});
```

`requireAuth` sets the principal + scopes:
- x-api-key branch (after `c.set("organizationId", ...)` at `src/index.ts:176`): `c.set("principalKind","apiKey")`, `c.set("scopes", result.key.permissions ?? null)`.
- Bearer branch (`:197-199`) and cookie branch (`:244-245`): `c.set("principalKind","user")`, `c.set("scopes", null)` (ignored for users).

### Per-route scope attachment (exact)
- `:587` GET `/api/sessions` → `sessions:read`
- `:597` POST `/api/sessions` → `sessions:write`
- `:688` GET `/api/sessions/:id` → `sessions:read`
- `:699` PATCH `/api/sessions/:id` → `sessions:write`
- `:726` DELETE `/api/sessions/:id` → `sessions:stop`
- `:754` GET `/api/audit` → `audit:read` (KEEP the org-owner role check at `:762-770` — role AND scope must BOTH pass; pack's layered model, `permission-model.md:3-9` layers 2/3 role + layer 4 key scopes)
- `:781` GET `/api/secrets` → `secrets:read`
- `:819` PUT `/api/secrets/:key` → `secrets:write`
- `:910` DELETE `/api/secrets/:key` → `secrets:write`
- `:270` POST `/api/me/api-key` → `keys:mint`

### Session DO-forward routes (go through `resolveSessionAndDo`)
These never call the outer `requireAuth` directly — `resolveSessionAndDo` is the only auth point (`src/index.ts:332-357`), and it **skips auth for sandbox-only sessions** (no D1 row, `:342`). Add an optional `scope` arg to `resolveSessionAndDo`, call `requireScope(scope)(c)` right after the internal `requireAuth` at `:343-344`, **gated on `sessionRow` existing** (sandbox handshakes carry no api-key principal and must not be scope-checked). Per call:
- `.../messages` GET (:366), `.../messages/:mid` (:375), `.../events` (:385) → `sessions:read`
- `.../messages` POST (:422), `.../files` (:435), `.../start` (:404), `.../smoke-test` (:413) → `sessions:write`
- `.../stop` (:395) → `sessions:stop`
- `.../ws` POST (:359) → `sessions:connect`

### WS-upgrade inline path (`src/index.ts:444-585`)
Bypasses `requireAuth` entirely.
- **Sandbox branch** (`:449-465`): NO scope check (token-hash auth happens in the DO; sandboxes are not api-key principals).
- **api-key branch** (`:486-528`): capture `result.key.permissions` into a local, and once `resolvedOrgId` is set run the same authorize check for `sessions:connect` before the DO fetch at `:582`. Return 403 `insufficient_scope` on miss.
- **Bearer/cookie branch** (`:534-569`): treat as full-scope (skip).

## 4. Self-mint route changes (`src/index.ts:270-318`)

- Accept `scopes?: string[]` in the body. Validate each against a frozen `KNOWN_SCOPES` allowlist; reject unknown with 400. Convert `string[]` → `Record<resource, action[]>` (group by resource) before passing as `permissions`.
- **Default when `scopes` omitted (behavior change):** least-privilege read+run set — `["sessions:read","sessions:write","sessions:stop","sessions:connect"]`. Explicitly NOT `secrets:*`, `audit:read`, `keys:mint`.
- **Default `expiresIn` (behavior change from never-expires):** `body.expiresIn ?? 90*24*3600` (90 days, seconds; within BA's 365-day max). Surface a 4xx (not 500) if BA throws `EXPIRES_IN_IS_TOO_LARGE`.
- **No privilege escalation:** the route now requires `keys:mint`. Human principals (full-scope) may grant any taxonomy scope. If the minting principal is itself an api-key, intersect requested scopes with the minting key's own scopes.

Key templates (pack) → scope sets:
- Read-only repo analysis → `["sessions:read"]` (+ `sessions:connect` if streaming).
- Draft-PR / CI-repair (the default) → `["sessions:read","sessions:write","sessions:stop","sessions:connect"]`.
- Eval runner → `["sessions:read","sessions:write","sessions:stop"]`.
- Admin automation (later) → adds `secrets:write`, `audit:read`, `keys:mint` — warn in UI (`key-scopes-and-restrictions.md:35-44`).

## 5. Restrictions beyond scopes (deferred, with seams noted)

- **Repo allowlist:** real enforcement requires the installation→org mapping from `github-entitlement.md`. The hook point: store an optional `metadata.repos: string[]` on the key and intersect with the org's entitled repos there. Do NOT build now (no installation table today).
- **Budgets / concurrency:** the `provider_usage` table (`src/db/app-schema.ts:94-115`) is where a future budget restriction reads. Note as a later attach point.
- **IP allowlist:** not available in the BA apiKey plugin; skip (pack marks optional).
- MVP = scopes only. Everything else is a documented seam.

## 6. Lifecycle

Better Auth gives `enabled` (suspend), `expiresAt` (auto-deleted on verify), and `apiKey.update`/`apiKey.delete` (revoke), plus `lastRequest` (`src/db/auth-schema.ts:115,123-124`). Mapping to the pack's `key-lifecycle-and-incident-response.md` states:
- `active` → `enabled=true`, not expired.
- `suspended` → `enabled=false` (reversible).
- `expired` → past `expiresAt` (BA hard-DELETEs the row on next verify — loses the row's audit trail; acceptable for MVP, gap noted).
- `revoked` → `apiKey.delete` (no soft "revoked" status column distinct from delete).
Gaps vs pack: (a) no revocation cascade to child run-tokens — none exist yet, wire when run-tokens land; (b) expired keys are deleted not retained — if forensics matter, write a `revoked_at` shadow row to `audit_log` on revoke (cheap, uses the existing table).

## 7. Backward compatibility (CRITICAL)

Every existing key has `permissions = NULL` (all keys minted before this change, plus all keys from the BA client `/api/auth/api-key/create` route, which physically cannot set `permissions` per the `SERVER_ONLY_PROPERTY` guard).
- **Runtime rule:** NULL/absent `permissions` → **full scope** (grandfather), implemented by `if (scopes == null) return;` in `requireScope`. Zero breakage for current callers.
- **No migration / no backfill.** Leave legacy keys NULL = grandfathered. A backfill that froze them at today's full set would mis-handle new resources added later.
- Enforcement therefore bites only NEW server-minted scoped keys. Documented limitation: to fully enforce later, deprecate the client create route or set a non-null `defaultPermissions` in the plugin config (which would change the client route's current full-access behavior — defer).

## 8. Test plan (vitest, `test/route.test.ts` style, real isolate)

All scope-setting tests use the server route `/api/me/api-key` (reached with cookie/Bearer), since the BA client route can't set permissions.
1. **scope-allow**: mint `scopes:["sessions:read"]`; GET `/api/sessions` with `x-api-key` → 200.
2. **scope-deny**: same read-only key; POST `/api/sessions` → 403 `insufficient_scope`, `required:["sessions:write"]`.
3. **multi-action AND**: key with `sessions:["read"]` only; POST `.../stop` → 403 (needs `sessions:stop`).
4. **grandfather**: mint via `/api/auth/api-key/create` (no permissions) → POST `/api/sessions` → 200 (regression guard).
5. **default-scope mint**: POST `/api/me/api-key` with no `scopes` → works for `sessions:write`, denied `secrets:write` (403) and `audit:read` (403).
6. **expiry default**: mint with no `expiresIn`; assert `expiresAt ≈ now+90d`.
7. **expiry rejection**: mint `expiresIn` > 365d → route surfaces a 4xx, not 500.
8. **unknown scope**: POST `/api/me/api-key` with `scopes:["sessions:delete_everything"]` → 400.
9. **no-escalation**: key A with `["sessions:read","keys:mint"]` mints key B requesting `["secrets:write"]` → B intersected/denied.
10. **WS scope**: key without `sessions:connect` → 403 before upgrade at GET `.../ws`; with it → upgrades.
11. **audit double-gate**: org-owner human → `/api/audit` 200; api-key `audit:read` + owner → 200; api-key `audit:read` + non-owner → 403 (role gate still wins).
12. **secrets metadata only**: `secrets:read` key → list returns no plaintext (sanity).
