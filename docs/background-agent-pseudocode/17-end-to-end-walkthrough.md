# 17 — End-to-End Walkthrough (Auth → Run → Cancel)

> One narrated happy path through the whole pack. Each step names the file/section where the pseudocode lives.
> Read this after [`00`](./00-architecture.md) and [`01`](./01-glossary.md).

**Cast:** a customer (Alice), her GitHub org `acme`, a repo `acme/web-app`, an `ak_live_*` API key she minted, and one background coding-agent run that opens a draft PR.

## The flow at a glance

```mermaid
sequenceDiagram
  autonumber
  participant A as Alice (browser)
  participant CP as Control Plane
  participant GH as GitHub
  participant Q as Run Queue
  participant D as Dispatcher
  participant P as SandboxProvider
  participant S as Sandbox
  participant EV as Event Stream

  A->>CP: POST /v1/auth/signup
  CP-->>A: set-cookie (Better Auth)
  A->>GH: install GitHub App on acme
  GH-->>CP: webhook installation
  A->>CP: POST /v1/api-keys (cookie)
  CP-->>A: ak_live_* (shown once)
  A->>CP: POST /v1/agent-runs (Bearer ak_live_*)
  CP->>Q: enqueue (Idempotency-Key)
  CP-->>A: 202 {run_id, stream_url}
  Q->>D: claim (SKIP LOCKED)
  D->>P: create_run_sandbox(RUN_TOKEN, CONTROL_PLANE_URL, RUN_ID)
  P->>S: container start
  S->>CP: GET /internal/agent-runs/{id}/bootstrap (RUN_TOKEN)
  CP->>GH: mint ghs_* installation token
  CP-->>S: SignedContract + ghs_* + model_proxy_*
  S->>GH: clone repo, create branch
  S->>EV: stream AgentEvents (sequence++)
  EV-->>A: SSE fan-out
  A->>CP: POST /v1/agent-runs/{id}/cancel
  CP->>S: stop
  CP->>CP: revoke run_*, expire ghs_*, revoke model_proxy_*
  CP->>CP: audit + close stream
```

## Step-by-step

### Step 1 — Signup (cookie issued)

Alice signs up. The control plane calls the Better Auth sidecar to create the user and session.

- **Endpoint:** `POST /v1/auth/signup` — spec in [`14`](./14-api-routes.md).
- **Auth dependency:** `require_auth` runs the precedence chain but on signup accepts no credential and creates one — [`04`](./04-auth-and-api-keys.md) §3.
- **Side effect:** Better Auth writes `user` + `session` rows (Postgres, see [`02`](./02-data-models.md) §3). The response sets a signed session cookie.
- **Tenant:** `resolve_context` ([`04`](./04-auth-and-api-keys.md) §3) sees no memberships yet → auto-creates a personal workspace as the default `tenant_id`.

After this, Alice's browser holds a cookie. Every subsequent request from the browser goes through `require_auth → cookie branch → Better Auth sidecar → Actor(kind="user")`.

### Step 2 — Install the GitHub App

Alice clicks "Connect GitHub". The control plane redirects to GitHub's App install URL.

- **Endpoint:** `GET /v1/auth/github/install` — spec in [`05`](./05-github-integration.md) §3 and [`14`](./14-api-routes.md).
- **Post-install:** GitHub fires an `installation` webhook to `POST /v1/webhooks/github`. The handler verifies `X-Hub-Signature-256` ([`05`](./05-github-integration.md) §4), then writes a `github_installations` row scoped to Alice's `tenant_id` ([`02`](./02-data-models.md) §3).
- **Repository sync:** the same webhook (or `installation_repositories` event) syncs accessible repos into `repositories` rows. Each row carries `tenant_id`.

After this, Alice's tenant has a GitHub installation. The control plane can now mint short-lived `ghs_*` installation tokens on demand ([`05`](./05-github-integration.md) §3).

### Step 3 — Create an API key

Alice opens settings and creates an API key for CI use.

- **Endpoint:** `POST /v1/api-keys` (cookie auth) — spec in [`04`](./04-auth-and-api-keys.md) §3 and [`14`](./14-api-routes.md).
- **Body:** `{scopes: ["agents:runs:create", "agents:runs:read", "repos:read"], allowed_repos: ["acme/web-app"], expires_at: ...}`.
- **Result:** the control plane returns `ak_live_<random>` **once**. The DB stores only `argon2id(ak_live_<random>)` plus the prefix for UI matching. See [`04`](./04-auth-and-api-keys.md) §2 (`ApiKeyRecord`).
- **Idempotency:** the request accepts `Idempotency-Key`; replays return the same `key_id` without minting a second key ([`10`](./10-durable-queues.md) §3).

After this, Alice can drive the platform from CI using `Authorization: Bearer ak_live_*`.

### Step 4 — Spawn a run

Alice's CI posts a task.

- **Endpoint:** `POST /v1/agent-runs` with `Authorization: Bearer ak_live_*` — spec in [`14`](./14-api-routes.md) and [`03`](./03-run-contract.md) §3.
- **Body:** `{repo: "acme/web-app", environment: "staging", base_branch: "main", task: "Fix the failing checkout tests and open a draft PR.", agent_mode: "draft_pr", evals: ["eval_strict_pr_quality"], model: {provider: "anthropic", model: "claude-sonnet-4", byok_secret_name: "ANTHROPIC_API_KEY"}}`.
- **Auth path through the chain:** `require_auth` sees the Bearer header, matches `ak_live_*` in the `api_keys` table, loads scopes, checks `allowed_repos` includes `acme/web-app`, checks IP allowlist, consumes a token-bucket rate-limit slot. Resolves `Actor(kind="api_key")` and `TenantContext` via `resolve_context` ([`04`](./04-auth-and-api-keys.md) §3).
- **Resolution phase:** the control plane resolves the secret refs (without decrypting) via [`06`](./06-secrets-service.md) §3, loads the environment profile from [`07`](./07-environment-profiles.md) §3, and builds an `AgentRunContract` ([`03`](./03-run-contract.md) §2).
- **Enqueue:** writes a `run_queue` row (`state="queued"`, `tenant_id` set, idempotency key recorded) and arms no alarms yet — [`10`](./10-durable-queues.md) §3.
- **Response:** `202 Accepted {run_id, stream_url: "/v1/agent-runs/{run_id}/events"}`. The HTTP request ends here. Everything from now is asynchronous and durable.

### Step 5 — Dispatch + allocate sandbox

A dispatcher loop (NOT in the request path) claims the queued run.

- **Claim:** `SELECT ... FROM run_queue WHERE state='queued' ORDER BY priority, enqueued_at FOR UPDATE SKIP LOCKED LIMIT 1` — [`10`](./10-durable-queues.md) §3. Exactly one dispatcher wins, regardless of how many are running.
- **State transition:** `queued → allocating → booting`. Each transition is an idempotent write.
- **Provider call:** the dispatcher invokes the configured `SandboxProvider` ([`09`](./09-sandbox-providers.md) §3) — say, `LocalDockerProvider` — with only `{RUN_TOKEN, CONTROL_PLANE_URL, RUN_ID, ENVIRONMENT_PROFILE_ID}`. **No secrets in the spawn call.**
- **Token mint:** the control plane mints `RUN_TOKEN` (short-lived JWT-like, scoped to `run_id` only — [`03`](./03-run-contract.md) §2).
- **Alarms armed:** `connecting_timeout` (30s) — if the sandbox doesn't bootstrap in time, the watchdog fires and the run re-queues or fails. [`10`](./10-durable-queues.md) §3.

### Step 6 — Sandbox bootstraps (two-stage secret delivery)

The container starts. The in-sandbox runtime ([`08`](./08-agent-runtime.md) §3) reads `RUN_TOKEN` + `CONTROL_PLANE_URL` + `RUN_ID` from env, then calls back.

- **Endpoint:** `GET /internal/agent-runs/{id}/bootstrap` with `Authorization: Bearer run_*` — spec in [`03`](./03-run-contract.md) §3 and [`14`](./14-api-routes.md).
- **Server-side verification:** the control plane verifies the `run_*` signature, checks `exp`, confirms the token's `run_id` matches the path, and confirms the run is still in `booting`/`bootstrapping` state ([`03`](./03-run-contract.md) §3).
- **Just-in-time secret resolution:** the control plane calls [`06`](./06-secrets-service.md) §4 to decrypt the allowed secret refs (here: `ANTHROPIC_API_KEY` BYOK) — **plaintext lives only in the response body, never in a log, never in a run event.**
- **GitHub token mint:** separately, [`05`](./05-github-integration.md) §3 mints a short-lived `ghs_*` installation token for `acme` (TTL ≤1h, cached with 5min margin).
- **Model proxy token mint:** a `model_proxy_*` token is minted so the sandbox can call `/internal/model/responses` without ever seeing the real LLM key ([`03`](./03-run-contract.md) §3).
- **Response:** `{contract: SignedContract, github_token: ghs_*, github_token_expires_at, model_proxy_token, model_proxy_base_url, runtime_files: {...}}` — [`03`](./03-run-contract.md) §2.
- **Contract verification in the sandbox:** the runtime re-checks the HMAC signature, `expires_at`, and that `contract.tenant_id` matches the bootstrap response's `tenant_id` before doing anything else. [`08`](./08-agent-runtime.md) §3.

After this, the sandbox has everything it needs for the run. The `connecting_timeout` alarm is cleared and the `heartbeat_stale` + `exec_timeout` + `inactivity` alarms are armed ([`10`](./10-durable-queues.md) §3).

### Step 7 — Clone, run the agent loop, stream events

The sandbox does the actual work.

- **Clone:** uses `ghs_*` to clone `acme/web-app` and create the working branch `agent/fix-checkout-<run_id>` — [`05`](./05-github-integration.md), [`08`](./08-agent-runtime.md) §3.
- **Policy load:** reads `/policies/repo/AGENTS.md`, `/policies/org/*`, `/memories/repo/*` via the virtual filesystem ([`13`](./13-storage-layer.md) §3) and the environment profile ([`07`](./07-environment-profiles.md) §3).
- **Agent loop:** OpenAI tool-calling loop. Each tool call goes through hooks — command-policy (allow/block), redaction (scrub output), event-bridge (emit `AgentEvent`), approval (block on `request_human_approval`) — see [`08`](./08-agent-runtime.md) §3-4.
- **Events:** the sandbox emits `AgentEvent`s over the WebSocket to the control plane: `agent.message.delta`, `tool.started`, `command.output`, `diff.preview_created`, `approval.required`, `pr.opened`. Every event carries `tenant_id`, `run_id`, and a monotonic `sequence`. [`11`](./11-event-stream.md) §2.
- **Critical events are ack-required:** `execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error` carry an `ack_id`. The control plane ACKs over the WebSocket; if it doesn't, the outbox re-sends. [`10`](./10-durable-queues.md) §4, [`11`](./11-event-stream.md) §4.
- **Model calls:** the sandbox calls `/internal/model/responses` with `model_proxy_*`; the proxy injects the real key (platform or BYOK) and forwards. [`03`](./03-run-contract.md) §3, [`08`](./08-agent-runtime.md) §3.

### Step 8 — SSE fan-out to the browser

Alice opens `/chat/<run_id>` in her browser.

- **Endpoint:** `GET /v1/agent-runs/{id}/events` with cookie auth — spec in [`11`](./11-event-stream.md) §3 and [`14`](./14-api-routes.md).
- **Server-Sent Events:** the control plane fans the `AgentEvent` stream out to all subscribers who pass `require_auth` and whose `TenantContext.tenant_id` matches the run's `tenant_id`. Cross-tenant subscription is impossible. [`11`](./11-event-stream.md) §3.
- **Resume:** the browser can pass `?since=<sequence>` to resume from a cursor; the control plane replays from the append-only event store. [`10`](./10-durable-queues.md) §4.

### Step 9 — Cancel (cancellation cascade)

Alice clicks Stop.

- **Endpoint:** `POST /v1/agent-runs/{id}/cancel` — spec in [`10`](./10-durable-queues.md) §4 and [`14`](./14-api-routes.md).
- **Cascade (order matters):**
  1. `SandboxProvider.stop(handle)` — terminate the container ([`09`](./09-sandbox-providers.md) §3).
  2. Revoke `run_*` token (mark in `signed_contracts.revoked_at` — [`03`](./03-run-contract.md) §4).
  3. Expire `ghs_*` installation token where GitHub allows ([`05`](./05-github-integration.md) §3).
  4. Revoke `model_proxy_*` token (proxy denylist — [`03`](./03-run-contract.md) §3).
  5. State transition `running → cancelling → destroyed` ([`10`](./10-durable-queues.md) §2).
  6. Write an `audit_log` row (non-blocking — failures swallowed per repo convention).
  7. Close the event stream cleanly; emit a final `run.completed { result: "cancelled" }`.
- **Idempotency:** a second `POST /cancel` with the same `Idempotency-Key` returns the original result without re-running the cascade.

## Failure-mode branches off the happy path

The walkthrough above is the happy path. Each branch is owned by a slice:

| Branch | Where it's handled |
|---|---|
| Sandbox never bootstraps (`connecting_timeout` fires) | [`10`](./10-durable-queues.md) §4 |
| Heartbeat goes stale mid-run | [`10`](./10-durable-queues.md) §4 |
| Run exceeds 5min budget (`exec_timeout`) | [`10`](./10-durable-queues.md) §4 |
| Controller crashes mid-run | sequence cursor resume — [`10`](./10-durable-queues.md) §4 |
| `approval.required` event — run pauses | [`10`](./10-durable-queues.md) §4, [`08`](./08-agent-runtime.md) §4 |
| Eval returns `needs_revision` | grader injects feedback → rerun — [`12`](./12-evals.md) §3 |
| GitHub token expires mid-run | re-mint on next `ghs_*` call — [`05`](./05-github-integration.md) §3 |
| Cross-tenant read attempt | tripwire 404 — [`16`](./16-test-harness.md) §3 |
| Secret value appears in event payload | redaction pipeline scrubs — [`06`](./06-secrets-service.md) §4, [`11`](./11-event-stream.md) §4 |

## How to exercise this in tests

The test harness ([`16`](./16-test-harness.md)) runs this exact path against `MockSandboxProvider`, `MockGitHub`, and `MockModelProxy`, with scripted `AgentEvent` scenarios (`fixTests`, `addFeature`, `openPr`, `needsApproval`, `permissionDenied`). The auth fixtures (`signup_cookie`, `api_key_with_scopes`) let each test start mid-flow. Cross-tenant tripwires and redaction tests verify the isolation invariants.
