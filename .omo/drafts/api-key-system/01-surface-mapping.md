# Surface Mapping — API Key System

## Layer 1: Better Auth API Key Plugin

### Apikey Table (`src/db/auth-schema.ts:103-136`)

**Columns**: id, name, prefix, key_hash, owner_id (FK user), referenceId, metadata, permissions, expiresAt, createdAt, updatedAt

**Key model fields**:
- `permissions` — scope string array (e.g. `["sessions:read","runs:write"]`)
- `metadata` — stores `organizationId` for tenant binding
- `referenceId` — set to `userId` for user-attribution
- `expiresAt` — 90-day default, enforced at mint

### Auth Config (`src/lib/auth.ts:74-85`)

```typescript
apiKey: {
  rateLimit: { enabled: true, maxRequests: ..., windowSeconds: ... },
  expiresIn: 90 * 24 * 60 * 60, // 90 days
  defaultScopes: ["sessions:read","sessions:write","runs:read","runs:write"]
}
```

## Layer 2: Self-Mint Endpoint

### `POST /api/me/api-key` (`src/index.ts:~L406-490`)

**Flow**:
```
Authenticated user POSTs { name, scopes?, expiresIn? }
  → validate scopes ⊆ KNOWN_SCOPES
  → validate api-key principal can't escalate past own grant
  → create key with default scopes if not specified
  → return { key, id, name, scopes, expiresAt }
```

**Default scopes**: `sessions:read`, `sessions:write`, `runs:read`, `runs:write` (no secrets/audit/keys)

## Layer 3: Scope Enforcement

### `KNOWN_SCOPES` (`src/lib/require-scope.ts`)

| Scope Group | Actions | Wired On |
|---|---|---|
| `sessions` | read, write, stop, connect | Session create/spawn/stop |
| `runs` | read, write | Run history/list |
| `secrets` | read, write | Secret CRUD |
| `audit` | read | (future) |
| `environments` | read, write | Environment CRUD |
| `keys` | mint | (future) |

### `requireScope(...)` Gate

- Principal kind `'user'` → bypasses (humans always full-scope)
- Principal kind `'apiKey'` → AND-subset check: does key have ALL requested scopes?
- `scopes=null` → grandfathered (from before scope enforcement)

## Layer 4: Spawn Flow (Current)

### Current Steps (index.ts → session-do.ts)

```
1. ✅ Verify API key (requireAuth)
2. ✅ Resolve tenant/organization (resolveContext)
3. ✅ Check key status & expiry
4. ❌ Check scopes (not enforced at spawn — only at route level)
5. ❌ Check repo/environment restrictions (doesn't exist)
6. ❌ Check budgets/rate limits (doesn't exist)
7. Create run record
8. ❌ Resolve environment profile (doesn't exist)
9. ❌ Resolve secret allowlist (injects ALL secrets)
10. Mint GitHub installation token
11. Start sandbox
12. Stream events
```

## Layer 5: Missing Surfaces

### `restrictions_json` (not built)
- `repos`: repo allow-list (which repos this key can spawn against)
- `environments`: env restriction (staging/production/development)
- `agent_modes`: read_only, draft_pr, full_access
- `model_routes`: coding-default, planning-deep, eval-strict
- `production_secrets`: boolean
- `approval_bypass`: boolean
- `ip_allowlist`: optional CIDR ranges

### `limits_json` (not built)
- `per_run_budget`: max spend per run in cents
- `concurrency`: max simultaneous runs
- `max_runs_per_day`: optional

### Key Lifecycle (not built)
States: `active` → `suspended` → `expired`/`revoked`
Revocation cascade: block new runs → cancel active runs → revoke child tokens → audit
