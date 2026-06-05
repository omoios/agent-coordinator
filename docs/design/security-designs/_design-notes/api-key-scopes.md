# Design notes: API-key least-privilege scopes for the agent-coordinator control plane

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.


## Summary
Store least-privilege scopes in the existing Better Auth `apikey.permissions` column (already in DB via drizzle/0004:22 and schema at src/db/auth-schema.ts:127) as a `Record<resource, action[]>` — NO migration and NO auth:generate needed. Use a flat resource:action taxonomy mapped to today's routes (sessions:read/write/stop, messages:read/write, files:write, secrets:read/write, audit:read, keys:mint) that forward-migrates cleanly to the pack's richer scopes (agents:runs:create, repos:write_branch, secrets:use_runtime). Enforce with a `requireScope(...)` helper called AFTER requireAuth (src/index.ts:119) that reads scopes the auth layer attaches to the context; human cookie/Bearer sessions are treated as full-scope (mapped to org role), while x-api-key callers are constrained to their stored scopes. Make `/api/me/api-key` (src/index.ts:270) accept a validated `scopes` param defaulting to a least-privilege set and a 90-day default `expiresIn` (both behavior changes). Backward-compat decision: grandfather scope-less keys to full access at runtime so existing callers keep working, with a one-time backfill to make grandfathering explicit. Restrictions beyond scopes (repo allowlist, budgets) are deferred to the GitHub-entitlement design; lifecycle uses Better Auth's enabled/expiresAt/revoke with a noted gap around suspended vs revoked. The WS-upgrade inline-auth path (src/index.ts:444-585) needs the same scope check inlined since it bypasses requireAuth.

## Full notes
# API-Key Scopes Design (shippable-now)

## 0. Grounded facts (verified against code + node_modules)

- `apikey.permissions` column EXISTS in DB (`drizzle/0004_add_apikey_table.sql:22`) and in the generated schema (`src/db/auth-schema.ts:127`). **No new migration, no `auth:generate` required.** Verified.
- Better Auth `@better-auth/api-key@1.6.9` permissions shape is `Record<string, string[]>` — confirmed in the `ApiKey` type (`node_modules/@better-auth/api-key/dist/types-CCe5L05Y.d.mts`: `permissions?: ({ [key: string]: string[] } | null)`) and in the zod schemas (`index.mjs:583` create, `index.mjs:1772` verify).
- `authorize()` semantics (`node_modules/better-auth/dist/plugins/access/access.mjs`): for each `{ resource: actions[] }` in the request, the key's `permissions[resource]` must exist and contain ALL requested actions (AND by default). This is exactly a `resource:action` subset check.
- `verifyApiKey` has TWO usable modes (`index.mjs:1635-1670`, `1769-1840`):
  - **Mode A (we enforce):** call without `permissions`; result includes `key.permissions` (parsed `Record<string,string[]>` or `null`) — `index.mjs:1834`. We do the `authorize` check ourselves.
  - **Mode B (BA enforces):** pass `permissions: {resource:[action]}`; BA returns `valid:false` if the key lacks them (`index.mjs:1667-1670`).
  - We choose **Mode A** — it lets us return a precise 403 with the missing scope and treat a scope-less key as grandfathered, which Mode B cannot express (Mode B fails closed on `null` permissions → would break every existing key).
- `permissions` is a **SERVER-ONLY** property on `createApiKey` (`index.mjs:725`: throws `SERVER_ONLY_PROPERTY` when `ctx.request || ctx.headers` is present). The self-mint route `/api/me/api-key` (`src/index.ts:299`) calls `auth.api.createApiKey({ body })` WITHOUT request/headers → it CAN set `permissions`. The client route `/api/auth/api-key/create` CANNOT (used by tests at `test/route.test.ts:1490`). This is the lever: scopes are minted only through our server route.
- `expiresIn` is in **seconds** (`index.mjs:786`: `expiresIn / (3600*24)` → days). Defaults: `minExpiresIn=1` day, `maxExpiresIn=365` days, `defaultExpiresIn=null` (`index.mjs:2098-2101`). 90d = `7776000`.
- Current `/api/me/api-key` stores only `metadata:{organizationId}`, no scopes, `expiresIn: body.expiresIn ?? null` (no expiry default) — `src/index.ts:300-307`.
- requireAuth precedence x-api-key→Bearer→cookie (`src/index.ts:120-254`); verify path at `src/index.ts:137-178`. WS-upgrade duplicates this inline (`src/index.ts:444-585`, x-api-key verify at `486-528`).
- No webhook handler, no installation→org table, no `GITHUB_WEBHOOK_SECRET` (verified by grep). Repo-allowlist restrictions therefore belong to the separate GitHub-entitlement design, not here.

## 1. Scope taxonomy (resource:action, flat strings; stored as Record)

Minimal set mapped to TODAY's routes. Naming convention: `resource:action` lowercase, resource is a plural-ish noun matching the route segment, action is a verb. Stored as `{ "<resource>": ["<action>", ...] }` so it plugs straight into Better Auth `authorize`.

| Scope string | Stored as | Guards (route → file:line) | Pack forward-map |
|---|---|---|---|
| `sessions:read` | `{sessions:["read"]}` | GET `/api/sessions` (587), GET `/api/sessions/:id` (688), GET `/api/sessions/:id/messages*` (366-393) | `agents:runs:read`, `logs:read` |
| `sessions:write` | `{sessions:["write"]}` | POST `/api/sessions` (597), PATCH `/api/sessions/:id` (699), POST `/api/sessions/:id/messages` (422), POST `/api/sessions/:id/files` (435), POST `/api/sessions/:id/start` (404), POST `/api/sessions/:id/smoke-test` (413) | `agents:runs:create` (+ later split repos:write_branch / repos:open_pr at the /v1/agent-runs surface) |
| `sessions:stop` | `{sessions:["stop"]}` | POST `/api/sessions/:id/stop` (395), DELETE `/api/sessions/:id` (726) | `agents:runs:cancel` |
| `sessions:connect` | `{sessions:["connect"]}` | GET/POST `/api/sessions/:id/ws` (359, 444) | `agents:runs:read` + stream (no exact pack scope; closest is logs:read+events) |
| `secrets:read` | `{secrets:["read"]}` | GET `/api/secrets` (781) — note: returns metadata only, never plaintext | `secrets:read_metadata` |
| `secrets:write` | `{secrets:["write"]}` | PUT `/api/secrets/:key` (819), DELETE `/api/secrets/:key` (910) | (no direct pack scope; secret mgmt is dashboard-side. `secrets:use_runtime` is a DIFFERENT, sandbox-side concept and stays out) |
| `audit:read` | `{audit:["read"]}` | GET `/api/audit` (754) — ALSO still requires org-owner role (see §3) | `logs:read` / audit_events read |
| `keys:mint` | `{keys:["mint"]}` | POST `/api/me/api-key` (270) | (platform admin automation; pack "Admin automation key later") |

Notes:
- `messages:*` and `files:*` are folded into `sessions:write`/`sessions:read` for MVP to keep the matrix tiny (decision D1). A finer split (`messages:write`, `files:write`) is a pure additive change later — the helper already supports any resource string.
- `sessions:connect` is separated from `sessions:read` because the WS stream is the live data plane and some keys (CI-repair) may legitimately create+stop runs without holding an interactive stream. Cheap to fold back if undesired.
- Convention rule for the future `/v1/agent-runs` surface: keep `resource:action`, namespace deeper resources with the same separator (`agents:runs` becomes resource `"agents:runs"` with actions `["create","read","cancel"]`). `authorize` treats the whole `agents:runs` string as the resource key — fully compatible.

## 2. Storage — use `apikey.permissions` (no migration)

- Write path: in the (server-side) self-mint route, pass `permissions` to `auth.api.createApiKey`. Better Auth JSON-stringifies it into the column (`index.mjs:801,823`).
- Read path: `verifyApiKey` (Mode A) returns `result.key.permissions` already parsed to `Record<string,string[]> | null` (`index.mjs:1834`). We attach it to the Hono context.
- The current `requireAuth` verify result type (`src/index.ts:138-143`) does NOT include `permissions` in its inline type — it must be widened to `key: { referenceId, metadata, permissions?: Record<string,string[]> | null }`. Same for the WS inline type at `src/index.ts:489-494`.
- `metadata.scopes` fallback is NOT needed and should be avoided: `permissions` is the first-class, indexed, BA-native field with built-in `authorize`. Only reason to fall back would be if we needed scopes settable by the *client* create route — we don't (server-mint only).

## 3. Enforcement — `requireScope`

New helper file `src/lib/require-scope.ts` (small, ~40 lines). Add two context vars in `Variables` (`src/index.ts:39-44`): `scopes: Record<string,string[]> | null` and `principalKind: "user" | "apiKey"`.

```ts
// src/lib/require-scope.ts
import type { Context } from "hono";
import { role } from "better-auth/plugins/access"; // re-exported authorize()

const FULL_SCOPE = Symbol("full"); // sentinel for human sessions

export function requireScope(...required: string[]) {
  // required entries are "resource:action" strings
  return (c: Context): Response | undefined => {
    if (c.get("principalKind") === "user") return; // human = full (D3)
    const scopes = c.get("scopes");
    // Backward-compat: scope-less api-key (null) → grandfathered full (D2)
    if (scopes == null) return;
    // Build the authorize request: group actions by resource
    const request: Record<string, string[]> = {};
    for (const s of required) {
      const [res, act] = s.split(":");
      (request[res] ??= []).push(act);
    }
    const ok = role(scopes).authorize(request, "AND").success;
    if (!ok) {
      return c.json({ error: "insufficient_scope", required }, 403);
    }
    return;
  };
}
```

Wiring at each route (after the existing `requireAuth` guard). Pattern per route:
```ts
app.post("/api/sessions", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("sessions:write")(c);
  if (scopeError) return scopeError;
  ... // existing body
});
```

Where requireAuth sets the principal + scopes:
- In the x-api-key branch (`src/index.ts:175-176`), after setting userId/organizationId, also `c.set("principalKind","apiKey")` and `c.set("scopes", result.key.permissions ?? null)`.
- In the Bearer branch (`src/index.ts:197-199`) and cookie branch (`src/index.ts:244-245`), set `c.set("principalKind","user")` and `c.set("scopes", null)` (ignored for users).

Per-route scope attachment (exact):
- `src/index.ts:587` GET /api/sessions → `sessions:read`
- `src/index.ts:597` POST /api/sessions → `sessions:write`
- `src/index.ts:688` GET /api/sessions/:id → `sessions:read`
- `src/index.ts:699` PATCH /api/sessions/:id → `sessions:write`
- `src/index.ts:726` DELETE /api/sessions/:id → `sessions:stop`
- `src/index.ts:754` GET /api/audit → `audit:read` (KEEP the existing org-owner role check at 762-770 — it is ADDITIONAL, role AND scope must both pass; this is the pack's layered model, permission-model.md layers 3+4)
- `src/index.ts:781` GET /api/secrets → `secrets:read`
- `src/index.ts:819` PUT /api/secrets/:key → `secrets:write`
- `src/index.ts:910` DELETE /api/secrets/:key → `secrets:write`
- `src/index.ts:270` POST /api/me/api-key → `keys:mint`
- Session-scoped DO-forward routes go through `resolveSessionAndDo` (`src/index.ts:332`). The cleanest insertion point is **inside each route after `resolveSessionAndDo` returns** (so the auth has already run and `c.get("scopes")` is populated), OR add an optional `scope` arg to `resolveSessionAndDo` and call requireScope there right after `requireAuth` at `src/index.ts:343-344`. Recommend the latter (single chokepoint) — pass the scope per call:
  - `:id/messages` GET (366), `:id/messages/:mid` (375), `.../events` (385) → `sessions:read`
  - `:id/messages` POST (422), `:id/files` (435), `:id/start` (404), `:id/smoke-test` (413) → `sessions:write`
  - `:id/stop` (395) → `sessions:stop`
  - `:id/ws` POST (359) → `sessions:connect`
  Caveat: `resolveSessionAndDo` does NOT call requireAuth for sandbox-only sessions (no D1 row, `src/index.ts:342`). The scope check must be gated on `sessionRow` existing — sandbox handshakes carry no api-key principal and must not be scope-checked.

WS-upgrade inline path (`src/index.ts:444-585`): this bypasses requireAuth entirely.
- Sandbox branch (449-465): NO scope check (token-hash auth happens in the DO; sandboxes aren't api-key principals).
- Human/api-key branch: after the x-api-key verify (486-528), capture `result.key.permissions` into a local and, once `resolvedOrgId` is set, run the same authorize check for `sessions:connect`. For Bearer/cookie (534-569) treat as full-scope (skip). Return 403 `insufficient_scope` before the DO fetch at 582-584.

## 4. Self-mint route changes (`src/index.ts:270-318`)

Behavior changes (both flagged in DECISIONS):
- Accept `scopes?: string[]` in the body. Validate each against the taxonomy allowlist (a frozen `const KNOWN_SCOPES = new Set([...])`). Reject unknown scopes with 400. Convert `string[]` → `Record<string,string[]>` (group by resource) before passing as `permissions`.
- Default when `scopes` omitted: a least-privilege **read + run** set, NOT full. Recommend default `["sessions:read","sessions:write","sessions:stop","sessions:connect"]` (a dev needs to create/manage/stream their own runs; secrets and audit and key-minting are excluded by default). Explicitly NOT including `secrets:*`, `audit:read`, `keys:mint`.
- Default `expiresIn`: `body.expiresIn ?? 90*24*3600` (90 days, in seconds; within BA's 365-day max). This is a behavior change from "no expiry".
- A caller cannot grant a key MORE than the caller holds. Since `/api/me/api-key` itself now requires `keys:mint`, and human sessions are full-scope, only humans (or a `keys:mint` key) can mint. Add a guard: if the principal is an api-key (not human), intersect requested scopes with the minting key's own scopes (no privilege escalation). For human principals, allow any taxonomy scope.

Key templates (pack §"Key templates") → scope sets:
- **Read-only repo analysis** → `["sessions:read"]` (+ `sessions:connect` if streaming needed). Maps to pack `repos:read`/`logs:read`.
- **Draft-PR / CI-repair agent** → `["sessions:read","sessions:write","sessions:stop","sessions:connect"]` (the default). Maps to pack `agents:runs:create` + `repos:write_branch` + `repos:open_pr` (draft) once the /v1 surface exists.
- **Eval runner** → `["sessions:read","sessions:write","sessions:stop"]` (no interactive stream). Maps to pack `evals:run`.
- **Admin automation** (later) → adds `secrets:write`,`audit:read`,`keys:mint`. Pack marks these dangerous — warn in UI.

## 5. Restrictions beyond scopes

- **Repo allowlist**: feasible only once the GitHub-entitlement design lands an installation→org→repo mapping. For MVP, repo authorization is NOT enforced here (POST /api/sessions takes caller-supplied repo with no check — `src/index.ts:623-627`). The hook point: store an optional `metadata.repos: string[]` on the key and, in the entitlement design, intersect with the org's installed repos. Note in design but DO NOT build now.
- **Environment / budgets / concurrency**: pack requires these for /v1/agent-runs; out of scope for the current session surface. `provider_usage` table (`src/db/app-schema.ts:94`) is where a future budget restriction would read. Note as a later attach point.
- **IP allowlist**: not available in Better Auth apiKey plugin; skip (pack marks optional).
- Keep MVP = scopes only. Everything else is a documented seam.

## 6. Lifecycle

Better Auth gives us: `enabled` (boolean — suspend), `expiresAt` (expiry, auto-deleted on verify — `index.mjs:1639-1664`), and `apiKey.update`/`apiKey.delete` routes (revoke). Mapping to pack states (key-lifecycle doc):
- `active` → `enabled=true`, not expired.
- `suspended` → `enabled=false` (reversible).
- `expired` → past `expiresAt` (BA hard-DELETES the row on next verify — note: this loses the audit trail of the key; acceptable for MVP but the pack's "revocation cascade / find runs created by key" wants the row retained — gap).
- `revoked` → delete via `apiKey.delete`. BA has no soft "revoked" status column distinct from delete.
Gaps vs pack: (a) no revocation cascade (cancel active runs / revoke child run-tokens) — there are no child run-tokens yet, so N/A now; wire it when run-tokens land. (b) expired keys are deleted, not retained — if incident-response forensics matter, add a `revoked_at` shadow row in `audit_log` on revoke (cheap, uses existing table). (c) no per-key `last_used_at` surfaced to the dashboard, but `apikey.lastRequest` exists (`auth-schema.ts:123`).

## 7. Backward compatibility (CRITICAL)

Existing keys have `permissions = NULL` (every key minted before this change, including all keys from the client `/api/auth/api-key/create` route which can never set permissions).
- **Runtime rule:** a NULL/absent `permissions` → treat as **full scope** (grandfather). Implemented in `requireScope` (the `if (scopes == null) return;` line). This guarantees zero breakage for current callers.
- **Migration:** no schema migration. Optionally a one-time data backfill is NOT required (NULL is already grandfathered). If we want grandfathering to be explicit/auditable, a backfill UPDATE could set legacy keys to a "full" sentinel — but that risks freezing them at today's full set when we add new resources later. **Recommend leaving legacy keys NULL = grandfathered** and only NEW keys (post-change, server-minted) carry scopes.
- This means scope ENFORCEMENT only bites keys minted via the updated `/api/me/api-key` with explicit/default scopes. Keys from the BA client route stay full (they can't carry scopes anyway). Acceptable and safe; documented as a known limitation (to fully enforce later, deprecate the client create route or set a non-null defaultPermissions in the plugin config — but that would break the client route's current full-access behavior, so defer).

## 8. Test plan (vitest, `test/route.test.ts` style, real isolate)

All use the server route `/api/me/api-key` (must be reached with a cookie/Bearer to set scopes), since the client `/api/auth/api-key/create` can't set permissions.
1. **scope-allow**: mint key with `scopes:["sessions:read"]`; GET /api/sessions with `x-api-key` → 200.
2. **scope-deny 403**: same read-only key; POST /api/sessions → 403 `insufficient_scope`, body lists `required:["sessions:write"]`.
3. **multi-action AND**: key with `sessions:["read"]` only; POST /api/sessions/:id/stop → 403 (needs `sessions:stop`).
4. **scope-less (grandfather)**: mint via `/api/auth/api-key/create` (no permissions) → POST /api/sessions → 200 (full access preserved). Guards regression.
5. **default-scope mint**: POST /api/me/api-key with no `scopes` → verify the returned key works for sessions:write but is denied secrets:write (403) and audit:read (403).
6. **expiry default**: mint with no `expiresIn`; assert the created key's `expiresAt` ≈ now+90d (read via `apikey` row or `/api/auth/api-key/get`).
7. **expiry rejection**: mint with `expiresIn` > 365d → BA returns 400 (EXPIRES_IN_IS_TOO_LARGE); assert our route surfaces a 4xx not 500.
8. **unknown scope validation**: POST /api/me/api-key with `scopes:["sessions:delete_everything"]` → 400.
9. **no-escalation**: mint key A with `["sessions:read"]` + `keys:mint`; use A to mint key B requesting `["secrets:write"]` → B's scopes intersected to empty/denied (or 403). (If we ship the intersection guard.)
10. **WS scope**: api-key with `["sessions:read"]` (no `sessions:connect`) hits GET /api/sessions/:id/ws → 403 before upgrade; key with `sessions:connect` → upgrades.
11. **audit double-gate**: org-owner human → /api/audit 200; api-key with `audit:read` but user is owner → 200; api-key with `audit:read` where user is NOT owner → 403 (role gate still wins). Confirms layering.
12. **secrets:read returns metadata only** (existing behavior) under a `secrets:read` key — assert no plaintext leaks (sanity, not new).
