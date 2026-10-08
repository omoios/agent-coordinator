# agent-coordinator — Follow-up Playbook (post-Step 9)
## v2: With explicit context recovery for agents + Auditor Reality Check

> **The thesis:** Steps 1–9 shipped the auth foundation. This playbook ships the architecture on top of it. Each iteration is **independently shippable** and ends in a checkable "Done when" state. Pick one based on what your next concrete need is — don't try to ship them all in sequence.

## 🔍 AUDITOR REALITY CHECK (2026-04-27) — READ FIRST

Two explore agents audited the actual codebase vs. the claims below. **The playbook's original v1 "What was already done" section contained aspirational claims that don't match the actual codebase.** This v2 revision annotates every claim with its true status.

### Claim-by-Claim Audit (aligned with actual codebase)

| Claim | Actual Status | Evidence |
|-------|---------------|----------|
| Deployed Cloudflare Worker | ❌ **NOT DEPLOYED** | `npx wrangler deploy --dry-run` succeeds, but worker was never pushed. `npx wrangler whoami` shows `kevin@autoworkz.org` authenticated. |
| D1 database with org-scoped tables | ✅ EXISTS | 11 tables in local D1 including `session_index`, `organization`, `member`, `invitation` |
| Better Auth + organization plugin | ✅ EXISTS | `organization({ teams: { enabled: false } })` in `src/lib/auth.ts` |
| `src/lib/session-repo.ts` with org-scoped queries | ⚠️ MISLOCATED | File exists at `src/lib/session-repo.ts` (flat), NOT `src/lib/repos/session-repo.ts` as originally claimed. No `repos/` directory exists. |
| Auth resolver with cookie + Bearer token | ⚠️ SPLIT | Cookie path in `resolve-context.ts` (called by `requireAuth`). Bearer token handling is in `src/index.ts:57-67`, NOT in `resolve-context.ts`. Lazy personal-org fallback exists (lines 58-64 of index.ts). |
| Session CRUD routes (GET/POST/PATCH/DELETE) | ✅ EXISTS | All 5 routes wired in `src/index.ts`, cross-org denial (404) tested |
| Test suite: 38 tests passing | ✅ 38/38 PASS | `npx tsc --noEmit` clean, all tests pass including multi-org isolation |
| API key plugin (`apiKey`) | ❌ **NOT IMPLEMENTED** | `src/lib/auth.ts` imports only `organization`. No `apiKey` import, no apiKey config. `apikey` table also missing from D1. |
| Console-log invitation email callback | ⚠️ **NOT CONFIGURED** | `invitation` table exists in D1, `member` table exists, but `sendInvitationEmail` callback is NOT configured in `auth.ts`. |
| WebSocket auth foundation | ❌ **NOT IMPLEMENTED** | No WebSocket routes exist in `src/index.ts`. No `upgradeWebSocket()` calls. No `?token=` query param handling. |
| `wrangler.jsonc` with DO bindings | ❌ **NOT IMPLEMENTED** | `wrangler.jsonc` has no `durable_objects` section, no `SESSION_DO` binding |
| `cookieCache: { enabled: false }` | ✅ EXISTS | Line 31-33 of `src/lib/auth.ts` |

### Net Assessment

| Step | Name | Status |
|------|------|--------|
| 1-5 | Auth foundation (Better Auth, org plugin, session CRUD, resolver, tests) | ✅ **DONE** |
| 6 | API key plugin | ❌ **NOT STARTED** |
| 7 | Invitations | ⚠️ **PARTIAL** — schema exists, callback missing, accept route missing |
| 8 | WebSocket auth | ❌ **NOT STARTED** |
| 9 | Live deployment | ❌ **NOT STARTED** — dry-run verified, never pushed |

**Bottom line:** Steps 1-5 are solid. Steps 6-9 were aspirational claims in v1 of this playbook. They are now properly recorded as "to be implemented" in the iterations below.

---

## ⚠️ READ THIS FIRST IF YOU ARE AN AGENT WITH A COMPRESSED CONTEXT

If you're an AI coding agent picking up this work and your context has been compressed, **start here**. Do not skip this section. Do not start coding until you've completed the verification sequence below.

### What was already done before this playbook existed

The user has completed Steps 1-5 of the "auth foundation playbook" (file `06-better-auth-multi-tenant-playbook.md` in the project). That playbook produced:

- ✅ D1 database `agent-coordinator-db` (local, database ID: `a0d8422f-79b7-4f3b-aa35-01091afafb93`) — 11 tables including Better Auth base + `session_index`, `organization`, `member`, `invitation`
- ✅ Better Auth + Drizzle ORM with multi-tenant via the `organization` plugin
- ✅ Session ownership policy: sessions belong to the **active organization at creation time**, DO routing key is `${organizationId}:${sessionId}`
- ✅ `src/lib/session-repo.ts` (flat path, NOT in a `repos/` subdirectory) with org-scoped queries
- ✅ `src/lib/resolve-context.ts` with cookie path (called by `requireAuth` in index.ts); Bearer token handling in `src/index.ts:57-67`; lazy personal-org fallback exists
- ✅ Routes: `GET /api/me`, `GET /api/sessions`, `POST /api/sessions`, `GET /api/sessions/:id`, `PATCH /api/sessions/:id`, `DELETE /api/sessions/:id`
- ✅ Test suite: 38 tests passing, including cross-tenant isolation tests
- ✅ `cookieCache: { enabled: false }` (mandatory due to Better Auth bug #4203 on Workers)

**What was NOT done (aspirational in v1; now properly tracked):**
- ❌ apiKey plugin — NOT in `src/lib/auth.ts`; `apikey` table NOT in D1
- ❌ WebSocket auth — NO routes, NO `upgradeWebSocket()`, NO `?token=` handling
- ❌ Live deployment — dry-run verified but never deployed to Cloudflare
- ⚠️ Invitation email callback — `sendInvitationEmail` NOT configured in `auth.ts`; `GET /accept-invitation/:id` route NOT built

**If any ✅ items are missing, stop and verify with the user before starting any iteration in this playbook.** ❌ items are expected gaps. ⚠️ items need decisions (continue with the planned iteration or defer).

**Always verify against the actual codebase, never against memory.** Run the verification sequence below.

### Verification sequence — run this before any work

Before starting any iteration, run these commands and confirm the output matches expected state:

```bash
cd /Users/kevinhill/Coding/Projects/agent-coordinator

# 1. Confirm the project exists and TypeScript is clean
npx tsc --noEmit
# Expected: 0 errors

# 2. Confirm the test suite passes
npm test
# Expected: 35+ tests passing, including "cross-org isolation" and "stale-org rejection"

# 3. Confirm the auth schema has the expected tables
wrangler d1 execute DB --local --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
# Expected: account, invitation, member, organization, session, session_index, user, verification (11 total)
# NOT expected (not yet implemented): apikey, tenant_secret, audit_log

# 4. Confirm core files exist
ls -la src/lib/auth.ts src/lib/resolve-context.ts src/lib/session-repo.ts src/index.ts src/db/auth-schema.ts src/db/app-schema.ts
# All should exist. Note: session-repo.ts is at src/lib/session-repo.ts (flat), NOT src/lib/repos/session-repo.ts

# 5. Confirm migration files are in place
ls drizzle/0000_needy_roughhouse.sql drizzle/0001_cold_unicorn.sql
# Expected: both files exist (matching `wrangler.jsonc`'s migrations_dir: "./drizzle")
# D1 has both applied:
wrangler d1 execute DB --local --command "SELECT name, applied_at FROM d1_migrations ORDER BY id"
# Expected: 0000_needy_roughhouse.sql (2026-04-27) and 0001_cold_unicorn.sql (2026-04-27)
```

If any verification step fails, **report what's missing to the user before proceeding**. Do not attempt to "fix" missing pieces by re-implementing them — they may exist under different names or in different locations.

### Where to look for context, in priority order

When you need more context about a decision or pattern:

1. **The `.handoffs/` directory** (e.g., `2026-04-27-step1-complete.md`) — status reports from previous agent sessions. Read the most recent one before starting work.
2. **The auth foundation playbook** (`06-better-auth-multi-tenant-playbook.md` in `.sisyphus/plans/`) — explains why specific patterns (factory function, repository, lazy fallback) exist. Read this before refactoring established patterns.
3. **The follow-up playbook** (this file, `07-follow-up-playbook.md`) — what you're reading now, including the Auditor Reality Check above.
4. **The codebase itself** — `src/lib/auth.ts`, `src/lib/resolve-context.ts`, `src/lib/session-repo.ts`, `src/index.ts`. The patterns established there are the patterns to extend.
5. **The architecture reference files** — `docs/references/01-session-durable-object.md` through `docs/references/05-prompt-event-flow.md` plus `docs/references/background-agents-architecture.html`. Read the relevant file(s) before starting any iteration that touches the architecture. The playbook summarizes; the reference files are canonical.

### Decisions that are NOT up for debate

These were decided after multi-turn discussion and committed to. If you find yourself questioning them, you've lost context. Re-read this section.

1. **The org is the tenant.** Better Auth's `organization` table is the tenant. There is no parallel `Tenant` or `Workspace` table. Solo users have a personal org with `metadata.kind: "personal"`. Teams have a separate org. There is exactly one shape.

2. **Every query is scoped through the resolver.** Routes call `resolveContext`. Repos take `AppContext`. Queries `WHERE` on `organizationId`. No exceptions. No admin queries that bypass the pattern.

3. **The DO ID is the enforcement point.** Format: `${organizationId}:${sessionId}`. UserId is `created_by_user_id` for attribution but is NOT part of routing.

4. **Sessions belong to whichever organization is active at creation time.** Personal org → personal session. Team org → team session. The choice is made once. Sessions don't migrate.

5. **`cookieCache: { enabled: false }`** is mandatory. Don't "optimize" by enabling it. Better Auth bug #4203 will silently break sessions on Workers.

6. **`createAuth(env)` is a per-request factory, not a module-scope singleton.** This works in dev but breaks under load if you make it global.

7. **`auth-schema.ts` and `app-schema.ts` are separate files.** The Better Auth CLI overwrites its schema file. If you merge them, you'll lose your app tables on next regeneration.

8. **Path C is the agreed architecture direction.** OpenCode + Modal sandboxes + Bridge protocol, full data plane. Not Anthropic-only. Not lightweight sandbox. The reference architecture files at `docs/references/01-05.md` describe this in detail — read the relevant one before any iteration that touches it. The playbook summarizes; the reference files are canonical.

### Known Gaps (expected — will be implemented in iterations below)

1. **No apiKey plugin or apikey table.** To be implemented in Iteration 1 if API key auth is needed, or as a standalone step.
2. **No WebSocket routes or Durable Objects.** Iteration 1 below builds the Session DO (client-only WebSocket).
3. **No live deployment.** `npx wrangler deploy` has never been run. Dry-run verified. Deploy before any iteration that needs a live endpoint.
4. **No invitation email flow.** `sendInvitationEmail` callback is not configured. `GET /accept-invitation/:id` route does not exist. Iteration 2 builds this.
5. **No `tenant_secret` or `audit_log` tables.** To be implemented in Iterations 4 and 6 respectively.
6. **Migration baseline is clean.** Migration files exist in `drizzle/` (matching `wrangler.jsonc`'s `migrations_dir: "./drizzle"`) and align with the 2 applied D1 migrations (`0000_needy_roughhouse.sql`, `0001_cold_unicorn.sql`). Run `npx drizzle-kit generate` only when you make schema changes — it's idempotent and produces no new files when the schema is unchanged. Do NOT run it preemptively to "fix" a drift problem that doesn't exist.

### Working agreement (unchanged from earlier playbooks)

1. **Stop at every "Done when" gate.** Report status. Wait for confirmation before the next iteration.
2. **One iteration per commit.** Don't bundle.
3. **If you find a problem with the plan, surface it before working around it.** Don't silently make different choices.
4. **Don't initialize git or commit on behalf of the user unless asked.**
5. **Don't add iterations beyond what's listed unless asked.**

## How this playbook is different from Steps 1–9

The 9-step playbook (file `06`) was a **build sequence** — each step depended on the last. This one is a **menu**. Iterations have soft dependencies but no hard ones. You can ship Iteration 1 then jump to Iteration 5 if that's where the pain is.

Three rules for the follow-up phase:

1. **Each iteration has a "Why ship this now?" answer.** If you can't answer it in one sentence, pick a different one.
2. **Each iteration has an "I'll know I'm done when a real user does X" answer.** If it doesn't change user-visible behavior, ask whether it's load-bearing or architectural tidying.
3. **Resist the "clean slate" temptation.** Refactor only when a feature requires it.

## Iteration map (12 candidates, ordered by recommendation)

| # | Iteration | Effort | Load-bearing for | When to ship | References |
|---|-----------|--------|------------------|--------------|------------|
| **1** | Session Durable Objects (client-only) | Large | The whole architecture | First | `docs/references/01`, `05` |
| **1.5** | Data plane integration (separate playbook 8) | XL | Real agent work | After Iter 1 | `docs/references/02`, `03`, `04`, `05` |
| **2** | Real email provider | Small | Invitations becoming useful | Before inviting real users | — |
| **3** | GitHub OAuth | Medium | Identity attribution | Before git work | — |
| **4** | Per-tenant secrets table | Medium | Real agent work | Before agents call external APIs | `docs/references/02-data-plane-spawn.md` (env injection) |
| **5** | Active session persistence | Small | Smooth UX | After invitations used twice | — |
| **6** | Audit log | Medium | Trust + debuggability | Before first real customer | — |
| **7** | Roles & permissions | Medium | Team workflows | When teams >2 members | — |
| **8** | Per-key API permissions | Small | Reducing blast radius | When sharing keys externally | — |
| **9** | 2FA | Medium | B2B sales | When asked | — |
| **10** | Admin plugin | Small | Support workflows | When customers ask for help | — |
| **11** | Observability | Small | Debugging in production | When something breaks | — |
| **12** | SCIM/SAML | Large | Enterprise sales | When a deal needs it | — |

The first six are detailed below. The rest are sketched at the end.

## Iteration 1 — Session Durable Objects (the load-bearing one)

> **Why ship this now?** Sessions are the thing your product *is*. Until they're DO-backed, "agent-coordinator" is just a Better Auth tutorial with extra tables. The DO is the moment the architecture becomes real.

> **Done when a real user can:** Send a message, see it persist across reconnects, and another tab streams the same response in real time.

> **Reference reading:** Read `docs/references/01-session-durable-object.md` and `docs/references/05-prompt-event-flow.md` before starting (focus on "Core lifecycle," "alarm()," and the end-to-end sequence). The playbook below is a summary; those reference files are authoritative for the DO design.

### Pre-flight check

```bash
# 1. All auth tests pass
npm test
# Expected: 38 passing

# 2. The session_index table exists and has organization_id column
wrangler d1 execute DB --local --command "PRAGMA table_info(session_index)"
# Expected: includes 'organization_id' column

# 3. The resolver works
curl -b cookies.txt http://localhost:8787/api/me
# Expected: {"userId":"...","organizationId":"..."} (NOTE: `resolve-context.ts` does NOT return a `source` field — don't expect it)

# 4. Verify auth.ts config (apiKey NOT expected — will be added if needed)
grep -n "plugins:" src/lib/auth.ts
# Expected: only `organization({...})` — no apiKey

# 5. Worker is ready to deploy (but NOT yet live)
npx wrangler deploy --dry-run
# Expected: "Uploaded agent-coordinator (N KiB)"
```

### Test Strategy for Iteration 1

Existing tests use Vitest. DO integration tests require different infrastructure. Plan for these test types:

| Layer | Location | Count | Infrastructure | What it tests |
|-------|----------|-------|----------------|---------------|
| DO unit | `test/session-do.test.ts` | 4-5 | `wrangler dev --experimental-local` (Miniflare 3) | DO creation, message store/retrieve, hibernation tags |
| Routing | `test/routes-do.test.ts` (or extend `test/route.test.ts`) | 3-4 | Vitest + stub DO namespace | WS upgrade path resolves context, auth check fires, cross-org denial |
| Integration | `test/session-do-integration.test.ts` | 2-3 | `wrangler dev` | Full flow: create session → WS connect → send → disconnect → reconnect → verify persistence |
| **Total new tests** | | **8-10 minimum** | | |

**Hibernation caveat:** DO hibernation (storage → evict → restore) does NOT reliably fire in `wrangler dev`. If hibernation tests fail locally, confirm they pass after `npx wrangler deploy` and don't block Iteration 1 on them. Document as "requires deployment verification."

**Existing tests must still pass.** Run `npm test` after every sub-step.

### The shape

- One DO instance per session
- Each DO owns a per-DO SQLite (separate from D1)
- Each DO holds N client WS connections + 1 sandbox WS connection (sandbox WS comes in playbook 8)
- DO routing key is `${organizationId}:${sessionId}`
- Iteration 1 ships **clients only** — no Modal sandbox spawning

### Sub-steps

1. **1.1** — Add DO binding to `wrangler.jsonc` (`SESSION_DO`, class `SessionDO`, migration `v1` with `new_sqlite_classes`)
2. **1.2a** — Implement DO skeleton with fetch handler + storage (`src/do/session-do.ts`): DO class shell, `fetch()` routing for WebSocket upgrade vs HTTP requests, internal SQLite schema for messages table, basic CRUD on messages via HTTP fetch.
3. **1.2b** — Add WebSocket lifecycle: `webSocketMessage` handler (parse incoming, persist to storage, broadcast to connected clients), `webSocketClose` handler (cleanup disconnected clients, release slot, mark in-flight messages), connection tracking with tag-based routing for targeted broadcasts.
4. **1.2c** — Hibernation integration: `ctx.setWebSocketAutoResponse` for keepalive heartbeat, storage limits per DO instance, `alarm()` for idle timeout/cleanup. Test that messages survive storage eviction → restore cycle after hibernation.
5. **1.3** — Wire routing layer: `GET /api/sessions/:id/ws` resolves context, routes to DO via `${organizationId}:${sessionId}`. Handle the auth middleware conflict (see Watch-outs).
6. **1.4** — Document DO routing key in `session-repo.ts` (no schema change)
7. **1.5** — Test persistence across reconnects (hibernation test — note caveat: hibernation does not reliably fire in `wrangler dev`; may require deployment to verify)

### Watch-outs

- DO IDs are forever — can't change `${organizationId}:${sessionId}` format later
- DO SQLite is NOT D1 — different API, separate schema
- Hibernation tags must be reversible
- The DO is not for cross-session queries (use D1/session_index for that)
- **Auth middleware conflict:** `requireAuth` reads `c.res.body` to extract auth context, but a WebSocket upgrade returns `101 Switching Protocols` — NOT JSON. The route `GET /api/sessions/:id/ws` needs either: (a) a separate auth path that reads `req.raw` before middleware, or (b) inline auth logic that doesn't go through `requireAuth`. Plan for this — don't assume existing middleware works transparently for WS upgrades.
- **Transport abstraction:** The DO currently assumes WebSocket. If playbook 8 needs a different transport (HTTP streaming, SSE), these handlers must be redesigned. Use `postMessage(channel, data)` internally instead of `webSocketMessage` so transport is swappable without rewriting DO logic.

### Constraints on playbook 8 (forward reference)

⚠️ **Playbook 8 does not exist yet.** Iteration 1's DO design constrains the future data plane. Document these assumptions so playbook 8 can respect (or renegotiate) them.

1. **Transport is swappable:** Use `postMessage(channel, data)` internally (not `webSocketMessage`) so transport (WebSocket ↔ SSE ↔ HTTP streaming ↔ WebRTC) can change without rewriting DO core logic. The transport adapter is a thin layer.
2. **One sandbox WS slot reserved:** The DO reserves exactly 1 connection slot for a Modal sandbox (playbook 8). This limits client connections to N-1 total. If playbook 8 uses HTTP polling instead of WS, this constraint disappears — design N to be configurable.
3. **DO routing key is stable:** `${organizationId}:${sessionId}` is permanent. Playbook 8's sandbox lookup must use this same key format for DO stub resolution.
4. **No cross-DO messaging:** Iteration 1 does not design DO-to-DO communication. If playbook 8 needs this (e.g., sandbox in DO A fetches session data from DO B), it must add a dedicated orchestrator DO or broker pattern.
5. **Alarm-based cleanup is per-DO, not cross-DO:** If playbook 8 needs org-level cleanup (cascade-delete all sessions for an org), it needs a separate orchestrator DO or a cron trigger. `alarm()` per session DO won't coordinate this.

### Completion checklist

- [ ] `wrangler types` shows `env.SESSION_DO`
- [ ] `src/do/session-do.ts` exists, exports `SessionDO`
- [ ] DO migration `v1` in `wrangler.jsonc`
- [ ] `GET /api/sessions/:id/ws` route with auth and cross-org protection
- [ ] Auth middleware conflict resolved for WS upgrade path (see Watch-outs)
- [ ] Routing key = `${organizationId}:${sessionId}`
- [ ] Cross-org routing test passes
- [ ] Hibernation test passes (reconnect, messages persist) — note: may need deployment for reliable verification
- [ ] 8-10 new DO tests added across `test/session-do.test.ts`, `test/routes-do.test.ts`, and `test/session-do-integration.test.ts`
- [ ] No regressions (all 38 existing tests still pass)
- [ ] `npx tsc --noEmit` clean

## Iteration 2 — Real email provider

> **Why ship this now?** Invitations log to console. Real email unblocks team workflows.

> **Done when:** Receive an invitation email, click link, accept, end up in the right org.

**⚠️ Reality correction:** The Auditor Reality Check shows `sendInvitationEmail` callback is NOT configured in `auth.ts` at all — there's no `console.log` to replace. This iteration involves writing the callback from scratch, not modifying an existing one.

- Provider: Resend (recommended)
- **Sub-step 2.1** — Add `sendInvitationEmail` as a top-level option of the existing `organization()` plugin call in `src/lib/auth.ts`. NOT a separate plugin. NOT inside an `invitation` sub-config. The data object signature is `{ id, role, email, organization, inviter, invitation }`. Reference: https://better-auth.com/docs/plugins/organization
- **Sub-step 2.2** — Implement the callback body with a Resend API call. About 5 lines of code.
- **Sub-step 2.3** — Build `/accept-invitation/:id` route (Hono HTML page) that handles: valid invitation → org membership creation → redirect to correct org. Must handle expired invitations, already-accepted status, invalid tokens gracefully with appropriate error pages.
- **Migration note:** If `accept-invitation` route needs schema changes (e.g., invitation status tracking), run `npx drizzle-kit generate` after making the schema changes. The migration baseline is clean (see Known Gaps #6) — just generate, don't fix anything preemptively.
- Completion checklist: RESEND_API_KEY set, email delivery works, expired/already-accepted invitations handled, acceptance flow e2e, no regressions

## Iteration 3 — GitHub OAuth

> **Why ship this now?** GitHub identity needed for commit attribution in playbook 8. Also: 80% of users prefer "Sign in with GitHub."

> **Done when:** Click "Sign in with GitHub," land back, GitHub identity attached.

- Create GitHub OAuth app (separate for dev/prod)
- Add `socialProviders.github` to `auth.ts`
- Surface linked accounts on `/api/me` (NEVER expose tokens)
- Watch-outs: account linking, scope selection (`repo` needed for playbook 8)

## Iteration 4 — Per-tenant secrets table

> **Why ship this now?** Real agents need external API keys. Nowhere to put them currently.

> **Done when:** Save API key in org settings, agent uses it, plaintext never exposed.

- Schema: `tenant_secret` (id, organization_id, key, encrypted_value, created_by_user_id, created_at)
- Encryption: Web Crypto API, AES-GCM, separate `ENCRYPTION_KEY`
- **Key rotation (critical):** If `ENCRYPTION_KEY` ever changes (compromise, rotation policy, env migration), every encrypted value becomes unreadable. Use `HKDF(ENCRYPTION_KEY + organization_id)` for per-tenant key derivation so a single org is affected per rotation. Store `key_version` and `key_id` alongside ciphertext. Implement a re-encryption data migration (`PATCH /api/secrets/re-encrypt`) that re-wraps all values with the new key.
- `src/lib/crypto.ts` with encrypt/decrypt helpers
- `src/lib/secret-repo.ts` with org-scoped `set`/`get`/`list`/`delete`
- Routes: `GET /api/secrets`, `PUT /api/secrets/:key`, `DELETE /api/secrets/:key`
- Never return plaintext via API

## Iteration 5 — Active session persistence

> **Why ship this now?** After invitation accept, user should land in the just-joined org, not their personal org.

> **Done when:** Accept invitation → next API call shows team org as active.

The fix is NOT a 5-line hook on a non-existent `afterAccept` event. Better Auth's organization plugin uses `organizationHooks` (not `hooks`), and there is no documented `afterAccept` invitation hook in the current API surface.

The actual implementation is a wrapper around `auth.api.acceptInvitation`:

```ts
// In the /accept-invitation/:id route handler (built in Iteration 2):
const result = await auth.api.acceptInvitation({
  body: { invitationId },
  headers: c.req.raw.headers,
});

if (result?.invitation) {
  // After acceptance, force-set the just-joined org as active
  await auth.api.setActiveOrganization({
    body: { organizationId: result.invitation.organizationId },
    headers: c.req.raw.headers,
  });
}
```

This is closer to 15-20 lines including error handling, not 5. The work happens in the route handler from Iteration 2, not in a Better Auth hook.

> **Verify before implementing:** Read Better Auth's `organizationHooks` docs at https://better-auth.com/docs/plugins/organization for the actual hook surface available. There may be a more elegant path (e.g., `afterAcceptInvitation` in `organizationHooks`) by the time you read this — Better Auth's API evolves.

## Iteration 6 — Audit log

> **Why ship this now?** Answer "who did what when" — trust + debugging.

> **Done when:** Org owner views log of all sensitive actions in their org.

- Schema: `audit_log` (id, organization_id, user_id, action, target_type, target_id, metadata, created_at)
- Index on `(organization_id, created_at DESC)`
- `src/lib/audit.ts` helper
- Wire into repos (not routes)
- `GET /api/audit` with owner-only check

## Iterations 7–12: sketches

- **7** — Roles & permissions (Better Auth's `hasPermission`)
- **8** — Per-key API permissions (scope individual keys)
- **9** — 2FA (TOTP + recovery codes)
- **10** — Admin plugin (ban/impersonate/support)
- **11** — Observability (structured logging, Sentry/Axiom)
- **12** — SCIM/SAML (enterprise SSO)

## Recommended sequencing

The auth foundation (Steps 1-5 of playbook 06) is complete. Steps 6-9 of the original playbook were aspirational — they are now tracked as iterations in this playbook or as prerequisites below.

```
playbook 06 Steps 1-5 ✅ (auth foundation — done)
   ↓
playbook 06 Step 9 — deploy to Cloudflare (dry-run verified, needs `npx wrangler deploy`)
   ↓
playbook 07 Iteration 1 (DOs, client WS only)
   ↓
playbook 8 (full data plane port) — 2-3 weeks
   ↓
back to playbook 07 for Iterations 2-6 that still matter
   ↓
playbook 9 (vertical-specific architecture)
```

**Before Iteration 1, consider these path-dependent decisions:**
- **API keys (formerly Step 6):** If agents will authenticate via API keys (not just Bearer tokens), implement the apiKey plugin and apikey table BEFORE or alongside Iteration 1. Without API keys, only cookie/Bearer auth is available for the WebSocket upgrade.
- **Invitations (formerly Step 7):** The invitation table and member table exist, but the email flow doesn't. If you need team invitations before starting the DO work, do Iteration 2 first.
- **WebSocket auth (formerly Step 8):** The WebSocket route in Iteration 1 handles auth inline. The original playbook's Step 8 "foundation" was aspirational — Iteration 1 now builds it from scratch.
- **Live deployment (formerly Step 9):** Run `npx wrangler deploy` before Iteration 1 if you need a live endpoint. Local development with `npx wrangler dev` works for the DO work.

**Exception:** Iteration 2 (real email) can ship in parallel with Iteration 1 if onboarding is urgent.

---

## Change Summary (v2 → v3)

### Fix 1 — Reference file paths (HIGHEST PRIORITY) — 5 locations updated
Replaced all conditional framing ("if present in the project root", "self-contained", "if they don't exist") with authoritative references to `docs/references/01-05.md`. Updated:
- "Where to look" item #5 — now states exact paths and that files are canonical
- "Decisions NOT up for debate" item #8 — same treatment
- Iteration 1 "Reference reading" — now `Read docs/references/01-session-durable-object.md...`
- Verification step #5 — now checks `drizzle/` with correct path
- Iteration map "References" column — now `docs/references/01`, `05` etc.
- Iteration 4 ref — now `docs/references/02-data-plane-spawn.md` (was `File 02`)

### Fix 2 — Migration baseline claim (Known Gaps #6)
Replaced "migrations empty, drift problem" framing with correct statement: migration files exist in `drizzle/`, aligned with 2 applied D1 migrations. Clean baseline. Do NOT run `drizzle-kit generate` preemptively. Also updated Iteration 2's migration warning to reference known-clean baseline, not a drift fix.

### Fix 3 — Test directory mismatch (Test Strategy table + checklist)
Updated Test Strategy table: `src/__tests__/session-do.test.ts` → `test/session-do.test.ts`, `src/__tests__/routes.test.ts` → `test/routes-do.test.ts`, `src/__tests__/session-do.integration.test.ts` → `test/session-do-integration.test.ts`. Updated completion checklist from `test/do.test.ts` (singular) to explicit `test/session-do.test.ts`, `test/routes-do.test.ts`, `test/session-do-integration.test.ts`.

### Fix 4 — `sendInvitationEmail` plugin shape (Iteration 2)
Replaced "Write callback" + "Wire invitation plugin" framing with precise: `sendInvitationEmail` is a top-level option of the existing `organization()` plugin call, NOT a separate plugin. Added data object signature `{ id, role, email, organization, inviter, invitation }` and official docs URL. Sub-steps now: 2.1 add as top-level option, 2.2 Resend body (~5 LOC), 2.3 accept route.

### Fix 5 — Iteration 5 hook API
Replaced the non-existent `organization.hooks.invitation.afterAccept` hook with actual implementation: wrapper around `auth.api.acceptInvitation` + `auth.api.setActiveOrganization` in the Iteration 2 route handler. ~15-20 lines with error handling. Added "Verify before implementing" note pointing to Better Auth docs for possible updated API surface.

### Additional fixes
- Fix 1 also caught the "Constraints on playbook 8" section — no changes needed (it uses descriptive prose, not stale paths)
- Auditor Reality Check had no stale architecture-file references to fix (it correctly tracks Step 1-9 status)

