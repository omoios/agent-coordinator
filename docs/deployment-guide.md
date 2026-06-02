# Deployment guide — running the agent end-to-end

This is the hard-won runbook for getting a real agent running: control plane
(Cloudflare Worker) → Modal data plane → sandbox → OpenCode → LLM, traced by one
`trace_id`. Tiers escalate: **mock → local → real Modal** (see `docs/demo.md`).

## The two Python packages (this confuses everyone)

- **`packages/modal-infra`** — the **orchestration API** that runs *as a Modal app*.
  It exposes `api_create_sandbox`, `api_health`, etc., authenticates the control
  plane (HMAC), and **spawns** sandboxes. It does NOT run inside the sandbox.
- **`packages/sandbox-runtime`** — the **runtime that runs INSIDE each sandbox**:
  the supervisor (clones repo, starts OpenCode), and the bridge (talks to OpenCode
  and dials the control plane over WSS). modal-infra bakes this into the sandbox
  image.

So: modal-infra = "spawn a box"; sandbox-runtime = "what the box does". They're
separate because one is control-plane-side infra and one ships in the image.

### Why `agent_coordinator_sandbox_runtime` (the rename)

The package was vendored from upstream `ColeMurray/background-agents`, whose module
is plain `sandbox_runtime`. It was renamed to `agent_coordinator_sandbox_runtime`
to namespace-isolate the vendored copy. This is **cosmetic** — `pyproject.toml`
only cares that the package name and the `packages = [...]` path agree, which they
do. The Modal image creates a symlink `agent_coordinator_sandbox_runtime →
sandbox_runtime` (`images/base.py`), so `import sandbox_runtime` still works at
runtime. It's arguably unnecessary churn and could be reverted to `sandbox_runtime`
in a focused pass; it is not what breaks deploys.

## Inspecting the Modal environment

```bash
modal app logs open-inspect          # streams supervisor + bridge + opencode logs
modal app logs open-inspect | grep <trace_id>   # one request, end-to-end
```
Sandbox logs are JSON with `service:"sandbox"`, `component:"supervisor"|"bridge"`,
and `trace_id` — so you filter by the `trace_id` you minted at the edge. The
control-plane half is in the `npm run dev` terminal (local) or
`npm run logs -- --trace <id>` (deployed, needs `CLOUDFLARE_API_TOKEN`+`ACCOUNT_ID`).

## Full real-Modal setup

### 1. Modal secrets (in your workspace — `modal profile current`)

```bash
modal secret create internal-api \
  MODAL_API_SECRET=<random> \
  INTERNAL_CALLBACK_SECRET=<random> \
  ALLOWED_CONTROL_PLANE_HOSTS=<your-control-plane-host>,localhost:8787
modal secret create llm-api-keys \
  ANTHROPIC_API_KEY=<key> \
  # optional: route Anthropic provider to Z.ai's Anthropic-compatible endpoint
  ANTHROPIC_BASE_URL=https://api.z.ai/api/anthropic
modal secret create github-app \
  GITHUB_APP_ID=<id> GITHUB_APP_PRIVATE_KEY=<pem> GITHUB_APP_INSTALLATION_ID=<id>
  # dummy values are fine for PUBLIC repos (clone is tokenless)
```
> **`ALLOWED_CONTROL_PLANE_HOSTS` is mandatory** — `validate_control_plane_url`
> fails CLOSED (returns 400 `security.hosts_not_configured`) if the sandbox's
> callback host isn't listed. This bit us; it's the #1 gotcha.

### 2. Deploy the Modal app

```bash
cd packages/modal-infra && modal deploy deploy.py
# → https://<workspace>--open-inspect-api-create-sandbox.modal.run
```
App name is `open-inspect` (`src/app.py`). Cached image layers make redeploys fast.

### 3. Point the control plane at it (`.dev.vars` for local, `wrangler secret` for prod)

```
MODAL_API_URL=https://<workspace>--open-inspect     # localhost base routes by path (mock); real base uses subdomains
MODAL_API_SECRET=<same value as internal-api's MODAL_API_SECRET>
CONTROL_PLANE_URL=<PUBLIC url the sandbox can reach>
```

### 4. The callback URL — the real blocker

The sandbox dials `CONTROL_PLANE_URL` **over WSS**. So:
- **localhost won't work** — Modal can't reach your machine.
- **A cloudflared quick tunnel (`trycloudflare.com`) does NOT reliably complete the
  WS opening handshake** — observed `bridge.disconnect: "timed out during opening
  handshake"`. (HTTP works through it; the WS upgrade times out.)
- **Recommended: deploy the worker to Cloudflare** (`npm run deploy`) and set
  `CONTROL_PLANE_URL` to the `*.workers.dev` URL. Then the sandbox dials a real
  Worker directly — no tunnel, native WS. This is the production path.
- Alternatives to try for local dev: an `ngrok` http tunnel (paid plans handle WS
  better) or `cloudflared` with a *named* tunnel rather than a quick tunnel.

### 5. Run

```bash
bash scripts/demo/run-real.sh          # 3 queries; AC_MODEL defaults to anthropic/claude-haiku-4-5
# for Z.ai via the anthropic endpoint: AC_MODEL=anthropic/glm-4.6
```

## Verified working (2026-05-31)

Against a fresh deploy to the `omoios` workspace, with a cloudflared tunnel:
- `api_create_sandbox` authenticated (HMAC matched), real sandbox spawned,
  `sandbox.startup outcome:"success"` in ~5 s.
- **Whole-stack trace confirmed on real Modal**: supervisor + bridge + opencode
  logs all carry `trace_id` and `service:"sandbox"`.
- OpenCode 1.14.35 booted and reported `opencode.ready`.
- **Blocked only at**: the bridge's WSS callback through the quick tunnel
  (handshake timeout). Fix = deploy the worker to CF (step 4).

## Known gotchas

| Symptom | Cause | Fix |
|---|---|---|
| `400 security.hosts_not_configured` | `ALLOWED_CONTROL_PLANE_HOSTS` unset/empty | add the callback host to the `internal-api` secret |
| `bridge.disconnect: timed out during opening handshake` | WS through a cloudflared **quick** tunnel (unsupported) | **RESOLVED: deploy the worker to CF** (`npm run deploy`) — sandbox dials the native `*.workers.dev` Worker over WSS, no tunnel. This is the only reliable path. |
| `BridgeError: Model not found: <provider>/<model>` | sandbox OpenCode (pinned `1.14.35`) has no such model/provider — i.e. that provider's key isn't in `llm-api-keys`, or the model id isn't in 1.14.35's registry | use a `provider/model` whose key IS in `llm-api-keys` and whose id 1.14.35 serves. Verify against the deployment's actual `llm-api-keys` keys. |
| `git.clone_error: Remote branch main not found` | repo's default branch is `master`, session defaulted to `main` | pass the right `base_branch` (SDK `repo` branch / `AC_BRANCH`); non-fatal — OpenCode still runs |
| `401` from Modal | worker `MODAL_API_SECRET` ≠ `internal-api` value | set them equal |
| sandbox LLM 401 | `llm-api-keys` placeholder / wrong provider auth | set a real `ANTHROPIC_API_KEY` (or zai key + `ANTHROPIC_BASE_URL`) |
