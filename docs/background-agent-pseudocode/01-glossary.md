# 01 — Glossary & Cross-References

> Terms used across the pack, each with the file/section that defines or heavily uses it.

## A

**Actor** — the caller identity, one of `user | api_key | sandbox`. Resolved by `require_auth` ([`04`](./04-auth-and-api-keys.md) §3). Every request has exactly one.

**Agent** — the embedded coding loop running inside a sandbox; here it is an OpenAI tool-calling loop. Spec: [`08`](./08-agent-runtime.md).

**`AgentEvent`** — the unified event record: `{tenant_id, run_id, workspace_id, sequence, event_type, payload, source, timestamp, trace_id, span_id, redaction_status}`. Canonical shape: [`shared-contracts`](./00-architecture.md). Catalog: [`11`](./11-event-stream.md) §2.

**`agent_files`** — Postgres table backing the durable markdown layer (`/policies`, `/memories`, `/skills`, `/runs/*/summary.md`). Spec: [`13`](./13-storage-layer.md) §3.

**`AgentRunContract`** — the signed envelope the control plane hands a sandbox; pins `tenant_id`, `repo_id`, allowed paths/commands, model, git perms, evals. Canonical shape: [`shared-contracts`](./00-architecture.md). Signing/verification: [`03`](./03-run-contract.md).

**Approval gate** — a required human sign-off before sensitive actions (open ready PR, access prod secrets, destructive command). Table: `agent_run_approvals`. Spec: [`10`](./10-durable-queues.md) §4, [`14`](./14-api-routes.md).

**`ak_live_*`** — a platform API key (customer-issued). Hashed (argon2id), scoped, IP-pinnable, expiring, revocable. Distinct from BYOK provider keys and from `run_*` tokens. Spec: [`04`](./04-auth-and-api-keys.md).

## B

**Bootstrap endpoint** — `POST /internal/agent-runs/{id}/bootstrap`, authenticated with `RUN_TOKEN`. Returns the signed contract + short-lived `ghs_*` GitHub token + `model_proxy_*` token. Spec: [`03`](./03-run-contract.md) §3.

**BYOK** — Bring Your Own Key. Customer's `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / etc., stored as a secret and injected only at run bootstrap. Never passed to the browser. Spec: [`06`](./06-secrets-service.md).

## C

**Cancellation cascade** — on cancel: stop sandbox → revoke `run_*` → expire `ghs_*` → revoke `model_proxy_*` → mark run cancelled → write audit event → close stream cleanly. Order matters. Spec: [`10`](./10-durable-queues.md) §4.

**CompositeBackend** — the path-to-backend router that fronts the virtual filesystem: `/workspace` → sandbox fs, `/policies`+`/memories`+`/skills` → Postgres, `/artifacts` → object store, `/secrets` → vault (never read). Spec: [`13`](./13-storage-layer.md) §3.

**Confidence score** — 0–100 numeric verdict on an environment profile's reliability. Bands: 0–39 unusable, 40–59 partial, 60–74 read-only, 75–89 draft-PR-safe, 90–100 high. Spec: [`07`](./07-environment-profiles.md) §4.

## D

**Detective / Builder / Verifier** — the three Pi sessions that drive environment setup. Detective is read-only inspect; Builder runs bash with policy hooks + repairs; Verifier judges only. Spec: [`07`](./07-environment-profiles.md) §3.

**Dispatcher** — the loop that claims `queued` runs from the run queue via `SELECT FOR UPDATE SKIP LOCKED`, allocates a sandbox via the provider, and arms alarms. Spec: [`10`](./10-durable-queues.md) §3.

**Durable cue** — any artifact that survives a crash and tells the system what to do next: the run queue row, the alarm row, the ack-required event outbox row, the sequence cursor. The four together make the control plane crash-safe without distributed locks. Spec: [`10`](./10-durable-queues.md) §4.

## E

**Environment profile** — a reusable, validated, versioned setup recipe for a repo: base image, install/test/lint/build commands, required services, required secrets, generated files, network policy. Spec: [`07`](./07-environment-profiles.md).

**Eval** — a reusable grading rule: `rubric | command | diff_check | security_check | policy_check | human_approval`. Bound `always | before_pr | per-env | per-path-glob`. Spec: [`12`](./12-evals.md).

**EvalRun** — one execution of an eval against a target (task/diff/pr/transcript). Verdict: `satisfied | needs_revision | failed | grader_error | max_iterations_reached`. Spec: [`12`](./12-evals.md) §2.

## G

**`ghs_*`** — a short-lived GitHub App installation token (≤1h). TTL-cached with 5min margin. Always used for clone/push (never user OAuth). Spec: [`05`](./05-github-integration.md) §3.

## I

**Idempotency-Key** — request header; the platform stores `(tenant_id, idempotency_key) → response` and replays instead of re-executing. Mandatory on all state-changing writes. Spec: [`10`](./10-durable-queues.md) §3, [`14`](./14-api-routes.md).

## J

**JIT secret fetch** — plaintext secrets are decrypted only at sandbox bootstrap, never in the web request path, never in run events. See [`06`](./06-secrets-service.md) §4.

## M

**`model_proxy_*`** — short-lived token a sandbox presents to the platform's model proxy (`/internal/model/responses`). The proxy injects the real key (platform or BYOK). Means the sandbox never sees a long-lived LLM key. Spec: [`03`](./03-run-contract.md) §3, [`08`](./08-agent-runtime.md) §3.

## R

**`resolve_context`** — the **single** function in the codebase that decides the active `organization_id`. Valid `activeOrganizationId` or fail-closed; else earliest membership; no memberships → personal workspace auto-created. Spec: [`04`](./04-auth-and-api-keys.md) §3.

**Run lifecycle FSM** — `queued → allocating → booting → bootstrapping → running → (awaiting_approval) → completed | failed | timed_out → cancelling → destroyed`. Spec: [`10`](./10-durable-queues.md) §2.

**`run_*`** — a short-lived token minted per-run for the sandbox bootstrap fast-path. Scoped to one `run_id`, never org-wide. Spec: [`03`](./03-run-contract.md) §2.

**Run queue** — the Postgres table `run_queue` claimed via `SELECT FOR UPDATE SKIP LOCKED`. Single source of truth for pending and leased runs. Spec: [`10`](./10-durable-queues.md) §3.

## S

**Sandbox** — the disposable, per-run, single-tenant compute container that runs the agent. One repo checkout, one working branch, one tenant. Spec: [`08`](./08-agent-runtime.md), [`09`](./09-sandbox-providers.md).

**SandboxProvider** — the port: `create_run_sandbox | send_command | stream_events | stop | destroy | heartbeat`. Four adapters: Docker, Modal, Daytona, K8s. Spec: [`09`](./09-sandbox-providers.md) §3.

**Secret scope** — `org | team | repo | environment | run`. Resolution precedence: run > environment > repo > team > org. Inheritance is explicit, not automatic. Spec: [`06`](./06-secrets-service.md) §3.

**Sequence cursor** — per-run monotonic counter on every `AgentEvent`; `last_acked_seq` is the resume point after a controller crash. Spec: [`10`](./10-durable-queues.md) §4.

**SignedContract** — the HMAC-SHA256 envelope around an `AgentRunContract`. Re-verified inside the sandbox on every read. Spec: [`03`](./03-run-contract.md) §2-3.

## T

**Tenant** — the isolation root. Usually maps 1:1 to a GitHub organization or a user's personal workspace. Every row carries `tenant_id`.

**TenantContext** — the output of `resolve_context`: `{tenant_id, organization_id, actor, scopes}`. Passed to every handler via `current_tenant = Depends(...)`. Canonical shape: [`shared-contracts`](./00-architecture.md).

**Tool card** — a rich UI rendering of a tool/result event inside the chat thread (terminal, diff, subagent, eval, approval, PR, env-issue, secret-missing, model-usage). Contracts: [`15`](./15-ui-contracts.md) §2.

## V

**Virtual filesystem** — the path-namespaced view the agent sees (`/workspace`, `/policies`, `/memories`, `/skills`, `/runs`, `/artifacts`, `/secrets`). Backed by different stores via `CompositeBackend`. Spec: [`13`](./13-storage-layer.md).

## W

**Watchdog** — the alarm-driven scheduler that fires `exec_timeout | heartbeat_stale | connecting_timeout | inactivity`. Not a sleep loop. Spec: [`10`](./10-durable-queues.md) §3.

**Webhook** — outbound (platform → customer URL, HMAC-signed body) and inbound (GitHub → platform, `X-Hub-Signature-256` verified). Spec: [`11`](./11-event-stream.md) §5, [`05`](./05-github-integration.md) §4.

## Cross-reference table

| Term | Primary | Secondary |
|---|---|---|
| Actor | [`04`](./04-auth-and-api-keys.md) | all routers |
| AgentEvent | [`11`](./11-event-stream.md) | [`08`](./08-agent-runtime.md), [`10`](./10-durable-queues.md) |
| AgentRunContract | [`03`](./03-run-contract.md) | [`08`](./08-agent-runtime.md), [`09`](./09-sandbox-providers.md), [`10`](./10-durable-queues.md) |
| Approval gate | [`10`](./10-durable-queues.md) | [`14`](./14-api-routes.md) |
| Bootstrap endpoint | [`03`](./03-run-contract.md) | [`08`](./08-agent-runtime.md), [`14`](./14-api-routes.md) |
| BYOK secret | [`06`](./06-secrets-service.md) | [`03`](./03-run-contract.md) |
| Cancellation cascade | [`10`](./10-durable-queues.md) | [`03`](./03-run-contract.md) |
| Confidence score | [`07`](./07-environment-profiles.md) | [`15`](./15-ui-contracts.md) |
| Environment profile | [`07`](./07-environment-profiles.md) | [`14`](./14-api-routes.md) |
| Eval | [`12`](./12-evals.md) | [`11`](./11-event-stream.md), [`14`](./14-api-routes.md) |
| `ghs_*` token | [`05`](./05-github-integration.md) | [`03`](./03-run-contract.md) |
| Idempotency-Key | [`10`](./10-durable-queues.md) | [`14`](./14-api-routes.md) |
| Model proxy | [`03`](./03-run-contract.md) | [`08`](./08-agent-runtime.md) |
| `resolve_context` | [`04`](./04-auth-and-api-keys.md) | every router |
| Run queue | [`10`](./10-durable-queues.md) | [`14`](./14-api-routes.md) |
| SandboxProvider | [`09`](./09-sandbox-providers.md) | [`10`](./10-durable-queues.md) |
| Sequence cursor | [`10`](./10-durable-queues.md) | [`11`](./11-event-stream.md) |
| SignedContract | [`03`](./03-run-contract.md) | [`08`](./08-agent-runtime.md) |
| TenantContext | [`04`](./04-auth-and-api-keys.md) | every router |
| Virtual filesystem | [`13`](./13-storage-layer.md) | [`08`](./08-agent-runtime.md) |
| Watchdog alarm | [`10`](./10-durable-queues.md) | [`09`](./09-sandbox-providers.md) |
