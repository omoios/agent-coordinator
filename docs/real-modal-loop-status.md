# Real-Modal Governed Run Loop — Status & Runbook

> **Status snapshot (2026-06-02) — verify against the working tree before relying on it.**
> This file decays; for the living gap list see [`gaps-and-issues/`](./gaps-and-issues/).

_Last updated: 2026-06-02. The GitHub App now drives cloning (no `GITHUB_CLONE_TOKEN`
bypass). This captures what's proven, the two environment blockers we hit, and how
to run the full loop end-to-end._

## ✅ Result — ran end-to-end on prod (2026-06-02)
On Workers **Paid**, the deployed worker ran the complete loop: App-token clone
(`git_sync_success: true`) → sandbox bridge connected over **native WS** → agent turn
(`zai-coding-plan/glm-5.1`) → `execution.complete success` → durable run record in Neon
(run `81f26516`, `completed`, `sandbox: modal`). The agent's reply named a real
top-level repo file (`` `CLAUDE.md` ``), confirming the clone was genuine. This only
works on the deployed worker — the local `wrangler dev`+tunnel WS limit (below) blocks
the turn-stream locally.

## Proven this session
- **GitHub App token clone on real Modal, no bypass** — `git_sync_success: true` on
  `omoios/resume-backend-webhooks` (App `3939828`, installation `137542073`). The
  Modal `github-app` secret holds the App id/key/installation; `_resolve_clone_token`
  mints the installation token server-side.
- **Spawn + encrypted secret injection + LiteLLM virtual-key mint + model selection**
  on real Modal (spawn log: `secrets.injected`, `model.gateway.key_minted`,
  `model.provider_selected: zai-coding-plan/glm-5.1`).
- **Agent turn → tokens → chat-logs → durable run record (T1/T2)** via the local data
  plane (`test/e2e/zai-cli-dataplane.mjs`, direct WS): a real `glm-5.1` reply with 8
  persisted events and a `completed` run row in pg0.

## The two environment blockers (diagnosed, not bugs)
1. **Local worker (`wrangler dev`)** — `cloudflared` never completes the WebSocket
   *opening handshake* to the dev proxy (the `101` doesn't round-trip), on both QUIC
   and HTTP/2. `wrangler dev`'s WS works on **direct** localhost (the local data
   plane uses it fine); only the tunnel hop fails. So a real-Modal sandbox can't
   stream its turn back to a *local* worker.
2. **Prod worker (deployed)** — native WS works, **but needs Workers Paid.** On the
   Free plan, CPU is capped (~10ms/request) and `limits.cpu_ms` is rejected, so
   Better Auth's scrypt signup (and the spawn's RS256 JWT) throw `1102 exceededCpu`.

➡️ **Conclusion:** the only way to *see* the full real-Modal turn is the **deployed
worker on Workers Paid** (native WS + real CPU). Local is for everything except the
real-Modal turn-streaming.

## Run the full loop on prod (Workers Paid)
1. `wrangler.jsonc` → add `"limits": { "cpu_ms": 30000 }` (allowed on Paid).
2. Prod secrets (all set): `GITHUB_APP_PRIVATE_KEY`, `ENCRYPTION_KEY`,
   `MODAL_API_SECRET`, `BETTER_AUTH_SECRET`, `LITELLM_MASTER_KEY`, `GITHUB_WEBHOOK_SECRET`.
3. `npm run deploy`. Confirms `GITHUB_APP_ID=3939828`, `CONTROL_PLANE_URL=` the worker
   itself (native WS), `LITELLM_BASE_URL=https://litellm.omoios.dev` (reachable).
4. Modal `internal-api` secret → `ALLOWED_CONTROL_PLANE_HOSTS` includes
   `agent-coordinator.kevin-c73.workers.dev` (done) so the bridge callback validates.
5. Get a session: email/password signup works on Paid, **or** GitHub OAuth (for OAuth
   add the prod callback `…workers.dev/api/auth/callback/github` to the OAuth app).
   Store the `ZAI_CODING_PLAN` tenant secret, create a session on an *installed* repo
   (`omoios/resume-backend-webhooks`), `/start`. Verify via `/api/runs` (Neon).

## Local dev tunnel automation (in place)
- Stable named tunnel `ac-bridge.omoios.dev → :8789` (`~/.cloudflared/config.yml`).
- `./dev.sh up` / `acdev up` auto-starts it (idempotent step in `packages/devtools`).
- `.dev.vars` `CONTROL_PLANE_URL=https://ac-bridge.omoios.dev`.
- Persistent daemon: `sudo cloudflared service install`.
- ⚠️ Agent-turn streaming to the *local* worker is still blocked by the `wrangler dev`
  WS-over-tunnel limit above — use the deployed worker for real-Modal turns.

## Latent cleanups
- **LiteLLM gateway URL for *local* real-Modal:** the worker injects
  `OPENAI_BASE_URL` from `LITELLM_BASE_URL`. Locally that's `http://localhost:4000`,
  which is unreachable from a Modal cloud sandbox (inert for the BYOK `zai` model, but
  wrong). Prod uses `https://litellm.omoios.dev` (reachable). For local real-Modal
  runs, disable gateway injection for BYOK or point at the public gateway.
- **No Modal redeploy** is needed for secret / `ALLOWED_CONTROL_PLANE_HOSTS` /
  `CONTROL_PLANE_URL` changes — only Modal *code* changes require `modal deploy`.
- `encryptOAuthTokens` is now on: rotating `BETTER_AUTH_SECRET` invalidates stored
  GitHub tokens (users re-link).
