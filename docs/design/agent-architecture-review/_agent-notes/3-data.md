# Agent notes: 3-data — Data &amp; Persistence (Agent 3)

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

## Data store inventory (current)

### D1 (Drizzle) — `src/db/`
- `src/db/schema.ts:1-14` wires Drizzle over D1 only (`drizzle-orm/d1`, `createDb(d1: D1Database)`). No Postgres driver, no Hyperdrive, no Neon.
- App tables owned by us (`src/db/app-schema.ts`):
  - `session_index` (`:5-26`) — thin pointer: id, organization_id (FK org, cascade), created_by_user_id, title, status, timestamps. Org-scoped index. This is NOT the authoritative session row; it is a per-org index of sessions.
  - `audit_log` (`:28-49`) — id, organization_id, user_id, action, target_type, target_id, metadata, created_at. Maps loosely to the pack's `audit_events`.
  - `tenant_secret` (`:51-92`) — encrypted per-tenant secrets (org+key unique, repo-scoped variant). This is the actual secret storage, not "metadata" — the pack splits this into `secret_metadata` + `secret_versions` + `secret_access_policies` (none of which exist).
  - `provider_usage` (`:94-115`) — id, organization_id, session_id, sandbox_id, provider, model, amount (real), message_id, created_at. Closest analog to the pack's `model_usage_events` / `billing_usage`, but it is cost/token accounting only, no per-key attribution table, no `api_key_usage_events`.
- Better Auth generated tables (`src/db/auth-schema.ts`): user, session, account, verification, apikey, organization, member, invitation (`:10-191`). These cover the pack's tenants/users/memberships/api_keys/teams conceptually — but as Better Auth's own auth tables, not the pack's relational metadata model (e.g., `organization`=tenant, `member`=membership, `apikey`=api_keys; no `teams`/`team_memberships`).
- Migrations `drizzle/0000-0008` (`drizzle/` listing): 0000 initial, 0001-0006 auth/admin/apikey columns, 0007 repo-scoped secrets, 0008 provider_usage. No migration ever creates a chat_* table or any Postgres-style metadata table.

### Durable Object SQLite — `src/do/session-do.ts` `initSchema()` (`:73-193`)
Per-session private SQLite, recreated idempotently every constructor. Tables:
- `session` (`:75-100`) — THE authoritative session/run record: repo_owner/name/id, organization_id, base_branch, branch_name, base_sha, current_sha, opencode_session_id, model, reasoning_effort, status, parent_session_id, spawn_source/depth, total_cost, sandbox_settings, timestamps. Read/written at `:1587, :1602, :1951, :2000` (INSERT OR REPLACE). This is the data the pack expects in Postgres `agent_runs`, but it lives in per-DO SQLite.
- `participants` (`:103-116`) — per-session membership incl. encrypted SCM tokens, ws_auth_token.
- `messages` (`:119-134`) — FIFO queue + chat content. Pruned by `cleanupOldMessages()` (`:1218-1230`) to MAX_MESSAGES newest. NOT durable/unbounded.
- `events` (`:137-144`) — append-only run event log (id, type, data, message_id, created_at). Written at `:581`, read at `:900`. NO DELETE anywhere (`grep events ... delete` empty) — so append-only WITHIN a DO, but bounded by DO lifetime and never exported to a shared store. Maps to pack `agent_run_events` but not durable beyond the actor.
- `artifacts` (`:147-154`) — id, type, url, metadata, created_at. Written at `:514-519` from a sandbox "artifact" event. Stores only a URL string; there is NO R2 bucket bound (no `r2_buckets` in wrangler.jsonc, grep empty) and no R2 SDK usage in src (only a comment at `:2065` "Larger uploads should chunk or use object storage"). Maps to pack `agent_run_artifacts` (R2) but with no object storage backing in the control plane.
- `sandbox_state` (`:157-178`) — modal ids, snapshot ids, auth_token_hash, heartbeat, cost, code-server/ttyd urls. Per-session sandbox lifecycle state.
- `ws_client_mapping` (`:181-187`) — pruned at `:1226-1228` (>24h old).

### Durability / lifetime
- Inactivity watchdog (`:661-677`): after INACTIVITY_MS, if sandbox alive → snapshot; else `cleanupOldMessages()`. There is no path that flushes the DO's authoritative session/events/artifacts to a shared durable store before the DO hibernates or is reclaimed. Run history therefore lives only in the per-session DO SQLite. `provider_usage` (cost) is the only run-derived datum mirrored to D1 (`:845-859`, non-blocking insert).

## Mapping intended Postgres tables -> current

| Pack table (12-data-models/conceptual-schema.md) | Status | Where |
|---|---|---|
| tenants | partial | Better Auth `organization` (`auth-schema.ts:137`) |
| users | partial | Better Auth `user` (`:10`) |
| tenant_memberships | partial | Better Auth `member` (`:150`) |
| teams / team_memberships | missing | — |
| api_keys | partial | Better Auth `apikey` (`:102`) |
| api_key_usage_events | missing | — (provider_usage is by session, not key) |
| github_installations | missing | — (tokens minted on the fly in github-token-resolver; no table) |
| repositories | missing | — (repo info denormalized into DO `session` row) |
| environment_profiles / versions / issues | missing | — |
| secret_metadata / secret_versions / secret_access_policies | divergent | single `tenant_secret` table (`app-schema.ts:51`) stores ciphertext directly |
| model_provider_keys | missing | — (BYOK keys stored as tenant_secret, injected to sandbox env) |
| model_routes | missing | — (no model routing/gateway) |
| model_usage_events | partial | `provider_usage` (`app-schema.ts:94`) |
| agent_runs | divergent | DO SQLite `session` table (`session-do.ts:75`), per-DO not shared |
| agent_run_events | divergent | DO SQLite `events` (`:137`), append-only but DO-bounded |
| agent_run_artifacts | divergent | DO SQLite `artifacts` (`:147`), URL pointer, no R2 |
| agent_run_approvals | missing | — (no approvals/HITL data model) |
| eval_definitions / eval_runs | missing | — |
| audit_events | partial | D1 `audit_log` (`app-schema.ts:28`) |
| billing_usage | partial | D1 `provider_usage` (cost only) |
| policy_records | missing | — |

## Mapping intended D1 chat tables -> current

| Pack D1 table | Status | Notes |
|---|---|---|
| chat_sessions | missing | only thin `session_index` in D1 + full `session` in DO SQLite |
| chat_messages | divergent | `messages` in per-DO SQLite, not D1; pruned, not durable |
| message_chunks | missing | streaming chunks not persisted as rows |
| session_access | missing | access via `participants` in DO SQLite + Better Auth member |
| session_summaries | missing | — |
| event_cursors | missing | ack/resend handled in-memory/DO, no cursor table |

Net: the pack's D1 chat schema is entirely absent; chat lives in per-DO SQLite instead.

## Storage / memory / policy model (07-*)
- storage-architecture.md mandates Postgres + D1 + Object storage + Vector index + Secret vault + the virtual filesystem (/workspace,/policies,/memories,/skills,/runs,/artifacts). Current: D1 + DO SQLite + Modal sandbox disk only. No object storage binding, no vector index, no virtual-fs abstraction.
- artifact-retention.md mandates large artifacts in object storage with pointers+hashes in Postgres, retention policy, redaction, export/delete. Current: artifacts table holds a URL with metadata, no retention policy, no R2, no redaction/export-delete machinery.
- memory-policy-skill-model.md mandates memory/policy/skill tables with propose->approve write model. Current: NONE — no memory, policy, or skill tables anywhere; no approval flow.

## Run contracts (12-data-models/run-contracts.md)
Pack expects a signed AgentRunContract (tenant_id, workspace_id, run_id, repo, environment, model, policy, observability, callbacks, metadata) as the sandbox source of truth, isolating runtime from DB shape. Current: spawn config is pushed to the sandbox as env vars from the DO `session` row + tenant_secret; there is no contract object and the runtime reads internal DB shape directly. (Detailed spawn review is Agent 2's area; flagged here only because the absence of a contract means the DB shape leaks to the sandbox.)
