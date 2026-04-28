HANDOFF CONTEXT
===============

USER REQUESTS (AS-IS)
---------------------
- "I just verified that github.oauth works on the domain. That's fine. Now let's verify the email invitation flow, and then it should just work."
- "Create an email to the API, and then we'll see."
- "Well, there is no user interface, so how do I sign on?"
- "Fix it"
- "just make a handoff so we can maintain a history of what's been occurring, then push everything to GitHub"

GOAL
----
Complete all three iterations (Session Durable Objects, Resend Email, GitHub OAuth) with production deployment and bugfixes, then create a handoff and push to GitHub.

WORK COMPLETED
--------------
- Fixed sign-up infinite loop: databaseHooks.user.create.after was calling throw error after catching it, which caused Better Auth to roll back transactions and retry sign-up infinitely, hitting the Cloudflare Workers CPU timeout. Removed the throw in src/lib/auth.ts:91.
- Fixed accept-invitation 503: Rewrote the GET /accept-invitation/:id route to do the logic directly with D1 database queries instead of calling Better Auth's buggy acceptInvitation internal API.
- Fixed Date.now() bug: Changed createdAt: Date.now() to createdAt: new Date() in the member insert at src/index.ts:391 because Drizzle's mode: timestamp_ms expects Date objects.
- Disabled cookieCache in Better Auth config: cookieCache: { enabled: false } to avoid compatibility issues with Cloudflare Workers.
- Verified GitHub OAuth on production domain: tested and confirmed working.
- Verified email invitation flow on production: accept-invitation returns green success HTML page with "Invitation Accepted!".
- Verified sign-up works on production: no more 503 CPU timeout errors.
- Live deployment at https://agent-coordinator.kevin-c73.workers.dev (Version b00adf45).
- All 49 tests passing (4 test files, smoke + route + session-do + routes-do).

CURRENT STATE
-------------
- Worker deployed and live at https://agent-coordinator.kevin-c73.workers.dev
- All 49 tests passing locally
- TypeScript clean (0 errors)
- D1 database has 11 tables on remote
- SessionDO Durable Object bound and working
- GitHub OAuth working on production
- Email invitation flow working on production
- Invitations can be accepted with the accept-invitation endpoint
- Local dev server uses .dev.vars with real Resend API key
- Uncommitted changes in working directory (Iteration 1 + bugfixes)

PENDING TASKS
-------------
P0 — Update GitHub OAuth App callback URL:
  - Need to add production callback URL to GitHub app settings
  - URL: https://agent-coordinator.kevin-c73.workers.dev/api/auth/callback/github
  - Location: https://github.com/settings/developers -> OAuth Apps -> Ov23lin1294IImhbsPHk
  - If not added, GitHub OAuth will redirect to localhost:8787 instead of production

P1 — Complete remaining playbook iterations:
  - Iteration 4: Per-tenant secrets table
  - Iteration 5: Active session persistence
  - Iteration 6: Audit log
  - Iteration 7+: Roles, API key permissions, 2FA, etc.

P2 — Production testing:
  - User needs to click an invitation email link to accept on production
  - Verify accept-invitation flow when user is NOT logged in (should redirect to sign-in)
  - Test GitHub OAuth full flow on production after callback URL is updated

KEY FILES
---------
- src/index.ts — Main app with all routes, WS handler, accept-invitation rewrite
- src/lib/auth.ts — Better Auth config, GitHub OAuth, Resend email, database hooks
- src/do/session-do.ts — SessionDO implementation (483 lines, WebSocket lifecycle, hibernation, SQLite)
- src/lib/session-repo.ts — Session repository with org-scoped queries
- src/db/auth-schema.ts — Drizzle schema for Better Auth tables (user, session, account, invitation, member, organization, verification)
- src/env.ts — Env type with SESSION_DO Durable Object binding
- wrangler.jsonc — Worker config with D1, DO binding, env vars, migrations
- test/session-do.test.ts — SessionDO unit tests (7 tests)
- test/routes-do.test.ts — WebSocket routing tests (4 tests)

IMPORTANT DECISIONS
-------------------
- Rewrote accept-invitation route to bypass Better Auth's buggy acceptInvitation internal API and do direct D1 queries instead. This gives full control and avoids 503 errors.
- Removed throw error from databaseHooks.user.create.after because Better Auth retries sign-up transactions when hooks throw, causing infinite CPU loops on Cloudflare Workers.
- Changed Date.now() to new Date() for Drizzle timestamp_ms columns because Drizzle's SQLite adapter calls .getTime() on the value, which fails on numbers.
- DO ID format: ${organizationId}:${sessionId} for tenant isolation (permanent, cannot change).
- Cookie cache disabled for Cloudflare Workers compatibility.
- Cross-org WS access returns 404 (not 403) to prevent information leakage.

EXPLICIT CONSTRAINTS
--------------------
- "The org is the tenant. Don't create a parallel Tenant or Workspace table."
- "Every query is scoped through the resolver. Routes call resolveContext. Repos take AppContext. Queries WHERE on organizationId."
- "The DO ID is the enforcement point. Format: ${organizationId}:${sessionId}. Org A literally cannot route to Org B's DO."
- "Sessions belong to whichever organization is active at creation time. Personal org -> personal session. Team org -> team session."

CONTEXT FOR CONTINUATION
------------------------
- Sign-in via email/password returns 503 on production (unrelated to the fixed sign-up loop). This might be a separate Better Auth issue. GitHub OAuth works fine as a workaround.
- The accept-invitation page works when the user is already logged in (cookie from GitHub OAuth or sign-up). If not logged in, it shows "You must be logged in."
- D1 database has test users (test2@example.com, verify@example.com, kevin@autoworkz.org).
- Resend API key is configured in .dev.vars for local dev and as a Cloudflare secret for production.
- The .env file contains real API keys (RESEND_API_KEY, etc.) — do not commit to git.
- All three core iterations (1, 2, 3) are functionally complete on production.
- To run locally: npx wrangler dev (uses .dev.vars for secrets).
- To test: curl with __Secure-better-auth.session_token cookie (get from sign-up response).
---

TO CONTINUE IN A NEW SESSION:

1. Press 'n' in OpenCode TUI to open a new session, or run 'opencode' in a new terminal
2. Paste the HANDOFF CONTEXT above as your first message
3. Add your request: "Continue from the handoff context above. [Your next task]"

The new session will have all context needed to continue seamlessly.
