# require-auth-fallthrough — API key errors silently fall through to weaker auth

[Parent: 2026 require-auth-fallthrough](../gaps-and-issues.md#2026-require-auth-fallthrough--api-key-errors-silently-fall-through-to-weaker-auth)

## Current State

The `requireAuth` function at `src/lib/route-auth.ts:81-249` has two distinct security
holes that compound each other:

### Hole 1: API key verification error → silent fallthrough (lines 161-163)

```ts
// src/lib/route-auth.ts:161-163
} catch {
  // verifyApiKey threw — fall through to other auth methods
}
```

When `verifyApiKey()` on line ~111 throws (e.g., DB connection failure, transient PG
pool exhaustion, D1 read timeout), the `catch` block is **completely empty** — no log,
no error metric, no fail-closed 500/503. The function proceeds to try Bearer and cookie
paths on lines 166-248.

**Consequence**: A transient infrastructure error on the primary auth mechanism silently
downgrades to a weaker mechanism. If the request also carries a valid Bearer token or
session cookie (e.g., from a developer's local tools), the request **succeeds** as a
weaker principal — no error raised anywhere, the exact condition hidden.

The same pattern exists in the **duplicate** copy of this logic at
`src/index.ts:811-813` (also bare `catch { }` with no logging or fail-closed guard).

### Hole 2: Bearer fast-path skips session revocation check (lines 168-191)

```ts
// src/lib/route-auth.ts:168-191
if (authorization?.startsWith("Bearer ")) {
  try {
    const tokenValue = authorization.slice(7);
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const sessionRow = await db.query.session.findFirst({
      where: eq(sessionTable.token, tokenValue),
    });
    if (sessionRow && sessionRow.expiresAt > new Date()) {
      // ... proceed ...
      return;
    }
  } catch {
    // Token lookup failed — fall through to full auth
  }
}
```

The Bearer fast-path does a **raw `session.token` DB lookup** — it never calls Better
Auth's `auth.api.getSession()`. Better Auth's `getSession()` performs additional checks:

- Session revocation (deleted/invalidated sessions)
- Session expiration beyond the raw `expiresAt` field (IA/adaptive expiry)
- User account disabled/deleted status

**Consequence**: If a user's session is revoked (e.g., admin force-logout, breached
token rotation), the raw `session.token` lookup still finds the row and returns it.
The Bearer token remains valid until its `expiresAt` TTL, even though Better Auth
considers it revoked.

### Redundant work

`createAuth()` is called **twice** per request — once for the API key attempt (line 87)
and once for the full cookie/session path (line 194). This reconstructs the entire
Better Auth instance including plugin initialization.

## Affected code paths

| Location | Issue | Lines |
|----------|-------|-------|
| `src/lib/route-auth.ts` — `requireAuth()` — API key catch block | Empty `catch` — no log, no fail-closed | 161-163 |
| `src/index.ts` — duplicate auth logic — API key catch block | Same empty `catch` | 811-813 |
| `src/lib/route-auth.ts` — `requireAuth()` — Bearer fast-path | No `getSession()` — revoked sessions stay valid | 168-191 |
| `src/index.ts` — duplicate Bearer fast-path | Same bypass | 825-835 |
| `src/lib/route-auth.ts` — `createAuth()` called twice | Redundant instance construction | 87, 194 |
| `src/index.ts` — `createAuth()` called once but logic duplicated | 2750-line Hono monolith with stale copy | 767-851 |

## Remediation Plan

### Step 1: Fail closed on API key verification errors

**File**: `src/lib/route-auth.ts`
**Target lines**: 161-163

Replace the empty `catch` block with fail-closed behavior:

```ts
} catch (e) {
  // verifyApiKey threw — a transient infra error must NOT downgrade auth.
  // Fail closed: log the error and return 503 so the caller retries instead
  // of silently falling through to weaker auth mechanisms.
  const msg = e instanceof Error ? e.message : String(e);
  c.get("log")?.error("auth.apiKey.error", { error: msg });
  return c.json(
    { error: "Authentication service unavailable. Retry your request." },
    503,
  );
}
```

**Why 503 and not 500**: The error is transient (DB connection, network). A 503 signals
retry-ability; middleware/infra (Cloudflare, CDNs, client libs) may retry automatically.

### Step 2: Fix the duplicate in `src/index.ts`

**File**: `src/index.ts`
**Target lines**: 811-813

Apply the identical `catch` block:

```ts
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  getLogger(c)?.error("auth.apiKey.error", { error: msg });
  return c.json(
    { error: "Authentication service unavailable. Retry your request." },
    503,
  );
}
```

(Note: `src/index.ts` uses `getLogger(c)` instead of `c.get("log")` — use the pattern
that matches the file.)

### Step 3: Add session revocation check to the Bearer fast-path

**File**: `src/lib/route-auth.ts`
**Target lines**: 168-191

Two options, choose one:

**Option A (Conservative — add `getSession()` call)**:
Before the raw `session.token` lookup, attempt `getSession()` first. If it succeeds, the
session is valid (Better Auth has confirmed it). If it fails, fall through to the raw
lookup only when `getSession()` is genuinely unavailable (not just "session not found"):

```ts
// Try Better Auth getSession first (validates revocation, user status)
const authSession = await auth.api.getSession({
  headers: c.req.raw.headers,
});
if (authSession) {
  // getSession confirmed session validity — proceed
  const orgId = (authSession.session as { activeOrganizationId?: string | null })
    .activeOrganizationId;
  const teamId = (authSession.session as { activeTeamId?: string | null })
    .activeTeamId;
  try {
    const ctx = await resolveContext(c.env, authSession.user.id, orgId, teamId);
    c.set("userId", ctx.userId);
    c.set("organizationId", ctx.organizationId);
    c.set("teamId", ctx.teamId ?? null);
    c.set("principalKind", "user");
    c.set("scopes", null);
    c.set("apiKeyId", null);
    return;
  } catch { /* fall through to raw lookup */ }
}
// Fall through to raw session.token lookup (backward compat, but weaker)
```

**Option B (Aggressive — remove the raw fast-path entirely)**:
The Bearer fast-path was added as a performance optimization (one raw DB query vs.
Better Auth's full session verification + cookie dance). If the `getSession()` call
performs acceptably, remove the fast-path and let all Bearer/cookie traffic go
through `getSession()`.

**Recommended**: Option A. The fast-path has value for non-revoked sessions (avoids
Better Auth's cookie parsing overhead). But gate the raw path behind `getSession()`
failure, not the other way around.

### Step 4: Consolidate `createAuth()` to a single call

**File**: `src/lib/route-auth.ts`
**Target**: Lines 87 and 194

Hoist the `createAuth()` call to the top of `requireAuth()` so it is constructed once:

```ts
export async function requireAuth(c: RouteContext): Promise<Response | undefined> {
  const auth = createAuth({
    HYPERDRIVE: c.env.HYPERDRIVE,
    BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET,
    // ... all env bindings ...
  });

  // Try API key first...
  if (apiKeyHeader) {
    try {
      // use `auth` (already constructed)
      const result = await (auth.api as ...).verifyApiKey({ body: { key: apiKeyHeader } });
      // ...
    } catch {
      return c.json({ error: "..." }, 503);  // fail closed
    }
  }

  // Use same `auth` instance for Bearer/cookie paths
  // ...
}
```

Delete the second `createAuth()` call at line 194 entirely.

### Step 5: Fix the duplicate in `src/index.ts`

**File**: `src/index.ts`
**Target**: Lines ~745-851

This is the same logic as `route-auth.ts` but embedded in the 2750-line Hono monolith.
The Void migration (Phase 2, `routes/`) should replace `src/index.ts` route
registrations with Void file-routed handlers that import `requireAuth` from
`route-auth.ts`. In the interim, apply Steps 1-2 to silence the security hole.

### Step 6: Add tests

**File**: New file at `test/route-auth.test.ts` or extend `test/route.test.ts`

Test scenarios:

1. **API key verify throws fail-closed**: Mock `verifyApiKey` to throw. Send `x-api-key`
   header. Expect **503** — not 401, not 200.
   - Include a Bearer token in the same request — must still get 503 (not silently
     downgrade to Bearer).

2. **API key verify succeeds**: Normal path still works — `x-api-key` returns 200 from
   the target route.

3. **Revoked session rejected**: Create a session via Better Auth, revoke it, then send
   the Bearer token. Expect **401** — the fast-path must reject revoked sessions.

4. **Transient DB error does not downgrade**: Simulate DB failure during `verifyApiKey`
   (e.g., disconnect the PG pool). Send `x-api-key`. Expect **503**.

## Success Criteria

- [ ] `requireAuth()` returns **503** when `verifyApiKey()` throws, with a logged error
- [ ] Bearer fast-path calls `getSession()` (or a revocation check) before accepting the token
- [ ] `createAuth()` is called **once** per `requireAuth()` invocation
- [ ] `src/index.ts` duplicate auth block has the same fail-closed catch
- [ ] **No silent downgrade**: a request with both a valid Bearer token and a throwing
      `verifyApiKey()` gets 503, not a successful auth as Bearer principal
- [ ] Tests exist for all four scenarios in Step 6
- [ ] Existing auth tests still pass (regression guard)

## Dependencies

- None — this is self-contained within `src/lib/route-auth.ts` and `src/index.ts`
- The Void migration (Phase 2) will eliminate the `src/index.ts` duplicate when
  those routes migrate to `routes/` and use `requireAuth` from `route-auth.ts`

## Files to Modify

| File | Lines | Change |
|------|-------|--------|
| `src/lib/route-auth.ts` | 161-163 | Replace empty `catch` with fail-closed 503 |
| `src/lib/route-auth.ts` | 168-191 | Add `getSession()` call before raw fast-path |
| `src/lib/route-auth.ts` | 87, 194 | Hoist `createAuth()` to single call at function top |
| `src/index.ts` | 811-813 | Replace empty `catch` with fail-closed 503 (same as Step 1) |
| `src/index.ts` | 825-835 | Add session revocation check (same as Step 3) |
| `test/route-auth.test.ts` | new | Tests for all four scenarios |
