# Handoff — finish Tier 3 (real Modal) with `zai-coding-plan/glm-5.1`

> **Model policy (hard rule):** use **`zai-coding-plan/glm-5.1`**. Do NOT use or
> suggest Anthropic/Claude or other expensive models. The owner has a Z.ai coding
> plan; the key is in `.env` as `ZAI_CODING_PLAN`.

## Goal
Run 3 distinct queries against a **real Modal sandbox**, get real GLM-5.1 responses
streamed to the CLI, and see distinct per-query logs (`trace_id`). Tiers 1 (mock)
and 2 (local) already pass; only Tier 3's sandbox LLM auth is unfinished.

## What already works (verified this session)
- Real Modal sandbox **spawns**; bridge connects to the **deployed Worker over native
  WSS** (no tunnel — the tunnel approach is dead, deploying the worker is the fix).
- Whole-stack trace works on real Modal: sandbox logs carry `trace_id` + `service:"sandbox"`.
- Prompt dispatches; the ONLY failure is `BridgeError: Model not found: <model>`.

## Root cause of the blocker
The bridge splits `AC_MODEL` on the first `/` → `{providerID, modelID}` and hands it
to OpenCode (`packages/sandbox-runtime/.../bridge.py:_build_prompt_request_body`).
The sandbox's OpenCode (pinned **1.14.35**) only resolves a model if its **provider is
authed**. The sandbox gets LLM keys as **env vars** from the `llm-api-keys` Modal
secret — but `zai-coding-plan` is an **auth.json (api-key) provider**, not an env
provider. So no zai models exist in the sandbox → "Model not found". (Anthropic ids
also fail — don't chase them.)

**The owner's known-good pattern:** "convert the provider into an `auth.json` provider,
then set the model." So: write an OpenCode `auth.json` into the sandbox containing
`zai-coding-plan`, then use `AC_MODEL=zai-coding-plan/glm-5.1`.

## The fix (do this)

1. **Make the sandbox write a zai `auth.json`.** In
   `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
   there is already `_setup_openai_oauth()` (~line 377) that writes
   `<opencode-data>/auth.json` for ChatGPT OAuth. Add a sibling (e.g.
   `_setup_provider_auth()`, called from `start_opencode` ~line 650) that, when an
   env var is present (e.g. `ZAI_API_KEY`), merges this into the **same** auth.json:
   ```json
   { "zai-coding-plan": { "type": "api", "key": "<ZAI_API_KEY>" } }
   ```
   OpenCode reads it at `$HOME/.local/share/opencode/auth.json` (HOME=/root in the
   image). Merge, don't overwrite (preserve the OpenAI-OAuth entry).
   - The owner's local `~/.local/share/opencode/auth.json` already has a working
     `zai-coding-plan` entry — copy its exact shape.

2. **Put the key in `llm-api-keys`.** Already done for **omoios**: the secret now has
   `ANTHROPIC_API_KEY` (placeholder, satisfies the app's `required_keys`), `ZAI_API_KEY`
   (real, from `.env`), and `OPENCODE_MODEL_TAG=zai-coding-plan/glm-5.1`. The secret is
   mounted into the sandbox, so `ZAI_API_KEY` is an env var there. (The app's
   `required_keys=["ANTHROPIC_API_KEY"]` in `modal-infra/src/app.py:46` — keep a
   placeholder so deploy doesn't fail, or relax it.)

3. **Redeploy the omoios Modal app** (image rebuild picks up the entrypoint change):
   `cd packages/modal-infra && modal profile activate omoios && modal deploy deploy.py`.

4. **Point the deployed Worker at omoios** (it currently targets `kivo360--open-inspect`,
   whose image predates the trace work). Either:
   - set `wrangler.jsonc` `vars.MODAL_API_URL=https://omoios--open-inspect`, and
     `wrangler secret put MODAL_API_SECRET` = the omoios `internal-api` MODAL_API_SECRET
     value, then `npm run deploy`; **or** keep it local and run the worker with
     `.dev.vars` pointed at omoios + a public callback (see step 5 caveat).
   - Add the worker's host to omoios `internal-api` `ALLOWED_CONTROL_PLANE_HOSTS`
     (currently it has a stale trycloudflare host + `localhost:8787`; add
     `agent-coordinator.kevin-c73.workers.dev`). This is enforced FAIL-CLOSED — a
     missing host = `400 security.hosts_not_configured`.

5. **Run it** against the deployed worker (no tunnel needed):
   ```bash
   AC_URL=https://agent-coordinator.kevin-c73.workers.dev \
   AC_MODEL=zai-coding-plan/glm-5.1 bash scripts/demo/run-real.sh
   ```
   `run-real.sh` mints a key (`scripts/demo/bootstrap.mjs`) and runs 3 distinct queries.

## Verify (distinct logs per response)
- Control plane: `npm run logs -- --trace <id>` (CLOUDFLARE_API_TOKEN + ACCOUNT_ID are
  already in the env — `npm run logs` works against the deployed worker).
- Data plane: `modal profile activate omoios && modal app logs open-inspect | grep <trace_id>`.
- Each query is its own session/`trace_id`; the sandbox lines (`service:"sandbox"`,
  `bridge.*`, `prompt.run`) differ per response.

## Reference facts
- Deployed worker: `https://agent-coordinator.kevin-c73.workers.dev` (live, healthy).
- omoios Modal app: `https://omoios--open-inspect-*.modal.run` (has the trace-aware image).
- omoios secrets I created: `internal-api` (MODAL_API_SECRET I set + ALLOWED_CONTROL_PLANE_HOSTS),
  `github-app` (dummy — public-repo clone is tokenless), `llm-api-keys` (zai).
- The MODAL_API_SECRET I generated is write-only now; if unknown, reset it:
  `modal secret create internal-api --force MODAL_API_SECRET=<new> INTERNAL_CALLBACK_SECRET=<new> ALLOWED_CONTROL_PLANE_HOSTS=<hosts>` and set the worker's `MODAL_API_SECRET` to the same `<new>`.
- Repo uses a **public** repo for the demo (`octocat/Hello-World`, branch `master` —
  not `main`, or the clone warns; non-fatal). Clone is tokenless.

## Pointers
- Session changelog: `docs/handoff/session-changelog.md`
- `.sisyphus` overview: `docs/handoff/sisyphus-overview.md`
- Architecture + gotchas: `docs/deployment-guide.md`; trace model: `docs/debugging.md`
- Upstream docs: `docs/upstream-reference/` (esp. `SETUP_GUIDE.md`, `OPENAI_MODELS.md`)
