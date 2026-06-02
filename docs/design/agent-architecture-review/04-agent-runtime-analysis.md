# Agent Runtime & Provider Execution Analysis

This document covers how coding agents are spawned and executed, the run contract they receive, how they stream events back, and whether runtime execution is genuinely separated from control-plane logic. It compares the current implementation against the intended design in `docs/design/background-agent-architecture-pack/03-agent-runtime-and-providers.md` and `05-environments-and-docker-images.md`.

## TL;DR

| Question | Answer |
|---|---|
| Is there an embedded agent process? | **Yes — clearly.** OpenCode server + a Python supervisor + bridge run inside the sandbox. |
| How is it launched? | DO `spawnSandbox()` → HMAC-signed POST to Modal `api_create_sandbox` → `modal.Sandbox.create()` runs the supervisor entrypoint. |
| Local / Docker / provider? | A **Modal-managed container sandbox**. Not local, not raw Docker, not a generic provider. |
| Does it get a run contract? | **Partially.** Config arrives as env vars + a `SESSION_CONFIG` JSON blob at spawn. There is **no signed, capability-scoped, short-TTL run token** as the pack describes. |
| Does it stream structured events? | **Yes — clearly.** ~12 event types over outbound WSS, with `ackId` + re-send-until-acked for 5 critical types. |
| Is the provider abstraction pluggable? | **No.** Modal is hard-wired. There is **no `SandboxProvider` interface**; Docker/Daytona/Kubernetes providers do not exist. |
| Does the runtime own too much? | **Yes**, relative to the pack — it owns git, sidecars, MCP install, OAuth, skills. It correctly does *not* own tenancy/authorization. |

## Domain object scorecard

| Pack object | Status | Evidence |
|---|---|---|
| Embedded `agent_runtime` (OpenCode in sandbox) | **Exists clearly** | `entrypoint.py:751` (opencode serve), `entrypoint.py:825` (bridge) |
| `AgentRunEvent` streaming | **Exists clearly** | `bridge.py` event transforms; `session-do.ts:456` `processSandboxEvent` |
| `AgentRunContract` (signed, scoped) | **Implied but missing** | spawn payload is env + `SESSION_CONFIG`; no `exp`/`capabilities` token |
| Run token (short-TTL, one-run, capabilities) | **Implied but missing** | `SANDBOX_AUTH_TOKEN` = `randomUUID()+randomUUID()` opaque, SHA-256 compared (`session-do.ts:1395`, `:274`) |
| `SandboxProvider` abstraction | **Not present** | grep for `SandboxProvider`/`createRunSandbox`/Docker/Daytona/K8s = 0 hits |
| `ModalSandboxProvider` (as one impl behind an interface) | **Exists partially** | Modal works, but inline/hard-wired, not behind an interface |
| Docker / Daytona / Kubernetes providers | **Not present** | none in `src/` or `packages/` |
| Agent-sidecar + workspace-container split | **Not present** | agent and workspace share one Modal container |
| Snapshot / restore / warm orchestration | **Exists partially** | implemented in Modal/`manager.py`, but DO only calls create + stop |

## How an agent is spawned and runs

The control plane (`SessionDO`) never runs agent code. It asks Modal to start a disposable container, which runs a supervisor that boots OpenCode and a bridge. The bridge dials **back out** to the DO over WSS. All work happens in the sandbox; all orchestration happens in the DO.

```mermaid
sequenceDiagram
    participant Client as Browser / SDK
    participant DO as SessionDO (control plane)
    participant Modal as Modal api_create_sandbox
    participant Sup as Supervisor (entrypoint.py, PID 1)
    participant OC as OpenCode server (localhost:4096)
    participant Br as Bridge (bridge.py)

    Client->>DO: POST /start (or first prompt)
    Note over DO: doSpawn() — session-do.ts:1385
    DO->>DO: authTok = randomUUID()+randomUUID()<br/>store SHA-256(authTok) in sandbox_state
    DO->>DO: resolve GitHub App clone token<br/>fetch + decrypt tenant secrets (repo-scoped)
    DO->>DO: buildSandboxEnvVars (RESERVED_SYSTEM_KEYS<br/>override user secrets)
    DO->>Modal: POST api_create_sandbox<br/>Authorization: Bearer ts.HMAC(MODAL_API_SECRET)<br/>{ session_id, repo, model, provider,<br/>user_env_vars, clone_token, sandbox_auth_token }
    Modal->>Sup: modal.Sandbox.create(python -m ...entrypoint,<br/>env=env_vars, encrypted_ports)
    Modal-->>DO: { modal_object_id, code_server_url, ttyd_url }
    DO->>DO: sandbox_state.status = connecting<br/>schedule CONNECTING_TIMEOUT alarm

    Sup->>Sup: git clone/fetch/checkout (Phase 1)
    Sup->>Sup: run .openinspect/setup.sh + start.sh
    Sup->>OC: opencode serve --port 4096
    Sup->>OC: poll /global/health until ready
    Sup->>Br: python -m ...bridge --token SANDBOX_AUTH_TOKEN

    Br->>DO: WSS connect /api/sessions/:id/ws?type=sandbox<br/>Authorization: Bearer <authTok>, X-Sandbox-ID
    Note over DO: handleWebSocketUpgrade — session-do.ts:260<br/>SHA-256(token) == stored hash?
    DO-->>Br: 101 Switching Protocols (accept as 'sandbox')
    Br->>DO: { type: ready, sandboxId, opencodeSessionId }
    DO->>DO: processMessageQueue() dispatch oldest pending

    DO->>Br: { type: prompt, messageId, content, model, reasoningEffort }
    Br->>OC: POST /session/{id}/prompt_async + GET /event (SSE)
    loop streaming
        OC-->>Br: SSE message.part.delta / .updated
        Br->>DO: token / reasoning / tool_call / step_finish (throttled 200ms)
        DO->>Client: broadcast { type: sandbox_event, event }
    end
    Br->>DO: { type: execution_complete, messageId, success, ackId }
    DO->>Br: { type: ack, ackId }
    DO->>DO: clearProcessingMessage + recordProviderUsage + inactivity alarm
```

## The launch path in detail

**Control-plane side** — everything is in `src/do/session-do.ts`:
- `spawnSandbox()` (`:1369`) guards against double-spawn and a circuit breaker, then calls `doSpawn()` (`:1385`).
- `doSpawn()` mints an opaque `SANDBOX_AUTH_TOKEN` (`crypto.randomUUID() + crypto.randomUUID()`, `:1395`), stores only its SHA-256 hash in `sandbox_state` **before** the sandbox exists (`:1396`, `:1408`), resolves a GitHub App installation token for clone/push (`:1422-1438`), fetches + decrypts tenant secrets repo-scoped (`:1440`), then builds the env payload with `buildSandboxEnvVars()` (`:1262`) so user secrets can never shadow `RESERVED_SYSTEM_KEYS` (`:26`).
- `callModalCreateSandbox()` (`:1641`) POSTs to `modalEndpointUrl(modalApiUrl, "api_create_sandbox")` (`:1652`) with an HMAC bearer from `generateModalToken()` (`:1623`): `Bearer <timestamp>.<HMAC-SHA256(MODAL_API_SECRET, timestamp)>`.
- `src/lib/modal.ts` is *only* a 15-line URL deriver — it builds `{workspace}--{app}-{slug}.modal.run` and supports a localhost path-routing override so a local mock-Modal server can stand in.

**Data-plane side** — `packages/modal-infra/`:
- `web_api.py:116 api_create_sandbox` authenticates the HMAC token, validates `control_plane_url`, resolves a clone token (`_resolve_clone_token`, `:59`), assembles `SessionConfig` + `SandboxConfig`, and calls `SandboxManager.create_sandbox()`.
- `manager.py:270 create_sandbox` merges env (user vars first, then system overrides — `:294-309`), injects shared `llm-secrets` only as a fallback for keys the tenant didn't set (`_inject_fallback_secrets`, `:125`), picks the image (snapshot > repo image > base, `:342-350`), and calls `modal.Sandbox.create.aio("python", "-m", "sandbox_runtime.entrypoint", ...)` (`:368`).

**In-sandbox side** — `packages/sandbox-runtime/`:
- `entrypoint.py` is the supervisor (PID 1). It performs git sync, runs repo hooks, starts OpenCode (`:751`), starts the bridge (`:825`), and monitors/restarts children with exponential backoff (`:875`).
- `bridge.py` connects outbound to the DO over WSS and brokers prompts ↔ OpenCode SSE.

## The run "contract": what the sandbox actually receives

The pack envisions an agent that boots, **connects to the control plane, and *fetches* a signed run contract** (`03-...md:31-41`), authenticated by a narrow token carrying `tenant_id`, `run_id`, `sandbox_id`, `capabilities[]`, and `exp` (`03-...md:144-167`).

What exists instead:
- **Config is pushed at spawn, not pulled.** The DO bakes config into Modal env vars: reserved system vars (`SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, PYTHONUNBUFFERED`, `session-do.ts:1448`) plus a `SESSION_CONFIG` JSON blob (`manager.py:328`) decoded by the supervisor (`entrypoint.py:81`). `SessionConfig` carries `session_id, repo_owner/name, branch, provider, model, mcp_servers` (`types.py:123`).
- **The token is opaque and session-lifetime, not a scoped JWT.** `SANDBOX_AUTH_TOKEN` is two concatenated UUIDs (`session-do.ts:1395`). It has no `exp`, no `capabilities`, no `run_id` binding, and is not rotated per retry. The DO authenticates the bridge by comparing `SHA-256(token)` to the stored hash (`session-do.ts:274-280`) — solid as a shared secret, but missing every property the pack lists under "Run token rules."
- **There is no run-contract endpoint.** Searching `src/` and `sandbox-runtime/` for `run_contract` / `AgentRunContract` / `capabilities` returns nothing. Per-prompt parameters (`model`, `reasoningEffort`, `content`) arrive later as WS `prompt` commands (`session-do.ts:1071`), not as part of a contract.

**Implication:** the security model is "trusted shared secret over outbound WSS," not "least-privilege signed capability token." Tenancy is enforced by construction (DO ID `${orgId}:${sessionId}`) rather than by the token, so the *isolation* outcome is achieved — but the token can't express or limit *what a given run may do*, and it can't be cheaply revoked/rotated independently of the sandbox.

## Event streaming and reliability

This is the strongest-matching part of the implementation.

- **Transport:** outbound-only WSS from sandbox to DO — `wss://.../api/sessions/{id}/ws?type=sandbox` (`bridge.py:227`), exactly the pack's outbound model (`03-...md:104-122`). The browser never talks to the sandbox directly; it gets events relayed by the DO (`broadcastToClients({ type: "sandbox_event", event })`, `session-do.ts:471`).
- **Event vocabulary (bridge → DO):** `ready, heartbeat, token, reasoning, tool_call, step_start, step_finish, execution_complete, error, provider_auth_error, snapshot_ready, push_complete, push_error, file_put_ack, smoke_test`. Token/reasoning deltas are coalesced to ~5/sec (`TOKEN_DELTA_THROTTLE_MS = 200`, `bridge.py:163`).
- **At-least-once for critical events:** `CRITICAL_EVENT_TYPES = {execution_complete, error, snapshot_ready, push_complete, push_error}` (`bridge.py:164`, mirrored at `session-do.ts:309`). Each critical event gets a deterministic `ackId` (`{type}:{messageId}`, `bridge.py:502`) and stays in `_pending_acks` until the DO sends `{type:"ack"}` (`bridge.py:605`); on reconnect the bridge re-flushes its buffer then re-sends pending acks (`bridge.py:516`). The DO assigns an `ackId` if missing, persists + broadcasts, then ACKs (`session-do.ts:464-476`). Deterministic IDs give natural dedup on the DO side.
- **Cost accounting:** `step_finish` triggers `recordProviderUsage()` (`session-do.ts:511`, `:827`) — a non-blocking insert into `provider_usage` keyed by org/session/sandbox/provider/model.

The pack's event names differ (`run.started`, `agent.message.delta`, `tool.started`, `pr.opened`, `run.completed`; `03-...md:126-139`) but the substance — deltas, tool lifecycle, completion, diffs/PRs — is covered. Migrating to the pack's names would be a renaming exercise, not a redesign.

## Provider abstraction: Modal-only, not pluggable

The pack's central principle is that **the control plane should not care where the agent runs** (`00-...md:47`, `03-...md:3`), expressed as a `SandboxProvider` interface with `createRunSandbox / sendCommand / streamEvents / stopSandbox / destroySandbox` and four implementations (`03-...md:8-24`).

None of this exists:
- A grep across `src/` and `packages/` for `SandboxProvider`, `createRunSandbox`, `streamEvents`, `DockerSandboxProvider`, `DaytonaSandboxProvider`, `KubernetesSandboxProvider` returns **zero** hits.
- The DO calls Modal HTTP endpoints inline (`session-do.ts:1652`, `:1897`) and the Modal SDK is imported directly (`import modal`, `manager.py:21`; `modal.Sandbox.create.aio`, `:368`). Swapping providers today means editing `session-do.ts` and `manager.py`.
- There **is** modest *VCS-host* neutrality — `SCM_PROVIDER` selects github/gitlab/bitbucket clone semantics (`manager.py:250`, `web_api.py:59`). That is git-host pluggability, not sandbox-provider pluggability, and shouldn't be confused with the pack's abstraction.

Against the recommended provider sequence (`03-...md:45-51`: Docker for dev → Modal/Daytona for hosted → K8s for control), the project jumped straight to Modal and skipped the local Docker debugging tier the pack recommends building first.

## Does the runtime own too much responsibility?

The pack wants a *narrow* runtime: "should not own tenancy or broad authorization … should only follow the run contract" (`03-...md:43`), ideally split into an **agent sidecar** + a **workspace container** (`05-...md:190-203`).

What the current runtime owns (all inside one shared container):
- Git lifecycle: clone/fetch/checkout (`entrypoint.py:127-296`) and push (`bridge.py:1759-1924`).
- OpenCode lifecycle + config, including a wide-open permission grant `{"*":{"*":"allow"}}` (`entrypoint.py:672`).
- MCP package installation via `npm install -g` with its own name-validation regex (`entrypoint.py:466`).
- Sidecars: code-server, ttyd, and a JWT-auth ttyd proxy (`entrypoint.py:415-631`).
- Credential handling: OpenAI OAuth `auth.json` writing (`entrypoint.py:378`) and a `write-auth --cleanup` step that rebuilds OpenCode credentials from env on every boot (`entrypoint.py:719`).
- Skills/tools/bin installation into `.opencode/` (`entrypoint.py:298-376`).

`bridge.py` alone is ~2,100 lines. **Good news:** it correctly does *not* own tenancy or org-level authorization — those stay in the DO, and the privilege-escalation guard (`RESERVED_SYSTEM_KEYS`) keeps user secrets from shadowing system identity. **Concern:** the breadth means provider/runtime changes ripple widely, the agent and workspace can't fail independently (no sidecar split), and the per-boot credential rewrite plus `*:*:allow` permission make the in-sandbox blast radius large for a process that holds tenant secrets.

## Lifecycle gaps: warm / snapshot / restore are built but not wired

The pack expects the platform to snapshot on idle and restore on resume (`05-...md` snapshot/cache language; `00-...md` core loop). The data-plane half exists:
- Modal endpoints `api_warm_sandbox` (`web_api.py:230`), `api_snapshot_sandbox` (`:307`), `api_restore_sandbox` (`:406`), and manager methods `warm_sandbox` / `take_snapshot` / `restore_from_snapshot` / `maintain_warm_pool` (`manager.py:480-749`) are all implemented.

But the control plane never drives them:
- The DO only ever calls `api_create_sandbox` (`session-do.ts:1652`) and `api_stop_sandbox` (`:1897`). A grep in `src/` for the warm/snapshot/restore endpoints returns nothing.
- The bridge's `_handle_snapshot` merely emits `snapshot_ready` carrying the OpenCode session id (`bridge.py:1742`), and the DO's `snapshot_ready` handler only stores that id (`session-do.ts:526`) — it does **not** call `api_snapshot_sandbox`.

So snapshot/restore/warm are presently dormant capabilities: the Modal plumbing is real, but no orchestration path exercises it. Boot modes for the restore/build/repo-image paths exist in the supervisor (`entrypoint.py:1195-1218`), waiting for a control-plane caller.

## Recommendations (architecture-level, not prescriptive code)

1. **Introduce a `SandboxProvider` seam.** Extract the Modal calls in `session-do.ts` (`callModalCreateSandbox`, `api_stop_sandbox`) and the create/stop/snapshot/restore surface into an interface with a single `ModalSandboxProvider` implementation today. This is the prerequisite for the pack's Docker/Daytona/K8s providers and for local-Docker debugging.
2. **Replace the opaque session token with a signed, scoped run token.** Add `exp`, `run_id`, `sandbox_id`, and `capabilities[]`, rotate on retry, and revoke on cancel. The DO already holds the secret material to mint and verify it.
3. **Move from push-at-spawn to fetch-the-contract** (or at least add a `GET run contract` endpoint) so the runtime pulls policies/preferences/secrets just-in-time rather than receiving everything as spawn env — this also shrinks the secret-exposure window.
4. **Wire snapshot/restore/warm from the DO** so the already-built Modal lifecycle is actually used on idle/resume.
5. **Plan the sidecar split** (agent runtime vs workspace container, `05-...md:190`) before adding user-supplied base images, to keep the agent process stable and reduce in-sandbox blast radius.

## Note on naming

Members of the runtime are still branded `open-inspect` / `sandbox_runtime` (the upstream namespace), e.g. `open-inspect-snapshot:` images (`manager.py:344`) and `.openinspect/setup.sh` hooks. See `packages/sandbox-runtime/DEVIATIONS.md` for the rename history (module is `agent_coordinator_sandbox_runtime`). Not an architecture issue, but worth flagging for the consolidated review.
