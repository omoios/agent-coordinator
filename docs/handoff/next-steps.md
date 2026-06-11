# Next steps — agent-coordinator

_Last updated 2026-06-10. Baseline: `main` @ `a519a0b` (merge of `integration/known-gaps-7`)._

## Where we are (proven, on main)
The full hosted-coding-agent pipeline works **end-to-end in production**:
`chat → control plane (deployed) → Modal sandbox → opencode agent → OpenRouter → streamed reply`.

- **Environment proven** — the sandbox is a real dev box, not a file editor:
  - clone a repo (octocat/Hello-World → agent read README → `Hello World!`)
  - install deps + run code (`npm install left-pad` + `node --test` → `# pass 1`)
  - **run a real repo's full suite** (`expressjs/express` → `npm install` + `npm test` → **1249 passing**)
- **Prod**: `https://agent-coordinator.kevin-c73.workers.dev` (Version `856526f9`), `MODEL_GATEWAY=direct` (BYOK, OpenRouter key in `.dev.vars` + stored per-tenant).
- **Rollback anchors**: tag `checkpoint-2026-06-10-env-proven`; `main` pre-merge = `d869d70` (undo the merge with `git revert -m 1 a519a0b` or `git reset --hard d869d70`).
- Full runbook: `docs/runbooks/run-end-to-end.md`. Smoke: `npx tsx scripts/prod-tier-c.ts`. Sandbox shell logs: `modal app logs open-inspect`.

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

3. **[LOW-MED] Browser path** — drive Tier C from the actual SPA: build `packages/chat` with
   `VITE_BASE_URL=https://agent-coordinator.kevin-c73.workers.dev`, `VITE_API_KEY=<ac_…>`, `VITE_CHAT_MODE=real`;
   mint a key (`POST /api/auth/api-key/create` or SPA settings); open it and run a session. Also verifies
   GitHub OAuth sign-in (currently unverified end-to-end).

4. **[MED] Setup autodiscovery (environment-profiles)** — auto-detect a repo's install/setup/test commands
   instead of agent-prompting them (design-pack §06: Detective/Builder/Verifier). Skill:
   `.claude/skills/environment-profiles`. Routes + `api_validate_environment` already exist; the autodiscovery
   flow is the unbuilt piece.

5. **[MED] Pre-built repo images** — provision the `repo_images`/`session_snapshots` data layer (off
   `agent_runs`) and flip `REPO_IMAGE_CRON_ENABLED` so spawns restore from a warm image instead of a cold
   clone+install. `api_build_repo_image` exists; the cron is wired but gated off.

## Hardening / housekeeping
- Flip `ENTITLEMENT_ENFORCE` `shadow → enforce` once GitHub App installations are linked.
- Purge the throwaway prod test accounts created during the Tier C smokes.
- Decide `workers.dev` vs the **omoios custom domain** for `CONTROL_PLANE_URL`/`BETTER_AUTH_URL`.
- Cosmetic: `scripts/prod-tier-c.ts` reply reconstruction double-counts streamed token deltas (display only).

## Deferred (low priority)
- Void migration phases 2–7 (routes already modular; payoff blocked until the Void entry-switch is unblocked).
- Schema-first OpenAPI/SDK.
- S8 cutover flip (delete the inline Modal path; `SANDBOX_RUNTIME` flags gate the swap).

## Recommended order
Do **#1** (clone-failure fix) and **#2** (App install) together — that makes the agent honest on inaccessible
repos AND able to clone your private code. Then **#3** (browser) for the "see it yourself" moment. **#4/#5**
are the productization that turns the proven engine into a smooth product.
