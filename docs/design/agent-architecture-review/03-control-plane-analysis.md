# Control Plane Analysis (Agent B)

Maps the architecture pack's control-plane responsibilities (`02-multi-tenant-control-plane.md`) onto the implementation, answering the orientation questions.

## What owns orchestration?
Two layers split orchestration:

1. **The Worker (`src/index.ts`)** is the only HTTP entry (`export default app`, `index.ts:1175`). It authenticates, resolves the tenant, and **routes** to the correct `SessionDO` by ID. It does not run agents; it is a thin auth + routing + CRUD plane over D1.
2. **The `SessionDO` (`src/do/session-do.ts`, ~2180 lines)** is the per-session actor that owns the real orchestration: the FIFO message queue, the sandbox spawn call to Modal, the WebSocket hub (clients + one sandbox), alarm-driven watchdogs, event persistence, and cost accounting.

There is **no separate Run Orchestrator / Policy Engine / Environment Resolver** as the pack's high-level shape implies (`02-...md` §High-level shape). Those responsibilities are either collapsed into the DO (queue + spawn) or simply absent (policy, environment, evals).

```mermaid
sequenceDiagram
  participant Client
  participant Worker as Worker (index.ts)
  participant D1
  participant DO as SessionDO
  participant Modal
  participant Sandbox
  Client->>Worker: POST /api/sessions (Bearer/x-api-key/cookie)
  Worker->>Worker: requireAuth -> resolveContext (orgId)
  Worker->>D1: INSERT session_index (org-scoped)
  Worker->>DO: POST /init (seed repo/model)
  Client->>Worker: POST /api/sessions/:id/start
  Worker->>DO: POST /start
  DO->>DO: spawnSandbox (mint token, fetch secrets, GH token)
  DO->>Modal: api_create_sandbox (HMAC)
  Sandbox-->>Worker: GET /api/sessions/:id/ws (X-Sandbox-ID)
  Worker->>DO: forward raw WS upgrade
  DO->>DO: sha256(token) == auth_token_hash ?
  Sandbox-->>DO: stream events (execution_complete, …)
  DO->>DO: persistEvent + broadcastToClients
```

## Where are runs created?
There is no `agent_runs` table; a "run" is a session + queued message:

- **Session row** created in `POST /api/sessions` → `createSessionRepo.create` (`index.ts:596-685`, `src/lib/session-repo.ts:20-32`), then the DO is seeded via `POST /init` → `handleSessionInit` (`session-do.ts:1979-2032`, `INSERT OR REPLACE` into the DO's private `session` table).
- **Sandbox launch** is triggered by `POST /api/sessions/:id/start` → DO `handleStart` (`session-do.ts:2126-2151`), which fire-and-forgets `spawnSandbox` (`:1369-1583`). Also triggerable by a sandbox `start` WS event (`:414`).
- **Work unit** = a row in the DO's `messages` table (`createMessage`, `session-do.ts:915-964`), dispatched FIFO by `processMessageQueue` (`:1014-1044`), single in-flight (`status='processing'`).

## Where is authorization checked?
- **`requireAuth` (`index.ts:119-253`)** is the gate for all `/api/*` CRUD routes. Precedence: x-api-key → Bearer (direct `session.token` lookup) → cookie. It resolves org via `resolveContext` and stores `userId`/`organizationId` on the Hono context.
- **`resolveContext` (`src/lib/resolve-context.ts`)** is the single org-decision point — fail-closed if `activeOrganizationId` is invalid (`:48-56`).
- **Defense-in-depth org match** in `resolveSessionAndDo` (`index.ts:344-348`) and in the inline WS auth (`index.ts:574-578`): the authenticated org must equal the session's org, else 404.
- **DO-internal sandbox auth**: token-hash comparison (`session-do.ts:265-280`), not the Worker.
- **Role checks are minimal**: only `GET /api/audit` enforces `member.role === 'owner'` (`index.ts:761-769`). Everything else is org-membership-only.

## Where are events stored and streamed?
- **Stored** in the DO's private SQLite `events` table (`session-do.ts:137-144`) via `persistEvent` (`:575-587`). The table has only `id/type/data/message_id/created_at` — **no tenant_id, run_id, or sequence number** (a gap vs `03-agent-runtime-and-providers.md` §Event model).
- **Streamed** to connected browser clients by `broadcastToClients` (`session-do.ts:1171-1181`), which fans out to all `client`-tagged WebSockets in that DO. Because the DO is org+session scoped, this is tenant-safe, but there is **no per-user filtering within a session** (any participant socket in the session sees everything). Critical events (`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`) get an `ackId` and are re-sent until acked (`session-do.ts:309-315`).
- Replay/REST access via `GET /api/sessions/:id/messages/:messageId/events` (`index.ts:384-392`).

## Where is GitHub access handled?
`src/lib/github-token-resolver.ts` mints **GitHub App installation tokens** (JWT → installation token, TTL-cached with a 5-min safety margin). It is invoked only inside `spawnSandbox` (`session-do.ts:1419-1438`) using `session.repo_owner`/`repo_name`. The token is passed to Modal as `clone_token` (`:1523`). Per the rules, user OAuth tokens are never used for git. **However, access is resolved by repo identity alone — there is no tenant→installation binding** (see `05-tenancy-and-auth-analysis.md`).

## Is there a clear control-plane vs sandbox-runtime separation?
Yes, structurally:
- The **control plane** (Worker + DO) owns auth, tenancy, secrets, the queue, event persistence, and the spawn decision.
- The **sandbox runtime** (`packages/sandbox-runtime/`) is outbound-only: it dials back over WSS, authenticates with the opaque token, and streams events (matching `03-...md` §Secure messaging).

But the separation is **weaker than the pack intends**: the sandbox does not receive a *signed run contract* with policy/environment/eval scoping — it receives repo/model/secret env vars plus a bare token. The pack's principle that "the sandbox is not trusted to decide what it is allowed to do … it receives a narrow run contract" (`02-...md` intro) is only partially honored: the sandbox can't choose its tenant (good), but the run it gets is unconstrained by policy/approval gates (those don't exist yet).

## Notable dead/unwired control-plane code
- **Cron is dead**: `handleRepoImageCron` exists (`src/cron/repo-image-build.ts:48`) but `index.ts` exports only `app` (`:1175`) — no `scheduled` handler, despite a wrangler trigger.
- **`mcp-config.ts` is unwired**: zero importers in `src/`.
- **No `SandboxProvider` interface** (`03-...md` §Provider abstraction): Modal is called directly from the DO; Docker/Daytona/K8s are not abstracted.
