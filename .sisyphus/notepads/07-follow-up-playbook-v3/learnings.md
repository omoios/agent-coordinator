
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
