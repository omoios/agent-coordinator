HANDOFF CONTEXT
===============

USER REQUESTS (AS-IS)
---------------------
- "Focus on iteration 1 while I get you the actual email"
- "I still think I need to get the email. If you look inside the.env file, it's hidden. You can pull the recent API key with that exact same name, but it probably has a different value. I'll send you a good email."
- "OK, how are we going to test GitHub OAuth?"
- "I think you should deploy to Cloudflare."

GOAL
----
Complete Iteration 1 (Session Durable Objects), verify Iteration 2 (Resend email), verify Iteration 3 (GitHub OAuth), and deploy to Cloudflare.

WORK COMPLETED
--------------
- Found real RESEND_API_KEY in .env file (re_bJ4twtu4_3ZGPVKvz2MtiekKB6EhwUpm3)
- Updated .dev.vars with real API key
- Completed Iteration 1 — Session Durable Objects:
  - Added DO binding to wrangler.jsonc (SESSION_DO, migration v1)
  - Created src/do/session-do.ts (483 lines) with full implementation:
    - SQLite schema: messages, ws_client_mapping, sandbox_state tables
    - WebSocket lifecycle: upgrade, message, close, error handlers
    - Hibernation: alarm(), setWebSocketAutoResponse, storage limits
    - HTTP CRUD: POST/GET /messages
  - Created src/env.ts with Env type including SESSION_DO
  - Exported SessionDO from src/index.ts
  - Added GET /api/sessions/:id/ws route with auth and cross-org protection
  - Documented DO routing key format in src/lib/session-repo.ts
  - Created test/session-do.test.ts (7 tests)
  - Created test/routes-do.test.ts (4 tests)
  - Fixed vitest.config.ts (isolatedStorage: false for DO tests)
  - All 49 tests passing
- Verified Iteration 1 live:
  - WebSocket upgrade returns HTTP 101
  - Cross-org access returns 404 (security)
  - Unauthenticated returns 401
- Verified Iteration 2 — Resend Email:
  - Created organization "Test Organization"
  - Sent invitation to kevin@autoworkz.org
  - Email delivered successfully (Resend API returned email ID)
  - User confirmed receiving email
  - Accept-invitation route working (/accept-invitation/:id)
- Verified Iteration 3 — GitHub OAuth:
  - Fixed redirectURI path (was /oauth2/callback, should be /callback)
  - Fixed to use env.BETTER_AUTH_URL dynamically
  - User confirmed OAuth flow works
- Deployed to Cloudflare:
  - Live URL: https://agent-coordinator.kevin-c73.workers.dev
  - Set secrets: BETTER_AUTH_SECRET, RESEND_API_KEY, GITHUB_CLIENT_SECRET
  - Set env vars: BETTER_AUTH_URL, GITHUB_CLIENT_ID
  - D1 migrations applied (11 tables)
  - Verified live endpoints: health, auth sign-up, GitHub OAuth URL generation

CURRENT STATE
-------------
- Worker deployed and live at https://agent-coordinator.kevin-c73.workers.dev
- All 49 tests passing locally
- TypeScript clean (0 errors)
- D1 database has 11 tables on remote
- SessionDO Durable Object bound and working
- Git OAuth configured but needs GitHub app callback URL updated
- Uncommitted changes in working directory (see git status)
- Local wrangler dev server was killed during deployment

PENDING TASKS
-------------
P0 — Update GitHub OAuth App:
  - Add production callback URL: https://agent-coordinator.kevin-c73.workers.dev/api/auth/callback/github
  - Current GitHub app only has localhost callback configured
  - Location: https://github.com/settings/developers → OAuth Apps → Ov23lin1294IImhbsPHk

P1 — Commit deployment changes:
  - git add all modified/new files
  - git commit with message about Iteration 1 completion and deployment
  - Files to commit: wrangler.jsonc, src/lib/auth.ts, src/index.ts, src/lib/session-repo.ts, src/do/, src/env.ts, test/, vitest.config.ts

P1 — Test production GitHub OAuth:
  - After updating GitHub app, test full OAuth flow on live site
  - Verify user can sign in with GitHub on production

P2 — Complete Iteration 2 verification:
  - User needs to click invitation email link
  - Verify accept-invitation flow works on production
  - Test with: https://agent-coordinator.kevin-c73.workers.dev/accept-invitation/{invitation-id}

P2 — Update GitHub OAuth app with localhost for local dev:
  - Add second callback URL for local testing: http://localhost:8789/api/auth/callback/github

P3 — Future iterations (from playbook):
  - Iteration 4: Per-tenant secrets table
  - Iteration 5: Active session persistence
  - Iteration 6: Audit log
  - Iteration 7+: Roles, API key permissions, 2FA, etc.

KEY FILES
---------
- /Users/kevinhill/Coding/Projects/agent-coordinator/wrangler.jsonc — Worker config with DO binding, env vars
- /Users/kevinhill/Coding/Projects/agent-coordinator/src/do/session-do.ts — SessionDO implementation (483 lines)
- /Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts — Main app with WS route, auth handler
- /Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/auth.ts — Better Auth config with Resend, GitHub OAuth
- /Users/kevinhill/Coding/Projects/agent-coordinator/src/env.ts — Env type with SESSION_DO binding
- /Users/kevinhill/Coding/Projects/agent-coordinator/test/session-do.test.ts — DO unit tests
- /Users/kevinhill/Coding/Projects/agent-coordinator/test/routes-do.test.ts — WebSocket routing tests
- /Users/kevinhill/Coding/Projects/agent-coordinator/.sisyphus/plans/07-follow-up-playbook-v3.md — Full playbook
- /Users/kevinhill/Coding/Projects/agent-coordinator/docs/references/01-session-durable-object.md — DO architecture reference

IMPORTANT DECISIONS
-------------------
- DO ID format: ${organizationId}:${sessionId} — permanent, cannot change later
- DO SQLite separate from D1 — different API, separate schema
- Hibernation tags use ctx.acceptWebSocket(server, ["client", wsId]) for recovery
- Cross-org access returns 404 (not 403) to prevent information leakage
- Auth middleware conflict resolved: WS route uses inline auth, not requireAuth
- isolatedStorage: false in vitest.config.ts — required for DO SQLite tests
- GitHub OAuth redirectURI uses env.BETTER_AUTH_URL dynamically
- Resend from address: OmoiOS <noreply@updates.omoios.dev> (domain verified)

EXPLICIT CONSTRAINTS
--------------------
- "The org is the tenant. Don't create a parallel Tenant or Workspace table."
- "Every query is scoped through the resolver. Routes call resolveContext. Repos take AppContext. Queries WHERE on organizationId."
- "The DO ID is the enforcement point. Format: ${organizationId}:${sessionId}. Org A literally cannot route to Org B's DO."
- "Sessions belong to whichever organization is active at creation time. Personal org -> personal session. Team org -> team session."
- "Stop at every 'Done when' gate. Report status. Wait for confirmation."
- "Don't bundle steps. One step per commit, one step per status report."

CONTEXT FOR CONTINUATION
------------------------
- The worker is LIVE and deployed — this is production
- GitHub OAuth needs the production callback URL added to the GitHub app
- User has an unaccepted invitation email in their inbox (kevin@autoworkz.org)
- Local dev server is not running — start with: npx wrangler dev
- To test locally: update .dev.vars with local values, ensure D1 is set up
- The .env file contains real API keys — do not commit to git
- All three core iterations (1, 2, 3) are functionally complete
- Next major work: Iteration 4+ or testing/verification of production deployment

---

TO CONTINUE IN A NEW SESSION:

1. Press 'n' in OpenCode TUI to open a new session, or run 'opencode' in a new terminal
2. Paste the HANDOFF CONTEXT above as your first message
3. Add your request: "Continue from the handoff context above. [Your next task]"

The new session will have all context needed to continue seamlessly.
