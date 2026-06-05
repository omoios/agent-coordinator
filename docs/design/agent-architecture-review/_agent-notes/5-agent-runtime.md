# Agent notes: 5-agent-runtime — Agent Runtime — Sandbox / Controller / Runtime Integration

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

## Spawn flow (session-do.ts)

- `spawnSandbox` → `doSpawn` (session-do.ts:1369, 1385). doSpawn: generates a random `authTok` (two UUIDs) + SHA-256 hash stored in `sandbox_state.auth_token_hash` (1395-1415); resolves a GitHub App installation token control-plane-side via `resolveInstallationToken` (1432, from src/lib/github-token-resolver.ts) — **failure is non-fatal/warn-only** (1434-1437); fetches+decrypts tenant secrets via `fetchTenantSecrets` (1440, repo-scoped); builds `createConfig` (1511-1524) and POSTs to Modal `api_create_sandbox` via `callModalCreateSandbox` (1526, 1641).
- `createConfig` keys (1511-1524): session_id, sandbox_id, repo_owner, repo_name, branch, control_plane_url, sandbox_auth_token, provider (derived from `model.split('/')[0]`, 1500-1503), model, user_env_vars (tenant secrets filtered through RESERVED_SYSTEM_KEYS), clone_token. **There is no contract document, no tenant_id/workspace_id/run_id/policy/observability block, no model gateway/route info, no environment profile reference, no callbacks.** This is the opposite of templates/agent-run-contract.example.json.
- `buildSandboxEnvVars` (1262) + `RESERVED_SYSTEM_KEYS` (26-33: SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, PYTHONUNBUFFERED) — user secrets cannot shadow system keys; system vars win. Merge order is correct and matches the CLAUDE.md privilege-escalation guard.
- `generateModalToken` (1623) = HMAC `Bearer <ts>.<hex>` to Modal (matches CLAUDE.md). `modalEndpointUrl` (src/lib/modal.ts) derives per-function subdomains.

## AgentRunContract — MISSING (run-contracts.md, agent-run-contract.example.json)

The pack wants the contract to be the sandbox's source of truth (run-contracts.md:5) and the provider to receive only a *contract reference* + RUN_TOKEN + CONTROL_PLANE_URL, with the agent fetching the full contract (provider-adapters.md:30-36). The current design does the inverse: the **full configuration is pushed as env vars at create time** and the sandbox never fetches anything. SESSION_CONFIG (manager.py:328, `session_config.model_dump_json()`) is the closest analogue but it is a thin spawn-config (repo/branch/provider/model/mcp), not a signed contract with policy/observability/callbacks. The opaque token (session-do.ts:1395) is session-lifetime, not the pack's short-lived run token.

## Provider adapter / Agent Controller — MISSING (agent-controller.md, provider-adapters.md)

- No Agent Controller service exists. The DO (a per-session actor) directly owns spawn/monitor/stop. There is no `create/sendCommand/stop/destroy/getStatus` provider interface (agent-controller.md:24-30).
- Modal is hardwired: session-do.ts imports `modalEndpointUrl` and calls Modal endpoints by name (`api_create_sandbox` 1652, `api_stop_sandbox` 1897). No Docker/Daytona/Kubernetes abstraction (provider-adapters.md:1-11). Provider switching would require rewriting doSpawn.

## Command channel + event stream — PARTIAL/strong (command-channel.md)

- Outbound WS from sandbox to control plane (bridge.py:341-374 `_connect_and_run`, ws_url, `Authorization: Bearer <token>` + `X-Sandbox-ID` headers 349-350). Matches command-channel.md:5-9.
- Commands handled by bridge `_handle_command` (bridge.py:548-616): prompt, stop, snapshot, shutdown, git_sync_complete, push, ack, file_put, smoke_test. **Pack commands `approve`, `reject`, `request_changes`, `run_command` are absent** (command-channel.md:13-21). `cancel` is implemented as `stop`/task-cancel.
- Guarantees (command-channel.md:23-31): authenticated identity (token hash) YES; tenant binding via DO ID YES (but not carried in contract); acknowledgement YES (ackId, session-do.ts:309-315/461-476; bridge.py:424-545 `_send_event`/`_pending_acks`/`_flush_pending_acks` resend-on-reconnect); idempotency/sequence-numbers PARTIAL (ackId = `eventType:messageId` is a dedup key, not a monotonic sequence number); timeout/cancellation handling YES (alarm watchdogs + task cancel).
- CRITICAL_EVENT_TYPES align on both sides (session-do.ts:309-315 and bridge.py CRITICAL_EVENT_TYPES). Bridge buffers events across reconnect and re-sends pending acks (bridge.py:446-545). This is the most mature, pack-aligned part of the runtime.

## Lifecycle — DIVERGENT (sandbox-lifecycle.md)

- Pack states: queued/allocating/booting/bootstrapping/running/awaiting_approval/cancelling/completed/failed/timed_out/cleanup_pending/destroyed (sandbox-lifecycle.md:5-18). Current `sandbox_state.status` enum is operational only: pending/spawning/connecting/ready/running/stale/stopped/failed (session-do.ts:43-51). No awaiting_approval, no cleanup_pending/destroyed distinction.
- Heartbeat exists (alarm watchdogs: STALE_HEARTBEAT_MS 60s, CONNECTING_TIMEOUT_MS 30s, EXECUTION_TIMEOUT_MS 5m, INACTIVITY_MS 30m — session-do.ts:19-23) but the pack's degraded→reconnect-window→query-provider→cancel sequence (sandbox-lifecycle.md:21-30) is not implemented as such, and there is no `getStatus(handle)` provider query.
- Pack cleanup revokes (run token, LiteLLM virtual key, GitHub token, provider runtime, secret files, artifacts — sandbox-lifecycle.md:33-39): current `stopSandbox` (session-do.ts:1886) only calls Modal `api_stop_sandbox` and marks status stopped. No token revocation (token is session-lifetime), no virtual key (none exist), no secret-file cleanup orchestration from the control plane.

## Warm / snapshot / restore — PARTIAL, mostly UNWIRED

- Modal-side endpoints exist: `api_warm_sandbox` (web_api.py:230), `api_snapshot_sandbox` (web_api.py:307), `api_restore_sandbox` (web_api.py:406); manager has `warm_sandbox`, `snapshot`, `restore_from_snapshot`, warm-pool (manager.py:101-113, 480+).
- **The control plane never calls api_warm/api_snapshot/api_restore over HTTP** (grep of src/ found zero callers besides github-token-resolver's unrelated `prewarmTokenCache`). Snapshots are instead delegated to the sandbox: on inactivity the DO sends WS `{type:"snapshot"}` (session-do.ts:661-672) and the bridge runs `_handle_snapshot` (bridge.py:597). The DO stores `snapshot_id` from a `snapshot_ready` event (session-do.ts:526-529).
- Restore is effectively dead from the control-plane path: `createConfig` (session-do.ts:1511-1524) never sets `snapshot_id`, so manager's `snapshot_id` restore branch (manager.py:343) is never exercised by production spawns. So a stored snapshot is never used to resume.

## Environments & Docker — PARTIAL (docker-image-strategy.md, environment-profiles.md, environment-autodiscovery.md)

- Image strategy: manager.py:342-350 implements priority snapshot > repo_image_id > base_image — this matches pack model #1 (your base image + repo layer) plus a per-repo prebuilt image. A build pipeline exists (web_api.py:532 `api_build_repo_image`, scheduler/image_builder.py, images/base.py). Repo image build is the cron declared-but-dead per CLAUDE.md.
- **environment_profiles is entirely absent** (environment-profiles.md fields id/tenant_id/repo_id/base_image/package_manager/install_commands/setup_commands/test_commands/.../network_policy_json/validation_status none exist in schema or runtime). SESSION_CONFIG carries no install/test/setup commands. setupCommands/testCommands from the contract example are not honored.
- **Environment autodiscovery (Detective/Builder/Verifier) is absent** (environment-autodiscovery.md). No detect→infer→verify→save-profile flow.
- Pack safety items partially honored: "do not bake secrets into images" — build sandbox explicitly excludes SANDBOX_AUTH_TOKEN/CONTROL_PLANE_URL/LLM secrets (manager.py:404-457 `create_build_sandbox`). Snapshot-secrets concern: secrets are injected as env (not baked into the base image), but it is unclear whether the filesystem snapshot could capture secret files written into /workspace (e.g. auth.json) — the DO does have `auth_json.cleanup` logic (session-do.ts:375-380), suggesting awareness.

## BYOK / LiteLLM — DIVERGENT (byok-and-litellm.md)

- Pack: agent calls one LiteLLM URL with a run-scoped virtual key; provider chosen by route; usage tracked (byok-and-litellm.md:6-31). Preferred sandbox env = OPENAI_BASE_URL / OPENAI_API_KEY(virtual) / OPENAI_MODEL alias.
- Current: **no gateway**. grep for litellm/virtual.key/OPENAI_BASE_URL/gateway found nothing in src or packages. BYOK provider keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, ZAI_API_KEY, etc. — providerKeyMap session-do.ts:1711-1721) are decrypted and pushed straight into the sandbox env (session-do.ts:1496, manager.py:297-298). A shared Modal `llm-secrets` is fallback-only (manager.py:125-145 `_inject_fallback_secrets`; tenant keys always win). This means raw provider keys DO enter the sandbox — the pack's central guarantee ("never bake/inject long-lived tenant provider keys", provider-adapters.md:38-41) is violated by design.

## Runtime authority — GOOD (no over-reach)

- The in-sandbox runtime makes NO tenant/authorization decisions: entrypoint.py reads only operational env (SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, SESSION_CONFIG, VCS_CLONE_TOKEN — entrypoint.py:69-91). It has no tenant_id/organization_id and relies entirely on the opaque token for identity.
- The runtime does NOT mint GitHub tokens in the hot path: clone uses the pushed VCS_CLONE_TOKEN (entrypoint.py:76, 105-108). NOTE: a `generate_installation_token` capability ships inside the sandbox runtime (auth/github_app.py:65-90) and `web_api.py` `_resolve_clone_token` (web_api.py:59-91) can mint a token Modal-side from GITHUB_APP_* env on the Modal function — so the App private key lives on the Modal data plane, not pushed into the sandbox env. The control plane's own resolver (github-token-resolver.ts) is the intended path; the Modal-side minting is a fallback. The private key is therefore one trust-boundary lower than the pack would prefer (it lives in the data plane), but is not exposed to the untrusted sandbox env.
