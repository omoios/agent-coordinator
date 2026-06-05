# Current Architecture — `agent-coordinator` (as built)

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

> Read-only review. Branch `docs/architecture-review-complete-pack`. Every claim below was re-verified against the code; file:line citations are load-bearing.

> **⟦Refreshed 2026-06-02⟧** Re-verified against current code. The paragraphs and the "solid vs missing" list below are corrected inline with ⟦2026-06-02⟧ markers; the original snapshot is in git history (branch `docs/architecture-review-complete-pack`). **The Mermaid diagram below reflects the ORIGINAL snapshot** (direct-BYOK / no-gateway / no-org-gate) and is retained for provenance — see the markers and `final-report.md` for the current wiring.

## One-paragraph picture

`agent-coordinator` is a **single Cloudflare Worker control plane** (Hono, one entry `src/index.ts`) plus a **Modal-only data plane** (`packages/modal-infra/`). It authenticates users/keys (Better Auth), resolves every request to a `(userId, organizationId)` tuple through one fail-closed resolver, and routes each session to a **per-session Durable Object** (`SessionDO`, `src/do/session-do.ts`) whose ID is `${organizationId}:${sessionId}` — giving tenant isolation by construction. The DO owns a **private SQLite** (the authoritative session/message/event/artifact store), a FIFO message queue, a hibernation-safe WebSocket hub, and alarm watchdogs. To run an agent it decrypts the tenant's secrets, mints a GitHub App installation token, generates an opaque per-spawn token, and POSTs a Modal-shaped config to `api_create_sandbox` over HMAC. The sandbox runs OpenCode + a Python bridge (`packages/sandbox-runtime/`) that dials back over WSS and streams events. Two UIs sit on top: a polished mock-first chat (`packages/chat`) and a thin operator SPA wired to the live SDK (`packages/web`), both via a typed SDK (`packages/sdk`).

## Components and how they connect

### Control plane — Cloudflare Worker (`src/index.ts`)
The only Hono app. All routes live under one `/api/*` surface gated by one `requireAuth` helper. Auth precedence inside `requireAuth`: `x-api-key` (Better Auth `apiKey` plugin, `referenceId`=userId, `metadata.organizationId` selects the org) → `Authorization: Bearer` (direct `session.token` lookup) → cookie session. Tenant resolution is centralized in `resolveContext` (`src/lib/resolve-context.ts:10`), used at `src/index.ts:195,238,559`; it fail-closes on an invalid `activeOrganizationId` and auto-creates a personal workspace for membership-less users.

DO routing (`src/index.ts:352`): a real session resolves to DO ID `${sessionRow.organizationId}:${sessionId}`; sandbox-only handshakes use `sandbox:${id}`. The WS upgrade route runs auth **inline** (`src/index.ts:456-583`) rather than via `requireAuth`, duplicating the api-key org-recheck logic.

### Per-session Durable Object — `SessionDO` (`src/do/session-do.ts`)
One DO per session, hibernates when idle. Private SQLite recreated idempotently each constructor: `session` (the authoritative run row — repo, branch, base/current SHA, model, status, total_cost, lineage — `:75`), `participants` (`:103`), `messages` (FIFO queue + chat content, pruned to MAX_MESSAGES, `:119`), `events` (append-only run log, no `DELETE` anywhere, `:137`), `artifacts` (URL string + metadata, `:147`), `sandbox_state` (modal/snapshot ids, `auth_token_hash`, heartbeat, cost, `:157`), `ws_client_mapping` (`:181`). The FIFO dispatcher `processMessageQueue` short-circuits if any message is processing or no sandbox is connected. Critical events (`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`) get an `ackId` and are re-sent on reconnect until ACKed. Test-only debug actions (`__init`, `__trigger_alarm`, `__set_processing_time`) are gated before the action switch by `isProductionBlockedDebugAction` (`src/do/session-do.ts:699`).

### Persistence — D1 (Drizzle) + per-DO SQLite
D1 holds org-scoped app tables (`src/db/app-schema.ts`): `session_index` (pointer, `:5`), `audit_log` (`:28`), `tenant_secret` (encrypted secrets, `:51`), `provider_usage` (`:94`), plus `github_installation`/`installation_repository` (`drizzle/0009`) and `environment_profile*` (`drizzle/0011`) and the generated Better Auth tables. ⟦2026-06-02⟧ **PostgreSQL now exists** (Hyperdrive→Neon in prod, pg0 in dev — `wrangler.jsonc:23`, `src/db/pg/{schema,client}.ts`) and is the **authoritative run store**: `agent_runs` + `agent_run_events` (append-only) + `agent_run_approvals`, flushed from the DO on terminal transitions (`session-do.ts:1037`) and queryable at `GET /api/runs` (`index.ts:933`). The per-DO SQLite remains the live working set; the run/event authoritative layer is now in Postgres, not the DO.

### Secrets / crypto — `src/lib/{secret-repo.ts, crypto.ts}`
Per-tenant AES-GCM-256 keys derived `HMAC-SHA256(masterKey, "tenant-secret-key:"+org_id)` (HKDF-Expand style), random 96-bit IV, tag stored separately, `ENCRYPTION_KEY_PREVIOUS` rotation fallback. Two tenants cannot decrypt each other's data. Encrypted values live in D1 `tenant_secret` (org+key unique, optional repo scope). At spawn, secrets are decrypted and injected into the sandbox env via `buildSandboxEnvVars`, with `RESERVED_SYSTEM_KEYS` ensuring system vars (`SANDBOX_ID`, `CONTROL_PLANE_URL`, `SANDBOX_AUTH_TOKEN`, `REPO_OWNER`, `REPO_NAME`, `PYTHONUNBUFFERED`) override user secrets.

### Model access — gateway + run-scoped virtual keys ⟦2026-06-02⟧
A neutral `ModelGateway` (LiteLLM + Bifrost adapters, `src/lib/model-gateway/`) is wired into spawn: `selectModelGateway` mints a per-run virtual key and injects `OPENAI_BASE_URL`+`OPENAI_API_KEY` (`src/do/session-do.ts:1764-1784`), revoked on stop/delete (`revokeModelKey`, `:2267`). Raw BYOK provider keys are **still injected by default** — stripping is behind `LITELLM_STRIP_BYOK` (off by default, `:1777`), a deliberate v1 pass-through choice. Model routes live in `infra/litellm/*`. `provider_usage` is the cost metering.

### Data plane — Modal only (`packages/modal-infra/`)
`SessionDO.doSpawn` (`src/do/session-do.ts:1385`) builds a Modal-shaped snake_case `createConfig` (`:1511-1524`) and calls `callModalCreateSandbox` → Modal `api_create_sandbox` over HMAC `Bearer <ts>.<hmac>`. There is **no provider-adapter interface and no Agent Controller service**; Modal is hardwired. The config pushed to the sandbox is `session_id/sandbox_id/repo/branch/control_plane_url/sandbox_auth_token/provider/model/user_env_vars/clone_token` — **not a signed AgentRunContract** (no `tenant_id`/`workspace_id`/`run_id`/`policy`/`observability`/`callbacks`). The credential is an opaque `randomUUID()+randomUUID()` token (`:1395`) stored as a SHA-256 hash; it has no TTL and is rotated only on the next spawn. Modal-side `api_warm/api_snapshot/api_restore` exist but the control plane never calls them; snapshots are delegated via a WS message on inactivity and never used to restore.

### In-sandbox runtime — `packages/sandbox-runtime/`
Supervisor entrypoint + `bridge.py` dial back over WSS with `Authorization: Bearer <token>` + `X-Sandbox-ID`. Streams `token/reasoning/tool_call/step_finish` plus the critical ackable events. Reads only operational env + the opaque token; makes **no tenant/authorization decisions** and does not mint GitHub tokens in the hot path (clone uses the pushed `VCS_CLONE_TOKEN`). Tracing is custom `trace_id` correlation, not OTel. The GitHub App private key can mint tokens Modal-side as a fallback (one trust boundary below control-plane-only minting).

### Auth & identity — `src/lib/auth.ts`
Better Auth with cookie/Bearer/`x-api-key`. ⟦2026-06-02⟧ The `apiKey` plugin rate limit is **enabled** (`auth.ts:80`, 60s/1000). API keys **carry enforced scopes** (12 scopes, `require-scope.ts:23`, gating 20+ routes) stored in Better Auth permissions; `null` permissions grandfather full access. Self-mint (`POST /api/me/api-key`, `src/index.ts`) now defaults to a **90-day expiry** (max 365). Repo/environment *restrictions* and per-run budgets on the key itself are still not enforced.

### UI & SDK
`packages/chat` — Void+React+assistant-ui, polished surface, **mock by default** (`src/lib/config.ts`). `packages/web` — TanStack-Router SPA wired to the real SDK; ⟦2026-06-02⟧ routes now include `/runs`, `/runs/$runId`, `/environments` in addition to `/settings`, `/`, `/new`, `/sessions/$id`, `/secrets`. `packages/sdk` — typed client whose object model is ⟦2026-06-02⟧ **sessions + secrets + auth + runs + environments + files** (`src/client.ts`); still no eval/approval-as-SDK/PR-diff/model-route/webhook/billing types.

## Runtime / data-flow diagram (the real system)

```mermaid
flowchart TB
  subgraph Client
    chat["packages/chat (mock-first)"]
    web["packages/web (live SPA)"]
    sdk["packages/sdk (sessions/secrets/auth)"]
  end
  chat --> sdk
  web --> sdk

  subgraph CF["Cloudflare Worker — control plane (src/index.ts)"]
    auth["requireAuth: x-api-key / Bearer / cookie (auth.ts)"]
    resolve["resolveContext — single fail-closed org resolver"]
    route["DO router: id = orgId:sessionId"]
    auth --> resolve --> route
  end
  sdk -->|"/api/* + x-api-key"| auth

  subgraph DO["SessionDO (per session) — src/do/session-do.ts"]
    sqlite[("private SQLite: session, messages, events(append-only), artifacts(url), sandbox_state")]
    queue["FIFO message queue"]
    wshub["hibernation-safe WS hub + alarms"]
    spawn["doSpawn: opaque token + GitHub install token + decrypt BYOK -> env"]
  end
  route --> wshub
  route --> queue

  subgraph D1["D1 (Drizzle) — app metadata"]
    si["session_index (pointer)"]
    al["audit_log (create/delete only)"]
    ts["tenant_secret (per-tenant AES-GCM)"]
    pu["provider_usage (cost)"]
    ba["Better Auth: user/org/member/apikey"]
  end
  resolve --> ba
  route --> si
  spawn --> ts
  DO --> pu
  DO --> al

  gh["github-token-resolver.ts (App install token, cache key = owner/repo, NO org check)"]
  spawn --> gh

  subgraph Modal["Modal data plane — packages/modal-infra"]
    create["api_create_sandbox (HMAC)"]
    sbx["untrusted sandbox: OpenCode + bridge.py"]
    create --> sbx
  end
  spawn -->|"createConfig (env: BYOK keys, clone_token, opaque token) — NOT a signed contract"| create
  sbx -->|"WSS: token/tool/step + ackable critical events"| wshub

  classDef missing fill:#fdd,stroke:#c00;
  classDef ok fill:#dfd,stroke:#0a0;
  class resolve,route,sqlite,ts ok;
  class gh,spawn missing;
```

## What is solid vs what is missing (at a glance)
- **Solid:** tenant isolation by DO ID, single fail-closed resolver, per-tenant AES-GCM, HMAC to Modal, RESERVED_SYSTEM_KEYS, ackable event resend, customer key never entering the sandbox. ⟦2026-06-02⟧ **Now also built:** PostgreSQL authoritative run store; model gateway + run-scoped virtual keys (+ revoke on teardown); API-key scopes + rate limit + mandatory expiry; GitHub org→repo entitlement (shadow default); teams/RBAC; all 5 product pages; run approvals.
- **Still missing/divergent ⟦2026-06-02⟧:** signed AgentRunContract (schema only, not wired); SandboxProvider adapter + Agent Controller (Modal hardwired); environment profiles consumed *in a run* (stored only); ordered run-creation safety gate; evals/quality-gates; memory/policy/skill model; OTel export; outbound tenant webhooks; per-key (vs per-session) billing. Deliberate: raw-BYOK-by-default, Modal-only. Open security loose ends: negative prod gate (`debug-action-gate.ts:14`), secret-CREATE not audited.
