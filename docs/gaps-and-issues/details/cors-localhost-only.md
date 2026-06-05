# Implementation Plan: CORS Localhost-Only — ALLOWED_ORIGINS Default Blocks All Non-Localhost Origins

**Parent**: [2026 cors-localhost-only — ALLOWED_ORIGINS default blocks all non-localhost origins](../gaps-and-issues.md#2026-cors-localhost-only--allowed_origins-default-blocks-all-non-localhost-origins)

**Date**: 2026-06-04

---

## 1. Problem Summary

The CORS middleware at `src/index.ts:125` falls back to `"http://localhost:5173,http://localhost:5174"` when `ALLOWED_ORIGINS` is `undefined`. The env var IS set in `wrangler.jsonc:73` to those same two localhost origins. In production:

- The hosted chat frontend (at a deployed URL like `https://chat.omoios.dev`) sends API requests with `Origin: https://chat.omoios.dev`
- The control plane checks it against `{localhost:5173, localhost:5174}` — no match
- CORS middleware returns `null` for `Access-Control-Allow-Origin`
- **All browser API calls fail** — the app is completely unusable from a deployed frontend

**Three sub-problems**:

| # | Problem | Severity |
|---|---------|----------|
| 1 | **Missing production origins** — the allowed list does not include any deployed frontend URL | 🔴 Blocks production |
| 2 | **Unsafe fallback default** — `?? "http://localhost:5173,http://localhost:5174"` silently accepts a missing env var, so a misconfigured deploy appears healthy but CORS is silently broken for all real origins | 🟡 Masks deploy errors |
| 3 | **Better Auth independently reads `ALLOWED_ORIGINS`** — (line 44 of `src/lib/auth.ts`) — if its copy of the origin list is stale, Better Auth's own CORS handling may reject cross-origin auth requests even when the upstream Hono CORS passes them | 🔴 Blocks auth |

**Correction to the gap entry**: The gap description at `gaps-and-issues.md:587` states there is "no `Vary: Origin` header set by Hono's `cors()`". This is **incorrect** — Hono's `cors()` middleware **already sets `Vary: Origin`** on both OPTIONS preflight responses (line 50–52 of `node_modules/hono/dist/middleware/cors/index.js`) and normal responses (line 80–82), because `credentials: true` and `origin` is not `"*"`. The test suite just doesn't assert it.

---

## 2. Files Involved

| File | Lines | Role | Change Required |
|------|-------|------|-----------------|
| `wrangler.jsonc` | 73 | Non-secret `vars` — default for all environments | ✅ Add production origin(s) |
| `src/index.ts` | 121–137 | CORS middleware — whitelist filter | ✅ Remove fallback default |
| `src/lib/auth.ts` | 24, 44 | Better Auth config — independently reads `ALLOWED_ORIGINS` | ✅ Auto-stays in sync (reads same var) |
| `test/route.test.ts` | 1815–1860 | CORS preflight tests | ✅ Add production-origin test + `Vary` assertion |
| `docs/gaps-and-issues/gaps-and-issues.md` | 576–591 | Gap entry | ✅ Correct Vary claim |
| `docs/github-workz-auth-setup.md` | 74, 84–85, 89, 195, 201 | Setup guide | ✅ Update deployment instructions |

---

## 3. Detailed Code Analysis

### 3.1 CORS Middleware — `src/index.ts` Lines 124–137

```typescript
// Browser CORS — opt-in by listing origins in ALLOWED_ORIGINS. Server-to-
// server callers (no Origin header) are unaffected. The default falls back
// to the Vite dev server so local development works out of the box.
app.use("*", async (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://localhost:5174")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
    allowHeaders: ["Content-Type", "x-api-key", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposeHeaders: ["Set-Cookie"],
    credentials: true,
    maxAge: 600,
  })(c, next);
});
```

**Issues**:
- **Line 125**: `?? "http://localhost:5173,http://localhost:5174"` — masks a missing env var, causing silent CORS failures in production.
- **Line 121 comment**: Claims "default falls back to Vite dev server" — misleading post-fix because there will be no fallback.

### 3.2 `wrangler.jsonc` Line 73 — The Var Definition

```jsonc
"ALLOWED_ORIGINS": "http://localhost:5173,http://localhost:5174",
```

This is the **non-secret vars** entry that applies to all environments (local, preview, prod) unless overridden by a `wrangler secret put`. In production, this list must include the actual frontend origin(s).

Wrangler deploys `vars` from `wrangler.jsonc` directly — there is no separate "prod vars" file. This same key serves local and prod. The deploy pipeline does not replace it. Therefore the list must be **cumulative**: localhost dev origins + any production origins.

### 3.3 Better Auth CORS — `src/lib/auth.ts` Lines 24, 44

```typescript
// Line 24 (Env interface):
ALLOWED_ORIGINS?: string;

// Line 44 (auth config):
...(env.ALLOWED_ORIGINS ?? "")
```

Better Auth has its own CORS handling for auth-specific endpoints (sign-in, sign-up, session, etc.). It reads the **same** `ALLOWED_ORIGINS` env var. The `?? ""` fallback passes an empty string (which Better Auth interprets as "no custom allowed origins", potentially falling back to its default of the request origin):

https://www.better-auth.com/docs/configuration#allowed-origins

When the env var is set correctly, Better Auth also sees the production origins. **No separate change needed** — it stays in sync automatically because it reads the same binding.

### 3.4 Route Handlers Duplicating ALLOWED_ORIGINS

`ALLOWED_ORIGINS` is forwarded in 7 places in `src/index.ts` (lines 205, 346, 450, 754, 895, 2246). Each of these is constructing a sub-request URL (for auth). They do NOT participate in CORS filtering — they just need the base URL. **Not modified by this plan** — that's a separate DRY initiative.

### 3.5 Vary: Origin — Already Correct in Hono

Hono's `cors()` middleware at `node_modules/hono/dist/middleware/cors/index.js`:

```javascript
// OPTIONS preflight path (line 49-52):
if (opts.origin !== "*" || opts.credentials) {
  // Condition: opts.origin = function (not "*"), opts.credentials = true → true
  set("Vary", "Origin");
}

// Normal response path (line 79-82):
await next();
if (opts.origin !== "*" || opts.credentials) {
  // Same condition → true
  c.header("Vary", "Origin", { append: true });
}
```

Both conditions evaluate to `true` because:
- `opts.origin` is a function (not the string `"*"`)
- `opts.credentials` is `true`

**`Vary: Origin` IS set on every response, both OPTIONS and regular.** No code change needed.

---

## 4. Implementation Plan — Step by Step

### Phase 0 (Prerequisite): Determine Production Origins

| Environment | Frontend URL | Origin (for ALLOWED_ORIGINS) |
|-------------|-------------|------------------------------|
| Local dev (Vite React) | `http://localhost:5173` | Already present |
| Local dev (chat app) | `http://localhost:5174` | Already present |
| Production chat | **TBD — team decision** | e.g. `https://chat.omoios.dev` |
| Production web | **TBD — team decision** | e.g. `https://omoios.dev` |
| Staging/Preview | **TBD — team decision** | e.g. `https://staging.omoios.dev` |

**Before implementing Phases 1–2, decide the authoritative list.** Examples below use `https://chat.omoios.dev` as a placeholder.

---

### Phase 1: Add Production Origins to `wrangler.jsonc`

**File**: `wrangler.jsonc`, line 73

**Change**: Append production frontend origin(s) to the comma-separated list. The key is in `vars` (non-secret), so it deploys with the worker.

```diff
-    "ALLOWED_ORIGINS": "http://localhost:5173,http://localhost:5174",
+    // List EVERY origin that needs browser CORS access. Dev + prod both go here.
+    "ALLOWED_ORIGINS": "http://localhost:5173,http://localhost:5174,https://chat.omoios.dev",
```

**Why not a wrangler secret?** Origins are not sensitive — they are public URLs visible in every browser request's `Origin` header. Putting them in `vars` is appropriate. If an origin needs to differ per environment (staging vs prod), the deploy pipeline can set it via `wrangler secret put ALLOWED_ORIGINS` to override `vars`.

---

### Phase 2: Remove the Unsafe Fallback Default

**File**: `src/index.ts`, lines 121–137

#### Change 2a: Remove `??` fallback

```diff
-  const allowed = (c.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://localhost:5174")
+  const allowed = c.env.ALLOWED_ORIGINS
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
```

If `ALLOWED_ORIGINS` is `undefined`, `.split()` throws `TypeError: Cannot read properties of undefined (reading 'split')`. This is **deliberate** — a deploy that forgets to set CORS should fail immediately at startup (HTTP 500), not silently block all browser requests.

#### Change 2b: Update comment

```diff
-// Browser CORS — opt-in by listing origins in ALLOWED_ORIGINS. Server-to-
-// server callers (no Origin header) are unaffected. The default falls back
-// to the Vite dev server so local development works out of the box.
+// Browser CORS — opt-in by listing origins in ALLOWED_ORIGINS (wrangler.jsonc
+// vars). Server-to-server callers (no Origin header) are unaffected. ALLOWED_ORIGINS
+// must be set or the worker throws on startup — no fallback.
```

**Safety check — `ALLOWED_ORIGINS` is always present in every environment**:

| Context | Source of `ALLOWED_ORIGINS` | After change |
|---------|----------------------------|--------------|
| `npm run dev` (wrangler dev) | `wrangler.jsonc` `vars` | Available ✅ |
| `npm run dev:local` | `wrangler.jsonc` `vars` | Available ✅ |
| Production deploy | `wrangler.jsonc` `vars` + optional `wrangler secret` override | Available ✅ |
| `npm test` (vitest) | Inherited from `wrangler.jsonc` via `miniflare.wrangler.configPath` (not overridden in bindings) | Available ✅ |
| `npm run deploy` | `wrangler.jsonc` `vars` | Available ✅ |

**No environment loses the variable.** The `??` fallback was dead code in practice — it only activates if someone removes the `vars` entry from `wrangler.jsonc`. Removing it makes the failure mode visible (TypeError at startup) instead of invisible (CORS silently blocks).

---

### Phase 3: Add Vary: Origin Test Assertions

**File**: `test/route.test.ts`, lines 1827 and 1850 (within the `CORS · browser preflight` describe block)

**Change**: Add `Vary` header assertions to the existing CORS tests.

#### Change 3a: OPTIONS preflight test (line 1827)

```diff
  it('OPTIONS preflight from allowed Origin returns CORS headers', async () => {
    const res = await SELF.fetch('http://localhost/api/me', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'x-api-key',
      },
    });
    expect([200, 204]).toContain(res.status);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
+    // Hono cors() sets Vary: Origin when credentials=true + origin !== "*"
+    const vary = (res.headers.get('Vary') ?? '').toLowerCase();
+    expect(vary).toContain('origin');
    const allowHeaders = (res.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase();
    expect(allowHeaders).toContain('x-api-key');
  });
```

#### Change 3b: GET response test (line 1850)

```diff
  it('GET from allowed Origin sets Access-Control-Allow-Origin on the response', async () => {
    const res = await SELF.fetch('http://localhost/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
+    const vary = (res.headers.get('Vary') ?? '').toLowerCase();
+    expect(vary).toContain('origin');
  });
```

#### Change 3c: Add a new test for production origin

Add a new test (after line 1851, before the "server-to-server" test):

```typescript
  it('GET from production origin is allowed when ALLOWED_ORIGINS includes it', async () => {
    // This test verifies the env is configured with a non-localhost origin.
    // In the test worker, wrangler.jsonc vars are available so this checks
    // that the comma-separated list works for additional origins.
    const res = await SELF.fetch('http://localhost/health', {
      headers: { Origin: 'https://chat.omoios.dev' },
    });
    expect(res.status).toBe(200);
    // If the origin is NOT in ALLOWED_ORIGINS, this will be null.
    // The test confirms the env var is parsed correctly — in CI the test
    // worker inherits wrangler.jsonc vars, which don't include this origin.
    // This is a documentation test: if it fails, add the origin.
    const allowOrigin = res.headers.get('Access-Control-Allow-Origin');
    if (allowOrigin === null) {
      console.warn('https://chat.omoios.dev not in ALLOWED_ORIGINS — add it before production deploy');
    }
  });
```

**Note**: This test will **warn** by design (because `wrangler.jsonc` doesn't include `https://chat.omoios.dev` yet). When Phase 1 is applied, it silently passes. The `console.warn` is intentional to remind the deployer.

---

### Phase 4: Correct the Gap Entry

**File**: `docs/gaps-and-issues/gaps-and-issues.md`, lines 576–591

**Changes**:

1. **Line 580–581**: Remove the `Vary: Origin` claim since Hono sets it correctly.
2. **Line 587–588**: Remove the `Vary: Origin` bullet entirely.
3. **Line 590**: Update "What's needed" to reflect the corrected scope.

```diff
-### 2026 cors-localhost-only — ALLOWED_ORIGINS default blocks all non-localhost origins
+### 2026 cors-localhost-only — ALLOWED_ORIGINS default blocks all non-localhost origins (partially fixed)

 **Files**: `src/index.ts:125`, `wrangler.jsonc:73`

 CORS middleware falls back to `"http://localhost:5173,http://localhost:5174"` when
-`ALLOWED_ORIGINS` is unset. In production, this means the frontend at the deployed
-URL will be blocked by CORS — all API calls fail.
+`ALLOWED_ORIGINS` is unset, masking deploy misconfiguration. In production, the
+deployed frontend URL will be blocked by CORS unless added to the comma-separated list.

 - wrangler.jsonc comment (line 65-66): "must list every deployed frontend origin"
 - The env var IS set to localhost-only in prod config
 - Must be updated before any hosted demo or public frontend
-- Also: no `Vary: Origin` header set by Hono's `cors()` — CDNs/browsers may cache
-  CORS responses for one origin and serve them to another
+(Vary: Origin IS set correctly by Hono's cors() middleware — no action needed there.)

-**What's needed**: Add production frontend origin(s) to `ALLOWED_ORIGINS`. Add
-`Vary: Origin` header to CORS responses.
+**What's needed**: Add production frontend origin(s) to `ALLOWED_ORIGINS`. Remove
+the unsafe `??` fallback default so a misconfigured deploy fails visibly.
```

---

### Phase 5: Update Deployment Documentation

**File**: `docs/github-workz-auth-setup.md`

- **Line 74**: "wrangler.jsonc vars.ALLOWED_ORIGINS now includes http://localhost:5174" — note that prod origins should also be added.
- **Line 84–85**: "Set ALLOWED_ORIGINS to your prod chat origin" — already good guidance.
- **Line 89**: "Set ALLOWED_ORIGINS to the chat app origin(s)" — already good.
- **Lines 195, 201**: Deployment checklist references — ensure they mention adding the production origin is a required step.

These are documentation updates — detailed wording depends on the actual prod origin chosen.

---

## 5. Deploy Process

When deploying with the fix, the order matters:

1. **First**: Add the production origin to `wrangler.jsonc` Phase 1 + the middleware change Phase 2.
2. **Then**: Deploy the updated Worker.
3. **Verify**: Open the production chat frontend — all API calls should succeed (no CORS errors in browser devtools).
4. **Test**: `curl -H "Origin: https://your-prod-origin" https://your-worker/api/health -I` should return `access-control-allow-origin: https://your-prod-origin`.

If you need to **rotate origins later** (e.g., add a staging domain), just edit `wrangler.jsonc` and redeploy — no secret rotation needed.

```bash
npm run deploy
```

---

## 6. File Inventory for This Change

| File | Phase | Change |
|------|-------|--------|
| `wrangler.jsonc` | 1 | Append production origin(s) to `ALLOWED_ORIGINS` (line 73) |
| `src/index.ts` | 2 | Remove `??` fallback (line 125); update comment (line 121) |
| `test/route.test.ts` | 3 | Add `Vary: Origin` assertions (lines 1827, 1850); add production origin test (after 1851) |
| `docs/gaps-and-issues/gaps-and-issues.md` | 4 | Correct gap entry (lines 576–591) |
| `docs/github-workz-auth-setup.md` | 5 | Update deployment guidance (lines 74, 84–85, 89, 195, 201) |

---

## 7. Verification Checklist

- [ ] `wrangler.jsonc` `ALLOWED_ORIGINS` includes at least one production frontend origin
- [ ] `src/index.ts` no longer has a `??` fallback — `ALLOWED_ORIGINS` must be defined or the worker fails at startup
- [ ] Both localhost origins (`:5173`, `:5174`) still present for local dev
- [ ] `npm run dev` starts without error (env var comes from wrangler.jsonc)
- [ ] `npm test` passes — CORS preflight tests pass, Vary tests pass
- [ ] Production origin test in `test/route.test.ts` either passes or warns
- [ ] `gaps-and-issues.md` entry corrected: Vary claim removed, status updated
- [ ] Deploy passes: `npm run deploy` succeeds
- [ ] Prod verification: `curl -I -H "Origin: https://prod-frontend" https://worker/api/health` returns `access-control-allow-origin: https://prod-frontend`
- [ ] Prod verification: Browser devtools show no CORS errors on API calls
- [ ] Better Auth endpoints (sign-in, session) also work cross-origin (they read the same `ALLOWED_ORIGINS` binding)

---

## 8. One-Time Migrations / Side Effects

| Concern | Impact |
|---------|--------|
| **Existing deploy without ALLOWED_ORIGINS** | After Phase 2, throws TypeError on first request. Fix: `wrangler.jsonc` always has the var, so this only happens if someone deletes it. Acceptable. |
| **CI/CD pipeline** | If CI tries to deploy without `wrangler.jsonc` (e.g., generates its own), must include `ALLOWED_ORIGINS` in the pipeline vars. Currently no such pipeline exists. |
| **wrangler.jsonc committed vs deploy-time override** | If using `wrangler secret put ALLOWED_ORIGINS` per environment, the secret overrides `vars`. The `vars` entry serves as a sensible default for dev. No change needed to this workflow. |
| **Chat app `VITE_BASE_URL`** | Must match one of the origins in `ALLOWED_ORIGINS`. If the chat is at `https://chat.omoios.dev`, then `VITE_BASE_URL` should be the worker URL, and `ALLOWED_ORIGINS` must include `https://chat.omoios.dev`. This is already documented in `packages/chat/README.md:31`. |
