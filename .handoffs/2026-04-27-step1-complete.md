HANDOFF CONTEXT
===============

USER REQUESTS (AS-IS)
---------------------
- Full 9-step playbook for building agent-coordinator (Better Auth multi-tenant on Cloudflare Workers + Hono + D1). Steps: 1) bare bones, 1.5) Vitest, 2) Drizzle app tables, 3) org plugin + personal-org pattern, 4) auth resolver with lazy fallback, 5) tenant-scoped repos, 6) API key plugin, 7) invitations, 8) WebSocket auth, 9) deploy.
- "Stop at every 'Done when' gate. Report status. Wait for confirmation before proceeding to the next step."
- "Don't bundle steps. One step per commit, one step per status report."
- Session ownership policy (decided, not up for debate): Sessions belong to whichever organization is active at creation time. DO ID format is ${organizationId}:${sessionId}. UserId is attribution only, not routing.

GOAL
----
Complete Step 1.5 (Vitest framework setup) next, then continue through the 9-step playbook.

WORK COMPLETED
--------------
- Deleted old bg-agent-os project directory entirely
- Created new agent-coordinator project at /Users/kevinhill/Coding/Projects/agent-coordinator/
- Manually scaffolded all files (npm create hono failed on interactive prompts)
- Installed deps: better-auth@1.6.9, drizzle-orm@0.45.2, drizzle-kit@0.31.10, hono, zod, @hono/zod-validator, wrangler@4.85, typescript@5.8
- Created D1 database 'agent-coordinator-db' (ID: a0d8422f-79b7-4f3b-aa35-01091afafb93) via 'wrangler d1 create'
- Wired D1 binding as 'DB' in wrangler.jsonc with migrations_dir: "./drizzle"
- Created src/lib/auth.ts with createAuth(env) factory (per-request pattern, NOT module-scope singleton) and default CLI export for schema generation
- Auth config: drizzleAdapter (sqlite), emailAndPassword enabled, requireEmailVerification: false, cookieCache: { enabled: false } (bug #4203 workaround)
- Generated auth schema via @better-auth/cli, saved to src/db/auth-schema.ts (4 tables: user, session, account, verification)
- Created src/db/schema.ts re-exporting from auth-schema (for drizzle-kit) and exporting authSchema namespace (for Better Auth)
- Created drizzle.config.ts with sqlite dialect and d1-http driver
- Generated migration 0000_fair_donald_blake.sql, applied locally (10 commands, all 4 tables verified)
- Created src/index.ts with Hono app, /api/auth/* handler via toNodeHandler(auth), / health endpoint
- Tested signup: curl POST /api/auth/sign-up/email returns HTTP 200 + Set-Cookie with better-auth.session_token
- Ran 'wrangler types' to generate worker-configuration.d.ts with runtime types (no @cloudflare/workers-types needed)
- tsconfig.json: ES2022 target, bundler module resolution, strict mode

CURRENT STATE
-------------
- Step 1 is COMPLETE -- signup returns session cookie, D1 has all 4 tables
- Step 1 gate reached -- reported status, awaiting user confirmation to proceed
- No git repo initialized yet (project is fresh, not committed)
- Wrangler dev server was started via tmux session (agent-coordinator), shutdown state unknown
- Persistent bash shell session has broken CWD (old bg-agent-os deleted). Workaround: use tmux sessions or set workdir in bash tool

PENDING TASKS
-------------
P0 - Step 1.5: Install vitest + @cloudflare/vitest-pool-workers, configure vitest.config.ts with workers pool, write one trivial test
P0 - Step 2: Move Better Auth generated schema to auth-schema.ts, create app-schema.ts with sessionIndex table, run migration
P0 - Step 3: Add organization plugin with databaseHooks.user.create.after for personal org creation, cookieCache: { enabled: false }
P0 - Step 4: Create src/lib/resolve-context.ts with Bearer + cookie auth resolution and lazy personal org fallback
P0 - Step 5: Create SessionRepo with organizationId-scoped queries, wire POST/GET /api/sessions, write cross-tenant isolation test
P0 - Step 6: Add apiKey plugin with org references, 60s KV rate limit window
P0 - Step 7: Add invitations with console.log email callback
P0 - Step 8: WebSocket auth via ?token= query param
P0 - Step 9: Deploy to Cloudflare, set secrets, run remote migration

KEY FILES
---------
- src/lib/auth.ts - createAuth(env) factory + default CLI export. cookieCache disabled. emailAndPassword provider.
- src/db/auth-schema.ts - Generated Better Auth schema (4 tables with timestamps)
- src/db/schema.ts - Re-exports both authSchema namespace and raw tables for drizzle-kit
- src/index.ts - Hono app entry point. Binds /api/auth/* to auth.handler(). Exports fetch, default for Wrangler.
- drizzle.config.ts - sqlite dialect, d1-http driver pointing to account c73ac474674dbae4fea4f1d2e89b92d8
- wrangler.jsonc - D1 binding 'DB', nodejs_compat, migrations_dir: "./drizzle"
- drizzle/0000_fair_donald_blake.sql - Applied migration with 4 tables + indexes
- .dev.vars - BETTER_AUTH_SECRET and BETTER_AUTH_URL for local dev

IMPORTANT DECISIONS
-------------------
- Using wrangler v4 generated runtime types (worker-configuration.d.ts) instead of @cloudflare/workers-types -- provides global Env, D1Database, KVNamespace types
- D1 binding named 'DB' (not 'bg_agent_db' like previous project) to match Drizzle's expected binding name
- Better Auth factory pattern: createAuth(env) called per-request, never a top-level singleton (Workers module-scope init trap)
- cookieCache explicitly disabled due to known Better Auth bug #4203 on Workers
- auth-schema.ts and app-schema.ts kept separate; schema.ts re-exports both. This prevents Better Auth CLI from overwriting app tables
- Timestamps use unixepoch('subsecond') for D1 compatibility
- No ORM abstraction -- raw Drizzle queries (no Prisma, no Kysely)

EXPLICIT CONSTRAINTS
--------------------
- "The org is the tenant. Don't create a parallel Tenant or Workspace table."
- "Every query is scoped through the resolver. Routes call resolveContext. Repos take AppContext. Queries WHERE on organizationId."
- "The DO ID is the enforcement point. Format: ${organizationId}:${sessionId}. Org A literally cannot route to Org B's DO."
- "Sessions belong to whichever organization is active at the moment of creation. Personal org -> personal session. Team org -> team session."
- "Stop at every 'Done when' gate. Report status. Wait for confirmation."
- "Don't bundle steps. One step per commit, one step per status report."

CONTEXT FOR CONTINUATION
------------------------
- Resuming agent should start at Step 1.5: install vitest + @cloudflare/vitest-pool-workers
- The full 9-step playbook with detailed "Done when" criteria is in the user's original prompt (message m0052)
- Risk findings to carry forward: cookieCache bug, autoCreateOrganizationOnSignUp doesn't exist, module-scope init trap, KV TTL floor, D1 no interactive transactions, CLI overwrites schema file
- better-auth@1.6.9 requires drizzle-orm >= 0.45.2 -- already satisfied
- The persistent bash shell in this session has a broken CWD. Start fresh with 'cd /Users/kevinhill/Coding/Projects/agent-coordinator' or use workdir param
- TMUX workaround for wrangler dev: start a new tmux session, run npx wrangler dev, test with curl from separate pane
