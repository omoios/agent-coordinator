# Domain Model — Control Plane, Tenancy & Auth (Agent B)

This document maps each domain concept from the architecture pack (`00-executive-summary.md` §Key abstractions; `02-multi-tenant-control-plane.md` §Core data objects) to what is actually implemented in `agent-coordinator`, with evidence.

Status legend: **Exists clearly** / **Exists partially** / **Implied but missing** / **Not present**.

## Summary table

| Concept | Status | Backing store | Evidence |
|---|---|---|---|
| Tenant | Exists clearly (as Better Auth `organization`) | D1 `organization` | `src/db/auth-schema.ts:137-148`; resolver `src/lib/resolve-context.ts` |
| User | Exists clearly | D1 `user` | `src/db/auth-schema.ts:10-29` |
| Membership (User↔Tenant) | Exists clearly | D1 `member` | `src/db/auth-schema.ts:150-167` |
| Team | Not present (disabled) | — | `src/lib/auth.ts:40` `teams:{enabled:false}` |
| API key | Exists partially (no scopes) | D1 `apikey` | `src/db/auth-schema.ts:102-135`; `src/lib/auth.ts:59-62` |
| GitHub installation | Implied but missing (no model) | none (resolved by owner/repo) | `src/lib/github-token-resolver.ts:166-281` |
| Repository | Exists partially (free-text owner/name) | DO `session.repo_owner/repo_name` | `src/do/session-do.ts:75-100`, `:1429-1431` |
| Repository permission | Not present | — | no table; no ownership check |
| Environment / EnvironmentProfile | Not present | — | no table |
| Secret | Exists clearly (per-tenant AES-GCM) | D1 `tenant_secret` | `src/db/app-schema.ts:51-92`; `src/lib/crypto.ts:99-120` |
| Secret version | Not present (key-version only) | `tenant_secret.key_version` | `src/db/app-schema.ts:60` (rotation, not history) |
| Preference / PreferenceProfile | Not present | — | no table; pack §Preferences unimplemented |
| Policy / PolicyFile | Not present | — | no table; no allowedPaths/networkPolicy |
| Skill | Not present | — | no table/storage |
| Eval / EvalDefinition | Not present | — | no table; `smoke_test` event is the only check |
| Agent run | Exists partially (= SessionDO + message) | D1 `session_index` + DO `session`/`messages` | `src/db/app-schema.ts:5-26`; `src/do/session-do.ts:118-134` |
| Agent event | Exists partially (no tenant/run/seq) | DO private SQLite `events` | `src/do/session-do.ts:137-144`, `:575-587` |
| Artifact | Exists partially (table only, thin) | DO private SQLite `artifacts` | `src/do/session-do.ts:146-154` |
| Approval / approval gate | Not present | — | pack §Approvals unimplemented |
| Audit log | Exists clearly | D1 `audit_log` | `src/db/app-schema.ts:28-49`; `src/lib/audit.ts` |
| Billing / usage | Exists partially | D1 `provider_usage` | `src/db/app-schema.ts:94-115`; `src/do/session-do.ts:827-860` |
| Memory | Not present | — | no agent-memory store |
| AgentRunContract | Implied but missing | — | only an opaque random token + repo/model env; no signed contract |
| SandboxProvider abstraction | Not present (Modal hard-wired) | — | `src/do/session-do.ts:1526` direct Modal call |

## Per-concept detail

### Tenant — Exists clearly
The tenant is the Better Auth **organization**. Everything user-facing is scoped to a `(userId, organizationId)` tuple resolved once by `resolveContext` (`src/lib/resolve-context.ts:10-65`). Every app table carries an `organization_id` FK with `onDelete: cascade`. New users get an auto-created "Personal Workspace" org — **in two places**: the Better Auth `databaseHooks.user.create.after` hook (`src/lib/auth.ts:82-110`) and, as a fallback, inside `resolveContext` when a user has zero memberships (`resolve-context.ts:23-44`). This duplication is a latent inconsistency (different name/slug/metadata paths).

### User / Membership — Exists clearly
`user` (`auth-schema.ts:10-29`) and `member` (`:150-167`, `role` default `member`). Invitations flow through `invitation` (`:169-191`) and the custom `GET /accept-invitation/:id` handler (`src/index.ts:921-1112`).

### Team — Not present
The organization plugin is configured with `teams: { enabled: false }` (`src/lib/auth.ts:40`). No `team` / `team_membership` tables exist. The pack treats teams as a post-v1 addition (`02-...md` §Minimal v1), so this is aligned with intent — but team-scoped preferences/policies (pack §Preferences resolution order) are therefore unreachable.

### API key — Exists partially
Backed by the Better Auth `apikey` table (`auth-schema.ts:102-135`). Keys carry `referenceId` (= userId) and JSON `metadata.organizationId` to target an org; membership is re-verified on every request (`src/index.ts:158-173`). Self-mint endpoint at `POST /api/me/api-key` (`index.ts:269-317`). **Missing vs pack §API keys:** no scopes (`agents:runs:create`, `repos:read`, …), no allowed-repos / allowed-environments / IP-allowlist, no `created_by` attribution surfaced, and rate limiting is explicitly **disabled** (`auth.ts:61`). The `apikey.permissions` column exists but is never read by `requireAuth`.

### GitHub installation — Implied but missing (model), present as a token mechanism
There is **no `github_installations` table** and no binding of an installation to a tenant. `resolveInstallationToken` (`src/lib/github-token-resolver.ts:166-281`) is keyed purely on `(owner, repo)`; when no `installationId` is supplied it looks the installation up *by repository* (`:229`) and mints a `contents:write` + `pull_requests:write` token. The token cache key is the global `${owner}/${repo}` (`:147-149`). See `05-tenancy-and-auth-analysis.md` for the cross-tenant risk this creates.

### Repository / Repository permission — Exists partially / Not present
A "repository" is just two free-text columns on the DO `session` row (`repo_owner`, `repo_name`; a `repo_id` column exists but is unused — `session-do.ts:75-100`) and on `tenant_secret` for repo-scoped secrets. There is no `repositories` table, no validation that the tenant owns/connected the repo, and no `repository_permissions`. `POST /api/sessions` only checks that owner+name are supplied together (`index.ts:622-626`).

### Environment / Policy / Preference / Skill / Eval — Not present
None of `environment_profiles`, `policies`, `preferences`, `skills`, or `eval_definitions` exist as tables or runtime structures. The run contract the pack describes (`02-...md` §Run contract: `policy.allowedPaths/networkPolicy/maxRuntimeSeconds/requireApprovalFor`, `preferences`, `evals`, `environmentProfileVersion`) has **no counterpart**. The only "check" is an on-demand `smoke_test` event (`src/lib/audit.ts:30`; DO `handleSmokeTest`). `mcp-config.ts` validates MCP server configs but has **zero importers** (validated-but-unwired).

### Secret / Secret version — Exists clearly / partial
`tenant_secret` (`app-schema.ts:51-92`) with per-tenant AES-GCM (HKDF over `organization_id`, `crypto.ts:99-120`), org-level and repo-scoped rows, and `excluded_repos`. `key_version`/`key_id` support **rotation** (`crypto.ts:8-12`) but there is no version *history* table (`secret_versions` in the pack is absent). This is one of the most complete pieces relative to the pack.

### Agent run / Agent event / Artifact — Exists partially
The pack's `agent_runs` / `agent_run_events` / `agent_artifacts` are realized as: a D1 `session_index` row (`app-schema.ts:5-26`), a per-session `SessionDO` whose private SQLite holds `session`, `messages` (the FIFO queue, the closest thing to a run unit — `session-do.ts:118-134`), `events` (`:137-144`), and `artifacts` (`:146-154`). **Events lack `tenant_id`, `run_id`, and a sequence number** (pack §Event model: "Every event should include tenant/run/sequence metadata when stored"). Tenant is implied by DO identity; ordering is by `created_at` only.

### Approval — Not present
No approval gates (pack §Approvals: open-ready-PR / production-secret / destructive-command). No `agent_run_approvals` table, no `approval.required` event handling.

### Audit log / Billing — Exists clearly / partially
`audit_log` (`app-schema.ts:28-49`) with a rich action vocabulary (`src/lib/audit.ts:15-32`); writes are non-blocking (`audit.ts:51-58`). `provider_usage` (`app-schema.ts:94-115`) records per-message cost/token spend, populated from `step_finish` events (`session-do.ts:827-860`). Both org-attributed, satisfying pack §Billing isolation.

### Memory / SandboxProvider / AgentRunContract — Not present / Implied
No agent-memory store. No `SandboxProvider` interface — Modal is called directly inside the DO (`session-do.ts:1526`). No signed run contract; the sandbox is bootstrapped with a random opaque token (sha256-compared) plus repo/model/secret env vars (`session-do.ts:1448-1524`).

## Domain-model gap diagram

```mermaid
graph LR
  subgraph Implemented["Implemented (D1 + DO SQLite)"]
    ORG[organization = Tenant]
    USER[user]
    MEM[member]
    APIK[apikey]
    SI[session_index]
    TS[tenant_secret]
    AL[audit_log]
    PU[provider_usage]
    DOSQL[(DO SQLite: session, messages, events, artifacts, sandbox_state)]
  end
  subgraph Missing["In pack, NOT implemented"]
    TEAM[teams]
    GHI[github_installations]
    REPO[repositories]
    ENV[environment_profiles]
    POL[policies]
    PREF[preferences]
    SKILL[skills]
    EVAL[eval_definitions]
    APPR[approvals]
    RC[AgentRunContract]
    SP[SandboxProvider abstraction]
    MEMORY[agent memory]
  end
  ORG --> MEM --> USER
  ORG --> SI --> DOSQL
  ORG --> TS
  ORG --> AL
  ORG --> PU
```
