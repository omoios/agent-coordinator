HANDOFF CONTEXT
===============

USER REQUESTS (AS-IS)
---------------------
- "I want you to go all the way to 3, and I'm going to give you a resend API key, and GITHUB Credentials by the time you're done. Just keep going at it. Make sure to double down on confirmation. At the end of each iteration"
- "the very liberal about delegating work explorers, as well as librarians, as well as some Sisyphus Juniors, are your best friend. They will take out a lot of the work that you're probably required to do in parallel"
- "You just need to make sure to verify whatever they do, and also, if they make any errors, fix it"

GOAL
----
Complete Iterations 2 and 3 from the follow-up playbook (07-follow-up-playbook-v3.md). Iteration 2 = real email provider via Resend + invitation acceptance flow. Iteration 3 = GitHub OAuth social login. The code changes are implemented and building (tsc clean), but the user needs to provide actual credentials (RESEND_API_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET) to verify end-to-end functionality.

WORK COMPLETED
--------------
- Installed resend npm package (resend@^6.12.2)
- Added sendInvitationEmail callback as a top-level option of the existing organization() plugin in src/lib/auth.ts — uses Resend SDK to send invitation emails with organization name, inviter info, invitation link, and expiration date
- Added socialProviders.github config to auth.ts with clientId, clientSecret, redirectURI pointing to localhost
- Added accountLinking with trustedProviders: ["github"] to auto-link GitHub accounts to existing email accounts
- Added RESEND_API_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET to the createAuth env parameter type
- Added GET /accept-invitation/:id route in src/index.ts — renders styled HTML pages for success (invitation accepted), expired, already-accepted, and invalid states
- Updated .dev.vars with placeholder values for all 3 new env vars
- Ran npx tsc --noEmit: 0 errors
- Ran npm test: 38/38 tests passing (2 test files)
- Fixed 2 issues from Sisyphus-Junior background agent output:
  Issue 1: The GitHub import path @better-auth/social-providers/github does not exist in better-auth v1.3.10. Fixed by using inline socialProviders config directly in auth() call instead.
  Issue 2: Resend .dev.vars placeholder was missing. Added RESEND_API_KEY placeholder. Both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET also added as placeholders.

CURRENT STATE
-------------
- All code changes are staged (git add already done) — 5 files modified: src/lib/auth.ts, src/index.ts, package.json, package-lock.json, .sisyphus/drafts/follow-up-playbook-rewrite.md (deleted)
- TypeScript: 0 errors
- Tests: 38/38 passing
- Branch: main
- The 3 new env vars have placeholder values in .dev.vars that need real credentials

PENDING TASKS
-------------
- P0: User needs to provide RESEND_API_KEY — once provided, update .dev.vars and test invitation email flow end-to-end
- P0: User needs to provide GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET — once provided, update .dev.vars and test GitHub OAuth sign-in flow
- P1: Test the GET /accept-invitation/:id route locally with wrangler dev — currently the auth.api.acceptInvitation call uses a typed cast (as unknown as { acceptInvitation: ... }) which may need verification that the Better Auth API actually accepts the Headers object in the way we're passing it
- P1: The resend.from address is currently set to onboarding@resend.dev (the Resend sandbox sender) — this will need to be changed to a verified domain for production use
- P1: Consider adding Iteration 5 (active session persistence) since it depends on the accept-invitation route built in Iteration 2
- P2: GitHub redirectURI is hardcoded to localhost:8787 — will need separate config for production

KEY FILES
---------
- src/lib/auth.ts — Better Auth configuration with sendInvitationEmail callback + GitHub social provider + account linking
- src/index.ts — Main app with GET /accept-invitation/:id route and env pass-through for new vars
- .dev.vars — Environment variables for local development (needs real credentials)
- wrangler.jsonc — Worker configuration (needs env vars for production deploy)
- package.json — Now has resend dependency
- .sisyphus/plans/07-follow-up-playbook-v3.md — The playbook being executed

IMPORTANT DECISIONS
-------------------
- sendInvitationEmail is a top-level option of organization() plugin, NOT a separate plugin or sub-config — correct per Better Auth docs
- Using inline socialProviders config instead of separate social-provider import because @better-auth/social-providers/github import path doesn't exist in the installed version — the inline config works identically
- accountLinking with trustedProviders: ["github"] is enabled so GitHub OAuth auto-links to existing email/password accounts (prevents duplicate accounts)
- Resend SDK returns { data, error } — don't try/catch, check error explicitly (gotcha from Resend skill)
- Using auth.api as unknown as { acceptInvitation: ... } type cast — the actual ReturnType of betterAuth() isn't exported in v1.3.10, so we cast to the minimal shape needed
- The accept-invitation route uses simple inline HTML with inline CSS (no separate templates, no JS framework) — matches the codebase's minimal approach

EXPLICIT CONSTRAINTS
--------------------
- "the very liberal about delegating work explorers, as well as librarians, as well as some Sisyphus Juniors, are your best friend"
- "just need to make sure to verify whatever they do, and also, if they make any errors, fix it"

CONTEXT FOR CONTINUATION
------------------------
To continue, first update .dev.vars with the real credentials the user provides. Then test end-to-end:
1. Run `npx wrangler dev` to start the local server
2. Test GitHub OAuth by visiting http://localhost:8787/api/auth/sign-in/github — should redirect to GitHub
3. Test invitation flow by creating an org, sending an invite, and visiting the accept-invitation link
4. Run `npx tsc --noEmit` and `npm test` after making any changes

Be careful with the Resend SDK's error handling pattern: it does NOT throw exceptions — it returns `{ data, error }`. The current implementation checks error explicitly, which is correct.

The Better Auth version is 1.3.10. If upgrading, check whether @better-auth/social-providers/github import path exists in the newer version — it may simplify the social provider config.

The auth.api typing is loose (uses `as unknown as { acceptInvitation: ... }`). If Better Auth exports proper API types in a future version, replace with the typed version.
