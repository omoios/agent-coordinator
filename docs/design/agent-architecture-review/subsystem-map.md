# Subsystem Map — current vs intended

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

Maturity legend: **solid** (production-grade, matches pack intent) · **partial** (works but materially incomplete vs pack) · **thin** (minimal/edge-only) · **absent** (not built).

> **⟦Refreshed 2026-06-02⟧** Re-verified against current code. The maturity table below is the **original audit**; the rows that changed are corrected here and this banner is **authoritative** on conflict. The Mermaid "real wiring" diagram further down reflects the **original snapshot** (direct-BYOK / no-gateway / no-org-gate) — retained for provenance; see `final-report.md` for current wiring.
>
> | Subsystem | Maturity now | What changed |
> |---|---|---|
> | Auth / identity | solid (authn) / **partial (authz)** | scopes enforced (`require-scope.ts:23`), rate limit **on** (`auth.ts:80`); repo/env restrictions still pending |
> | API surface | partial | added `/api/runs*` + `/api/environments`; webhooks + 3-tier split still absent |
> | Persistence / data | **solid (runs) / partial (split)** | PostgreSQL run store now authoritative (`src/db/pg/`); secrets/installations/env still D1 |
> | Per-session DO | solid (actor) / **resolved (durability)** | flushes runs+events to Postgres on terminal transitions (`session-do.ts:1037`) |
> | Model access | **partial → mostly** | gateway + run-scoped virtual keys wired (`model-gateway/`, `session-do.ts:1764`), revoked on teardown; raw-BYOK still default by choice |
> | Sandbox / data plane | partial / divergent (unchanged) | Modal still hardwired, no signed contract; model-key revoke added |
> | GitHub integration | **resolved (shadow default)** | org→repo entitlement + installation-scoped cache (`repo-entitlement.ts`, `github-token-resolver.ts:151`) |
> | Observability / audit | thin → **partial** | audit now covers secret update/delete + entitlement; still no OTel export; secret-create + lifecycle unaudited |
> | UI | **5 of 5 pages routed** | init / chat / run-history / diff-PR(+approval, diff viewer placeholder) / environments |
> | SDK | partial | now sessions + secrets + auth + **runs + environments + files**; eval/webhook/PR-diff/model-route/billing still missing |
> | Teams / RBAC | **solid (new, bonus)** | `permissions.ts`, `resolve-context.ts`, `drizzle/0010,0012` |

| Subsystem | Purpose (as built) | Key files | Maturity | Maps to pack subsystem / gap |
|---|---|---|---|---|
| Auth / identity | Better Auth cookie/Bearer/x-api-key; one `requireAuth` precedence chain | `src/lib/auth.ts`, `src/index.ts:119-253` | solid (authn) / thin (authz) | Pack 03/permission-model layers 4-9 (scopes, restrictions, limits) absent; `rateLimit:{enabled:false}` (`auth.ts:61`) |
| Tenant resolution | Single fail-closed org resolver; DO ID = `orgId:sessionId` isolation by construction | `src/lib/resolve-context.ts:10`, `src/index.ts:352,640` | solid | Matches reference-architecture "control plane resolves tenant" |
| API surface | One `/api/*` Hono surface (sessions/secrets/audit/me) behind one helper | `src/index.ts:97-1173` | partial | Pack 11 wants 3 tiers (Public `/v1/*`, Internal `/internal/runs/*`, Admin) + webhooks — all absent |
| Persistence / D1 | 4 app tables + Better Auth tables; D1 is the app metadata store | `src/db/{schema,app-schema,auth-schema}.ts`, `drizzle/0000-0008` | partial / divergent | Pack mandates Postgres (authoritative) + D1 (chat-only); no Postgres; boundary inverted |
| Per-session DO | Authoritative session/event store, FIFO queue, WS hub, alarms | `src/do/session-do.ts` | solid (as an actor) / divergent (as the metadata store) | Holds data the pack expects in Postgres `agent_runs`/`agent_run_events`; ephemeral, per-actor, not cross-queryable |
| Secrets / crypto | Per-tenant AES-GCM via HKDF(ENCRYPTION_KEY, org_id); D1 `tenant_secret` | `src/lib/crypto.ts`, `src/lib/secret-repo.ts`, `src/db/app-schema.ts:51` | solid (crypto) / divergent (model) | Pack wants secret_metadata/versions/access_policies + vault; single ciphertext table, no versions/policies |
| Model access | Direct BYOK keys injected to sandbox env; `provider_usage` cost | `src/do/session-do.ts:1496,1521`, `app-schema.ts:94` | thin / divergent | Pack mandates LiteLLM gateway + short-lived virtual keys + model_routes — entirely absent |
| Sandbox / data plane | Modal-only; DO calls Modal endpoints by name; config pushed as env | `src/do/session-do.ts:1385-1677`, `src/lib/modal.ts`, `packages/modal-infra/` | partial / divergent | No SandboxProvider adapter, no Agent Controller, no signed AgentRunContract; warm/snapshot/restore unwired |
| In-sandbox runtime / bridge | Supervisor + WSS bridge; OpenCode; ackable event stream | `packages/sandbox-runtime/` (`bridge.py`, `entrypoint.py`) | solid (event stream) / partial (commands/lifecycle) | Command channel strong; missing approve/reject/request_changes/run_command, lifecycle states, OTel |
| GitHub integration | Short-lived App installation tokens for clone/push | `src/lib/github-token-resolver.ts`, `src/do/session-do.ts:1419-1438` | partial / divergent | Minted per (owner,repo) with NO org entitlement check + module-global cache key — cross-tenant risk |
| Observability / audit | Custom `trace_id` correlation; D1 `audit_log` | `src/lib/{correlation,logger,audit}.ts`, `app-schema.ts:28` | thin | OTel absent; audit covers only session.create/delete (`index.ts:668,739`); `AuditActions.*` defined but unused |
| UI | Mock-first chat (`packages/chat`) + live operator SPA (`packages/web`) | `packages/chat/src/components/thread.tsx`, `packages/web/src/router.tsx` | partial | 1 of 5 pack pages (Chat Workspace, incomplete); Init/Diff-PR/Agent-Rules/Run-History absent |
| SDK | Typed client: sessions + secrets + auth | `packages/sdk/src/client.ts:65-67` | partial | No run/eval/approval/PR/model-route/webhook/billing types |

## Component map (real wiring)

```mermaid
flowchart LR
  subgraph UI
    A[packages/chat - mock-first]
    B[packages/web - live]
    C[packages/sdk]
  end
  A --> C
  B --> C

  subgraph Worker[Control plane src/index.ts]
    D[requireAuth]
    E[resolveContext]
    F[DO router orgId:sessionId]
  end
  C --> D --> E --> F

  subgraph Stores
    G[(D1: session_index, audit_log, tenant_secret, provider_usage, BetterAuth)]
    H[(per-DO SQLite: session, messages, events, artifacts, sandbox_state)]
  end
  E --> G
  F --> SDO

  subgraph SDO[SessionDO]
    H
    I[FIFO queue]
    J[WS hub + alarms]
    K[doSpawn]
  end

  K --> L[github-token-resolver]
  K --> M[secret-repo + crypto -> BYOK env]
  K -->|HMAC createConfig| N[Modal api_create_sandbox]
  N --> O[sandbox: OpenCode + bridge.py]
  O -->|WSS events| J

  classDef gap fill:#fdd,stroke:#c00;
  class L,M,N gap;
```

Red = the seams where the build diverges most sharply from the pack (direct BYOK env injection, GitHub token with no org gate, Modal-hardwired spawn with no contract).
