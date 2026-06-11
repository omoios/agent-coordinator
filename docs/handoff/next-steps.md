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

1. **[EASY] Clone-failure fix** — a *configured-repo* clone failure currently does NOT abort; the
   sandbox silently runs the agent on an empty workspace → confident-wrong answers (the "Zod" hallucination).
   Make it fatal + surfaced ("❌ repo clone failed — check access/token").
   - File: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
     (`perform_git_sync` returns `False`; the normal-boot path ~line 1531 only raises in validation/build mode).
   - Deploy: `modal deploy deploy.py` (data-plane; supervise — not cleanly git-rollback-able).
   - Verify: re-run `prod-tier-c.ts` against a non-cloneable repo → expect a clear error, not a hallucination.

2. **[EASY] Private-repo clone** — install the **GitHub App (id 3939828)** on the `omoios` org with
   access to `agent-coordinator` so the spawn mints a clone token (public repos clone unauthenticated; private need it).
   Then prove the env on a private repo. NB: `omoios/agent-coordinator`'s OWN suite needs pg0+miniflare, so
   use a lighter task or a self-contained repo for the test-suite proof.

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
