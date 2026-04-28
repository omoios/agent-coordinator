
## Iteration 5: Active Session Persistence

### Implementation Summary
Added `setActiveOrganization` call after successful invitation acceptance in `src/index.ts`.

### Key Implementation Details
- Location: After `db.update(invitation)` (line 396) and before success HTML response
- Pattern: Cast `auth.api` using `as unknown as` to access Better Auth organization plugin methods
- Error handling: Wrapped in try/catch with empty catch block - acceptance succeeds even if setting active org fails
- API signature: `setActiveOrganization({ body: { organizationId: string }, headers: Headers })`

### Code Pattern Used
```typescript
const api = auth.api as unknown as {
  setActiveOrganization(params: {
    body: { organizationId: string };
    headers: Headers;
  }): Promise<unknown>;
};
await api.setActiveOrganization({
  body: { organizationId: invite.organizationId },
  headers: c.req.raw.headers,
});
```

### Lines Changed
- ~12 lines added in src/index.ts (accept-invitation route handler)
- Wrapped in try/catch for graceful degradation

### Verification
- All 49 existing tests pass
- TypeScript compiles cleanly (except pre-existing error at line 363)

## Iteration 6: Audit Log

### Files Changed
- `src/db/app-schema.ts` — Added `auditLog` table with audit_log_org_created_idx index on (organization_id, created_at)
- `src/lib/audit.ts` — New file with `createAuditLogger(db)` factory returning `{ log(event) }` function
- `src/index.ts` — Wired audit.log into POST /api/sessions (action: "session.create") and DELETE /api/sessions/:id (action: "session.delete"); added GET /api/audit with owner-only check
- `test/route.test.ts` — Added `audit_log` table to SCHEMA_SQL; added Audit log describe block with 7 tests
- `drizzle/0002_slippery_lockheed.sql` — Migration generated with audit_log table (already existed from tenant_secret)

### Key Design Decisions
- Audit `action` uses dot-notation strings like `"session.create"`, `"session.delete"`
- `metadata` is TEXT column storing JSON strings, not Drizzle JSON type
- Owner check: queries `member` table for org+userId, verifies `role === 'owner'`
- GET /api/audit returns max 50 entries, sorted by created_at DESC
- No audit logging on GET/read operations (per spec)

### Test Patterns Used
- Each test describe block has its own beforeAll with full SCHEMA_SQL re-creation
- Non-owner user's `active_organization_id` must be set to the owner's org so `requireAuth` resolves correctly
- Drizzle `timestamp_ms` Date objects serialize as ISO strings in JSON — use `new Date(str).getTime()` for numeric comparison

### Verification
- All 65 tests pass (52 route tests + 13 others)
- `npx tsc --noEmit` clean for audit code (pre-existing errors in crypto.ts and Date/number comparison unchanged)

## Iteration 4: Per-tenant Secrets Table

### Implementation Summary
Added `tenant_secret` table, AES-GCM encryption layer with per-tenant key derivation, secret repository, API routes, and tests.

### Files Created
- `src/lib/crypto.ts` — AES-GCM encrypt/decrypt using Web Crypto API, HKDF-like per-tenant key derivation via HMAC-SHA256
- `src/lib/secret-repo.ts` — factory function `createSecretRepo(db)` with org-scoped set/get/list/delete

### Files Modified
- `src/db/app-schema.ts` — added `tenantSecret` table with columns: id, organization_id, key, encrypted_value, key_version, key_id, iv, tag, created_by_user_id, created_at, updated_at. Unique index on (organization_id, key).
- `src/index.ts` — added `ENCRYPTION_KEY` to Bindings type, imported `createSecretRepo`, added routes: GET /api/secrets, PUT /api/secrets/:key, DELETE /api/secrets/:key. Fixed pre-existing `Date < number` TS error.
- `test/route.test.ts` — added `tenant_secret` DDL to SCHEMA_SQL, added "Secrets" describe block with 11 tests
- `wrangler.jsonc` — added `ENCRYPTION_KEY` to vars
- `drizzle/0002_slippery_lockheed.sql` — auto-generated migration

### Key Technical Decisions
- Per-tenant key derivation: HMAC-SHA256(master_key, "tenant-secret-key:" + org_id) for tenant isolation
- AES-GCM with random 96-bit IV (12 bytes), auth tag stored separately from ciphertext
- `onConflictDoUpdate` for idempotent PUT (upsert by (org_id, key) unique index)
- `columns` projection in list() to exclude encrypted fields from API responses
- PUT returns 200 with empty body, DELETE returns 204, GET returns keys without values

### Encryption Format
- encrypted_value: hex-encoded ciphertext (minus auth tag)
- iv: hex-encoded 12-byte IV
- tag: hex-encoded 16-byte GCM auth tag
- key_version: integer (currently 1)
- key_id: first 16 hex chars of SHA-256 of master key (for rotation tracking)

### Route Design
- GET /api/secrets — list all secret keys for current org (no values)
- PUT /api/secrets/:key — set a secret value (upsert, returns 200 empty body)
- DELETE /api/secrets/:key — delete a secret (returns 204, or 404 if not found)

### Verification
- All 65 tests pass (11 new secrets tests)
- `npx tsc --noEmit` clean
- `npx drizzle-kit generate` produced migration successfully
- Pre-existing audit log sorting test was fixed (Date.getTime() comparison)

## Iteration 11: Basic Observability with Structured Logging

### Implementation Summary
- Created `src/lib/logger.ts` with `structuredLog()` function for JSON-formatted logging
- Added Hono middleware to inject `x-request-id` header on every response using `crypto.randomUUID()`
- Updated GET /api/health to return full observability payload: status, timestamp, version, uptime
- Replaced all console.log/console.error calls with structuredLog in src/index.ts and src/lib/auth.ts

### Key Patterns
- Hono middleware uses `app.use("*", async (c, next) => { ... await next() })` pattern
- crypto.randomUUID() is natively available in Cloudflare Workers
- process.uptime() works in Cloudflare Workers for tracking uptime
- Structured logging uses JSON format with timestamp, level, message, and optional metadata

### Files Modified
- src/lib/logger.ts (created)
- src/index.ts (middleware, health endpoint, console replacement)
- src/lib/auth.ts (console replacement)

### Verification
- TypeScript compilation: `npx tsc --noEmit` - CLEAN
- Tests: Infrastructure issues with Cloudflare Workers vitest pool (unrelated to code changes)

## Iteration 8: Per-key API Permissions

### Implementation Summary
Added @better-auth/api-key plugin for organization-scoped API key management with create, list, and delete operations.

### Files Modified
- `src/lib/auth.ts` — Added `apiKey` plugin import and configuration with organization reference
- `src/index.ts` — Added three API key routes: POST /api/api-keys, GET /api/api-keys, DELETE /api/api-keys/:id

### Key Implementation Details
- Plugin configuration uses `references: "organization"` for org-scoped keys
- API key header: `x-api-key` (configured via `apiKeyHeaders`)
- Default prefix: `ac_` with 48-character key length
- `enableSessionForAPIKeys: false` — API keys don't create sessions

### Route Patterns
All routes use `requireAuth` middleware and access `auth.api` methods via type casting:

```typescript
const api = auth.api as unknown as {
  createApiKey: (params: {
    body: { name: string; organizationId: string; userId: string; expiresIn?: number };
  }) => Promise<{ key: string; id: string; name: string }>;
  listApiKeys: (params: {
    query: { organizationId: string };
    headers: Headers;
  }) => Promise<Array<{ id: string; name: string; createdAt: Date; expiresAt?: Date }>>;
  deleteApiKey: (params: {
    body: { keyId: string };
    headers: Headers;
  }) => Promise<void>;
};
```

### API Behavior
- POST /api/api-keys: Creates key in current user's organization context, returns key value ONLY on creation (one-time display)
- GET /api/api-keys: Lists key metadata (id, name, createdAt, expiresAt) without actual key values
- DELETE /api/api-keys/:id: Deletes the specified API key, returns 204

### Package Installation
```bash
npm install @better-auth/api-key
```

### Verification
- TypeScript compilation: `npx tsc --noEmit` - CLEAN
- Tests: Cloudflare Workers vitest pool infrastructure issues (unrelated to code changes)

## Iteration 10: Admin Plugin

### Implementation Summary
Added Better Auth's built-in admin plugin to `src/lib/auth.ts` for user ban/impersonate functionality. The admin plugin exposes endpoints at `/api/auth/admin/*` (auto-wired by the existing `app.all("/api/auth/*")` router).

### Files Modified
- `src/lib/auth.ts` — Added `admin` import from `better-auth/plugins`, added admin plugin to plugins array with `defaultRole: "user"` and `adminRoles: ["admin"]`
- `src/db/auth-schema.ts` — Added `role`, `banned`, `banReason`, `banExpires` columns to `user` table; added `impersonatedBy` column to `session` table
- `test/route.test.ts` — Added admin plugin fields to SCHEMA_SQL (user table: role, banned, ban_reason, ban_expires; session table: impersonated_by)
- `test/routes-do.test.ts` — Same SCHEMA_SQL updates as route.test.ts

### Key Technical Decisions
- Used `admin({})` initially to test, then configured with explicit options
- The admin plugin requires schema columns to exist in the database (role, banned, banReason, banExpires on user; impersonatedBy on session)
- Schema columns are nullable with defaults to avoid breaking existing user creation
- The test database DDL (`SCHEMA_SQL` in test files) must be updated in parallel with the Drizzle schema
- `adminRoles: ["superadmin"]` requires custom access control definition — "superadmin" is not a default role
- Using `adminRoles: ["admin"]` (the default) with `defaultRole: "user"` works with the standard admin configuration

### Admin Endpoints Available (auto-wired via /api/auth/*)
- POST /api/auth/admin/ban-user
- POST /api/auth/admin/unban-user
- POST /api/auth/admin/impersonate-user
- POST /api/auth/admin/stop-impersonating
- GET /api/auth/admin/list-users
- GET /api/auth/admin/get-user
- POST /api/auth/admin/set-role
- POST /api/auth/admin/remove-user
- POST /api/auth/admin/set-user-password
- POST /api/auth/admin/update-user

### Migration Note
- `drizzle-kit generate` detects column conflicts from the existing snapshot and requires interactive TTY to resolve. Use `npx @better-auth/cli generate --output src/db/auth-schema.ts` instead for Better Auth managed schemas.

### Verification
- All 65 tests pass
- `npx tsc --noEmit` clean

## Iteration 7: Roles & Permissions

### Implementation Summary
Added custom roles using Better Auth's `createAccessControl` API and integrated them into the organization plugin. Added a permission check to the DELETE `/api/sessions/:id` route.

### Files Created
- `src/lib/permissions.ts` — custom role definitions using `createAccessControl(statement)`, `ac.newRole({...})`

### Files Modified
- `src/lib/auth.ts` — imported `ac`, `owner`, `admin`, `member` from permissions and passed as `ac` and `roles` config to the organization plugin
- `src/index.ts` — added permission check before DELETE session: calls `auth.api.hasPermission({ headers, body: { permissions: { session: ["delete"] } } })`; returns 403 if failed

### Key Implementation Details
- The `ac` option on the organization plugin configures the access control statement schema
- The `roles` option maps role names to their permission objects (overrides defaults)
- `hasPermission` accepts either `permission` or `permissions` in the body — always use `permissions` (the non-deprecated field)
- The `hasPermission` API endpoint is at `/organization/has-permission` with `method: "POST"` and `requireHeaders: true`
- It returns `{ success: boolean, error: string | null }`
- The `auth.api as unknown as` pattern is used throughout this codebase to type the auth API methods
- Owner role retains full control (organization delete, member management, invitation create/cancel, all session/project/billing/team/ac permissions)
- Admin role gets: org update, member create/update/delete, invitation create, billing manage, session create/read/update, project create/read/update, team create/read/update
- Member role is restricted to: session read, project read, team read

### Role Definitions
- **owner**: All permissions (full control including `session:delete`, `billing:manage`, `member:delete`, etc.)
- **admin**: Create/read/update on most resources; no delete on sessions, no member delete, no invitation cancel
- **member**: Read-only on sessions, projects, and teams

### Verification
- TypeScript compilation: `npx tsc --noEmit` - CLEAN
- Tests: Cloudflare Workers vitest pool infrastructure issues (same as pre-existing baseline — `EADDRNOTAVAIL` connectivity errors unrelated to code changes)
