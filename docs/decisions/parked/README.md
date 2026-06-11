# Parked changes

Work that was built but pulled out to keep the cutover clean. Re-apply when the
feature is actually needed — as its own focused change, not entangled with cutover.

## auth-toggle.patch — DEV-ONLY auth bypass

A single dev-only flag (`DISABLE_AUTH=1`) that, **only** when `ALLOW_LOCAL_ORIGIN=1`
is also set (local dev), short-circuits auth to a fixed dev principal so you can
hit the auth-gated main API end-to-end without signing in. Absent from prod
`wrangler.jsonc`, so it can never weaken production.

**What it touches:**
- `src/lib/route-auth.ts` — `DISABLE_AUTH` binding, `isAuthDisabled()`,
  `DEV_BYPASS_PRINCIPAL`, and an early bypass in `requireAuth()`.
- `src/index.ts` — the same bypass on the inline WS-upgrade auth path.

**Re-apply:**
```bash
git apply docs/decisions/parked/auth-toggle.patch
```
Then add to `.dev.vars` (gitignored — not in the patch):
```
DISABLE_AUTH=1
```

**Known gap when re-applying:** the bypass set `userId`/`organizationId` but the
fixed dev principal has **no org membership row**, so `requireCapability()` still
returns 403 (`insufficient_role`) on role-gated routes like `session:create`.
To finish it, the bypass must also satisfy the role gate — either seed a dev
member row for `DEV_BYPASS_PRINCIPAL`, or have `requireCapability` treat the
bypass principal as owner when `isAuthDisabled(env)`. Decide that when it's
actually needed.
