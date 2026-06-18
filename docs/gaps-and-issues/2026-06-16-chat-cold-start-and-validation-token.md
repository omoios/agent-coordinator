# Chat cold-start: shipped timeout/UX fixes + a composite-image validation blocker (2026-06-16)

Two related things, from one investigation into "chat trigger doesn't work":

1. **Shipped + live**: the chat's "not working" was a client-side **false timeout** during a
   cold Modal spawn. Fixed in three layers (commit `21ae262`, chat Version `4af532c4`).
2. **Blocked**: the *actual* cold-start reduction (env-profile **composite images**) is
   non-functional for **private** repos — the validation sandbox can't mint a per-repo
   GitHub-App clone token, so it falls back to an unauthenticated clone and dies. Root
   cause + fix plan below. This is a NEW gap, distinct from the
   `2026-06-11-prebuilt-image-live-findings.md` composite-*build* gaps (the build itself was
   made to work that day, on a repo that cloned fine).

---

## Part 1 — Cold-start false timeout (FIXED, live)

### Diagnosis (grounded in a real prod run)

A real run (`conduit-agent-sdk`, run `0040b13b`) **completed successfully server-side** but
the chat surfaced a failure. The run-event timeline:

| event | t |
|---|---|
| `user_message` | 17:15:46 |
| `prompt_dispatched` | 17:19:05 — **+199s** (cold Modal spawn: image pull + clone + opencode boot) |
| `execution_complete success=true` | 17:20:11 |

The SDK turn deadline was a **fixed 180s wall** (`packages/sdk/src/streaming-core.ts`:
`const deadline = Date.now() + timeoutMs`, `timeoutMs ?? 180_000`) that started ticking at
prompt-send, while the prompt sat **queued in the DO** until the sandbox connected. 180s < 199s
→ the SDK threw `RunTimeout` ~19s *before* the sandbox was even ready, while the DO finished
the run anyway. Warm spawns (~15-20s) were unaffected → **intermittent** ("works sometimes").

Spawn gap is highly variable (measured 14s / 20s / 199s for the *same* repo) — a classic Modal
**cold vs warm** container, not a repo-size effect.

### Fix (3 layers, commit `21ae262`)

1. **`packages/chat/src/lib/config.ts`** — `RealModeConfig.turnTimeoutMs` defaults to `300_000`
   (env-overridable via `VITE_TURN_TIMEOUT_MS`), up from the SDK's 180s. The SPA previously
   never set it (it was only declared optional and passed through `real-adapter.ts`), so it fell
   to the 180s default.
2. **`packages/sdk/src/streaming-core.ts`** — the fixed wall is now an **inactivity timeout**:
   `deadline` is reset on every DO frame (`prompt_queued`/`processing_status`/`sandbox_*`), so a
   slow-but-alive spawn or a long multi-step turn never trips it; only true silence for
   `timeoutMs` ends the run. A dropped socket is distinguished (`AgentCoordinatorError`) from a
   real idle timeout (`RunTimeout`). `EventQueue.isClosed()` added.
3. **`packages/assistant-adapter/src/index.ts`** — on the spawning turn only (`!sessionStarted`),
   the adapter yields a transient `"Starting the sandbox…"` placeholder (overwritten by the first
   real content) so a cold start shows progress instead of a dead screen. Warm follow-up turns
   stream normally.

**Tests**: sdk +3 (incl. a run that outlives the window via frames = regression lock for the
old fixed-wall bug), adapter +2 (placeholder shown cold / hidden warm). sdk 58, adapter 25,
chat 178 — all green. Typecheck clean. Deployed chat Version `4af532c4` (app.omoios.dev renders,
0 console errors).

### Investigated, NOT shipped

- **Boot-sidecar reorder** (`sandbox-runtime/entrypoint.py` Phase 3.5 starts code-server/ttyd +
  a 5s `_wait_for_port(TTYD_PORT)` *before* OpenCode/bridge): a **no-op for chat** — code-server
  and ttyd are off by default (`src/do/session/schema.ts:38 code_server_enabled DEFAULT 0`;
  ttyd gated on `TERMINAL_ENABLED`). Not worth a data-plane deploy.
- **Warm pool**: unviable — deliberately removed, not supported for `modal.Sandbox.create`
  (Modal 1.3.x: `min_containers` is Functions-only), and pre-binding a warm sandbox to a tenant
  repo/secrets breaks isolation.

---

## Part 2 — Composite-image validation is broken for PRIVATE repos (BLOCKER)

The dominant cold-start cost is the **~2GB `base_image` pull** (`packages/modal-infra/src/images/base.py`
bakes Chromium+agent-browser, code-server, ttyd). The sanctioned fast path is the env-profile
**composite image** (`api_validate_environment` → `provider_image_id` → spawn `from_id`,
~15-20s restore). Provisioning it for the user's repos failed.

### Evidence — `POST /api/environments/:id/validate` for `omoios/resume-backend-webhooks`

Profile `7bc21ea6-…`, run `65a9e96c-…`, **failed in ~14s** with
`"validation sandbox exited without reporting a result"`. `modal app logs open-inspect`:

```
github.token_error: 404 Not Found ... /app/installations/137542073/access_tokens
sandbox.create_validation ... outcome=success
git.clone_start ... authenticated: false
git.clone_error: could not read Username for 'https://github.com'   (exit 128)
supervisor.error: git sync failed in validation mode
validation.failed: validation sandbox exited without reporting a result  (duration_s: 6.0)
```

`detect` for all 4 of the user's repos (`omoios/{conduit-agent-sdk,ironclaw,hunternet,resume-backend-webhooks}`)
**works** (files fetched via the GitHub App, entitled) — so the App *can* access these repos; only
the validation clone can't.

### Root cause

The validation worker mints its clone token from a **static env installation id**, not the
per-repo one:

- **CP** `src/routes/environments.ts` — the `/validate` dispatch body (≈ lines 460-476) carries
  `repo_owner`/`repo_name`/commands but **no `installation_id`**. (Contrast: the `/detect`
  handler resolves `isRepoEntitled(...)` → `ent.installationId` at lines 176/188; the normal
  *spawn* passes `session.installation_id` — `src/do/session-do.ts:847,2448` — and clones fine.)
- **Modal** `packages/modal-infra/src/scheduler/environment_validator.py` — `validate_environment(...)`
  (≈ 180-247) takes no `installation_id`; it calls `_generate_clone_token()` →
  `generate_clone_token_from_env()`.
- **Modal** `packages/modal-infra/src/auth/github_token.py:22` — `generate_clone_token_from_env()`
  reads `GITHUB_APP_INSTALLATION_ID` from the function env (the stale `137542073`) and calls
  `generate_installation_token(app_id, private_key, installation_id)`. The static id 404s for
  these repos → returns `None` → empty clone token → unauthenticated clone → fails on a private repo.

This also explains why `agent-coordinator`'s own profile (`ee5eb10d`) has
`providerImageId=null`: **env-validation has never produced an image for a private repo in this
deployment.** (The `2026-06-11` doc proved the composite *build* works, but on a repo whose clone
succeeded with the env-default token.)

### A second gap — sessions never bind a repo's profile

Even with an image built, the chat wouldn't use it. Spawn loads the image only via
`session.environment_profile_id` (`src/do/session-do.ts:2260-2324 loadVerifiedEnvironmentProfile`,
keys off `session.environment_profile_id`; returns null → base_image). `POST /api/sessions`
*accepts* `environment_profile_id` (`src/routes/sessions.ts:434,522,596`) but there is **no
auto-resolution** by repo, and the chat adapter (`packages/assistant-adapter/src/index.ts:215-220`)
never sets it. So provisioning images is necessary but not sufficient.

### Fix plan (CP + Modal + auto-bind; two prod deploys)

1. **CP `src/routes/environments.ts`** (`/validate` handler): resolve `ent.installationId` via
   `isRepoEntitled(db, org, env.repoOwner, env.repoName)` and add `installation_id` to the
   dispatch body. (Fail closed if not entitled, mirroring `/detect`.)
2. **Modal `web_api.py` `api_validate_environment`**: accept `installation_id` from the dispatch
   and forward it to `validate_environment`.
3. **Modal `environment_validator.py`**: add an `installation_id` param to `validate_environment`;
   mint the clone token for *that* installation (`generate_installation_token(app_id, key, installation_id)`)
   instead of `generate_clone_token_from_env()`'s env default. Keep the env-default as a fallback
   for repos with no explicit installation.
4. **CP session-create auto-bind**: when `environment_profile_id` is absent, resolve the repo's
   default *validated* profile (tenant + repoOwner/repoName, `validationStatus` verified, latest
   version has a `providerImageId`) and set `environment_profile_id`. Guard: only bind
   validated+built profiles; spawn's profile-load is already best-effort (falls back to base_image
   on any error). Unit-test the resolver + the "no profile → base_image" path.
5. Deploy **CP** (wrangler/acdeploy) **+ Modal** (`modal deploy deploy.py`), re-provision the 4
   repos (`detect → POST /api/environments → /validate`), confirm `providerImageId` lands on the
   profile version, then verify a fresh session for a provisioned repo spawns from the composite
   image (`spawn.image_source=repo_image`) at ~15-20s.

### Status / housekeeping

- Not implemented (user chose "write docs for now"). The chat-facing problem is already solved by
  Part 1 — a cold start now *works*, just slow (~3 min) until composite images land.
- Inert test artifact in prod: env profile `7bc21ea6-…` (`omoios/resume-backend-webhooks`,
  `validationStatus=unverified`, no `providerImageId`, bound to no session). Safe to delete or
  reuse when the fix lands.
