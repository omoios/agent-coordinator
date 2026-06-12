# Next steps — agent-coordinator

_Last updated 2026-06-11. Baseline: `main` @ `fc0c77c` (clean, pushed)._

## Where we are (proven, on main)
The full hosted-coding-agent pipeline works **end-to-end in production**:
`chat → control plane (deployed) → Modal sandbox → opencode agent → OpenRouter → streamed reply`.

- **Environment proven** — the sandbox is a real dev box, not a file editor:
  - clone a repo (octocat/Hello-World → agent read README → `Hello World!`)
  - install deps + run code (`npm install left-pad` + `node --test` → `# pass 1`)
  - **run a real repo's full suite** (`expressjs/express` → `npm install` + `npm test` → **1249 passing**)
- **Prod**: `https://agent-coordinator.kevin-c73.workers.dev` (Version `856526f9`+ — a `wrangler secret put GITHUB_APP_PRIVATE_KEY` this session has since bumped it), `MODEL_GATEWAY=direct` (BYOK, OpenRouter key in `.dev.vars` + stored per-tenant).
- **Rollback anchors**: tag `checkpoint-2026-06-10-env-proven`; `main` pre-merge = `d869d70` (undo the merge with `git revert -m 1 a519a0b` or `git reset --hard d869d70`).
- Full runbook: `docs/runbooks/run-end-to-end.md`. Smoke: `npx tsx scripts/prod-tier-c.ts`. Sandbox shell logs: `modal app logs open-inspect`.

## Shipped this session (all on main, pushed)
- **God-object decomposition COMPLETE** — the original goal of this work. `index.ts` ~2,700 -> ~370
  lines (all routes in `src/routes/*.ts`, slices W1-W7); the SessionDO's extractable data/resolution
  layers pulled into 6 collaborator modules in `src/do/session/*` (slices D1-D7). Coordination "motion"
  (`processMessageQueue`, `processSandboxEvent`, `doSpawn`, the WS hibernation hub, ACK re-send, alarm
  watchdog) deliberately STAYS on the one actor per `.opencode/rules/architectural-rules.md`. Full
  detail + per-slice commit table: `docs/handoff/godobject-decomposition-status.md`. D8 (split the
  `__`-action dispatch) is optional cosmetic, not a decomposition need.
- **PG pool hang fix** (`1b5ff35`) — `getPgDb` no longer caches a `pg.Pool` across requests (a cached
  workerd socket can't cross request IO-contexts, and stale Neon connections die idle; this killed
  GitHub sign-in + every auth DB write in prod, "code had hung"). Now per-request pools +
  `__PG_NO_POOL_CACHE__`. Reverses the old AGENTS.md gotcha-#1 "caching is intended for efficiency".
- **DirectProviderGateway** (`c027956`) — `MODEL_GATEWAY=direct`: BYOK-direct, no LiteLLM Enterprise;
  `mintsKeys=false`, so doSpawn keeps the tenant's raw provider key (+ optional `OPENAI_BASE_URL`).
- **Controller messageId fix** (`a80839f`) — `AgentController.prompt` threads the POSTed messageId so
  the SDK doesn't drop tokens (it filters streamed tokens by messageId). Tier A echo proven 12/12.
- **Void Phase 2 Group A** (`9648a51`) — 6 meta/health routes migrated to Void file-routes; B-F deferred
  (`docs/gaps-and-issues/void-migration-findings.md`).

## Next, ranked (difficulty in brackets)

1. **[DONE 2026-06-10] Clone-failure fix** — a configured-repo clone failure used to proceed silently
   onto an empty workspace (the "Zod" hallucination). Now it fails closed: `entrypoint.py` raises and
   `_report_fatal_error` surfaces it. Shipped (commit on main `1ed6acc`; Modal redeployed). PROVEN:
   a run against a nonexistent repo returned `error: "git sync failed for … — refusing to start the
   agent on an empty workspace; check repo access and the clone token" {fatal:true}` and **no** agent
   reply, instead of a fabricated answer. (Bare prompts unaffected; validation/build keep their own handling.)

2. **[DONE 2026-06-11] Private-repo clone** — proven: cloned the PRIVATE `omoios/agent-coordinator`
   and the agent read its real `package.json` name (`agent-coordinator`). The App `omoios-bg-plane`
   (id 3939828) was already installed on `omoios/all` (live installation `137816898`); the gap was a
   bug — Modal's `api_create_sandbox`/`api_restore_sandbox` discarded the control-plane-minted
   `clone_token` and used its own (empty) resolution, so private repos cloned unauthenticated. Fixed
   (commit on main `fe6dfcd`; Modal redeployed): Modal now prefers `request.clone_token`. Diagnostic
   `scripts/gh-app-info.ts` lists installs + tests a repo's token. To add another org/repo: install
   the App at `https://github.com/apps/omoios-bg-plane/installations/new` (linking via
   `/api/github/setup` is only needed for entitlement enforcement; shadow mode + the repo-based token
   lookup work without it).

3. **[DONE 2026-06-11] Browser path** — drove Tier C from the actual `packages/chat` SPA (real mode:
   `VITE_CHAT_MODE=real`, `VITE_BASE_URL=<deployed prod>`, `VITE_API_KEY=<minted>`, `VITE_REPO`/`VITE_BRANCH`)
   and got a real streamed model reply rendered in the Thread: prompt → `POST /api/sessions` (201) →
   `/start` (200, Modal spawn) → clone `octocat/Hello-World@master` → opencode → OpenRouter
   (`gpt-4o-mini`) → `execution_complete` (message `completed`), reply "I confirm I am running live in
   the sandbox." Provision tool: `scripts/prod-spa-provision.ts` (throwaway account → store provider
   key → self-mint a least-privilege `POST /api/me/api-key`; writes the key to `/tmp`, never the
   transcript). **Two real bugs found + fixed en route:**
   - **Quoted provider key** — `scripts/prod-tier-c.ts` (+ the runbook recipe) sourced
     `OPENROUTER_API_KEY` from a quoted `.dev.vars` line via `cut -d= -f2-`, keeping the `"…"`; the
     `Bearer "sk-or-…"` token made OpenRouter return `401 "Missing Authentication header"`. **This — not
     a Modal/sandbox bug — is why Tier C looked "regressed".** Both scripts now strip surrounding quotes.
   - **Adapter dropped the branch** — `@agent-coordinator/assistant-adapter` passed `repo` (string) +
     `branch` to `sessions.create`, but `CreateSessionInput` carries the branch ONLY inside the repo
     object, so `base_branch` silently defaulted to `main`; cloning `octocat/Hello-World@main` (only
     `master` exists) → `sandbox.fatal_reported`, no reply. Fixed: the adapter folds `repo`+`branch` into
     a `RepoSpec` (`buildRepoArg`) + uses the named `CreateSessionInput` type. 23/23 adapter tests green.
   - **GitHub OAuth — VERIFIED END-TO-END 2026-06-11** (live round-trip, account `kivo360@gmail.com`,
     GitHub id `2403240`): `/signin` → "Continue with GitHub" (authorize URL `client_id=Ov23liC3…`,
     `redirect_uri=http://localhost:8789/api/auth/callback/github`, `scope=read:user user:email repo`,
     PKCE+state) → authorized → landed on `/account` **Linked** (`scopes: read:user,repo,user:email`),
     session survived the cross-site redirect (fresh 7-day session row) → `/repos` listed real repos
     (`OmoiOS`, `decentralized-ai-wiki`) via `api.github.com` with the decrypted token. Server-side
     confirmed in pg0: `account.access_token` is ciphertext (160-char blob, NOT `gho_`), token refreshed
     by the callback. Only the trivial sign-out box is untested. The `github-oauth-unverified` gap is
     CLOSED — see `docs/runbooks/github-oauth-verification.md`. (Local stack on `:8789`/`:5174`.)

4. **[MED, IN PROGRESS] Setup autodiscovery (environment-profiles)** — auto-detect a repo's
   install/setup/test commands instead of agent-prompting them (design-pack §06: Detective/Builder/Verifier).
   Skill: `.claude/skills/environment-profiles`.
   - **The Environment Detective is BUILT 2026-06-11** — `src/lib/environment-detect.ts`:
     pure, deterministic `detectEnvironment(files)` infers package manager + install/setup/test/lint/build/start
     commands, compose services, `.env.example` required-secrets, and Dockerfile base image, with per-field
     provenance + a confidence score. Covers npm/yarn/pnpm/bun (lockfile + corepack field + scripts),
     Python (poetry/uv/pdm/pip via pyproject/requirements/setup.py; pytest/tox), Makefile targets, polyglot,
     and empty repos. 24 unit tests (`test/environment-detect.test.ts`). Exposed at **`POST /api/environments/detect`**
     (read-only **suggestion**, never auto-creates/validates/injects secrets — the human-approval gate);
     5 integration tests (`test/environment-detect-route.test.ts`: anon 401, scope 403, happy-path detection,
     bad-body 400). The Builder/Verifier (`api_validate_environment` + setup-runs + confidence scoring) and
     profile storage already existed; the Detective was the unbuilt brain.
   - **Remaining**: (a) a server-side file-fetch layer so the route accepts just `{repoOwner,repoName}` and
     pulls `DETECTION_FILES` itself via the GitHub App/OAuth token (currently the caller supplies `files`;
     reuse `github-app-client.ts`/`github-user.ts` — touches the human-only/App-token path, greenlight first);
     (b) wire the SPA create-profile form to call `/detect` and pre-fill; (c) optional: add the route to
     `test/fixtures/expected-surface.ts` for the central sweep (left out per the standing "don't edit the
     fixture" rule — covered by its own test instead).

5. **[MED] Pre-built repo images** — provision the `repo_images`/`session_snapshots` data layer (off
   `agent_runs`) and flip `REPO_IMAGE_CRON_ENABLED` so spawns restore from a warm image instead of a cold
   clone+install. `api_build_repo_image` exists; the cron is wired but gated off.

## Hardening / housekeeping
- Flip `ENTITLEMENT_ENFORCE` `shadow → enforce` once GitHub App installations are linked.
- Purge the throwaway prod test accounts created during the Tier C smokes.
- Decide `workers.dev` vs the **omoios custom domain** for `CONTROL_PLANE_URL`/`BETTER_AUTH_URL`.
- Cosmetic: `scripts/prod-tier-c.ts` reply reconstruction double-counts streamed token deltas (display only).
- Rotate the **OpenRouter key** — it was pasted into chat this session (transcript-visible). The current
  `.dev.vars` key is being kept for now by choice; rotate before it matters. (An earlier-pasted key was
  already rotated.)
- Prod **`GITHUB_APP_PRIVATE_KEY`** was set this session to the verified-valid PEM for app `3939828`
  via `wrangler secret put` (the Modal-side `clone_token` bug was the real #2 fix; this secret is now the
  confirmed-correct key regardless).

## Deferred (low priority)
- ~~Void migration phases 2–7~~ — **ABANDONED for the control plane 2026-06-12 (WS6)**: Void can't re-export custom DOs; the entry-switch is permanently blocked, not merely deferred. Void kept for `packages/chat`.
- Schema-first OpenAPI/SDK.
- S8 cutover flip (delete the inline Modal path; `SANDBOX_RUNTIME` flags gate the swap).

## Recommended order
**#1 (clone-failure), #2 (private clone), and #3 (browser path + GitHub OAuth) are all DONE** — the SPA
drives a real Tier C session end-to-end (real model reply rendered) AND the GitHub OAuth sign-in →
token-encrypt → live `/repos` chain is verified with a real account. Start at **#4/#5** — the
productization that turns the proven engine into a smooth product.
