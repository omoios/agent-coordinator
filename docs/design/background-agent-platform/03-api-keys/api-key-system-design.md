# API Key System Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Current State (as of 2026-06-05)

> What of this design is **already implemented**, and where. Everything else in this document is target design. Living gap list: [`docs/gaps-and-issues/`](../../../gaps-and-issues/).

- **Platform API key (Better Auth `apiKey` plugin)** — Implemented. `src/lib/auth.ts` — `apiKey` plugin registered with rate-limit + metadata; keys live in Postgres via Drizzle adapter.
- **Scope taxonomy + route enforcement** — Implemented. `src/lib/require-scope.ts` — 12 `resource:action` scopes defined; `requireScope()` guard applied to all protected routes in `src/index.ts`; grandfathered (null-scopes) keys pass.
- **Per-key policy (restrictions + limits) in Postgres** — Implemented. `src/lib/api-key-policy-repo.ts` + `src/lib/api-key-restrictions.ts` — `api_key_policy` table in `src/db/pg/schema.ts`; repo/environment/agentMode restrictions validated and persisted; `enforceKeyPolicy()` called at session-create in `src/index.ts`.
- **Repo entitlement gate at spawn** — Implemented. `src/lib/repo-entitlement.ts` — GitHub App installation checked before a run is created; `installationId` threaded into the DO for token minting.
- **Run-scoped LiteLLM virtual key** — Implemented (gateway-conditional). `src/do/session-do.ts` — virtual key minted during `doSpawn()` when `LITELLM_BASE_URL`/`LITELLM_MASTER_KEY` are set; injected as `OPENAI_API_KEY`; revoked on run teardown. Falls back to raw BYOK when gateway is unconfigured.
- **Limits enforcement (concurrency, perRunBudget, maxRunsPerDay)** — Partial. Limits are stored and normalized (`src/lib/api-key-restrictions.ts`), but `countActiveRuns()` is inert until `agent_runs` flushes in-flight rows; budget/daily caps not yet checked mid-run.
- **Key templates** — Not yet (target only). No template presets exist; all keys are minted with explicit or default restrictions.

## Purpose

Developers use platform API keys from their own servers to spawn and manage background agents.

## Credential separation

```txt
Platform API key:
  customer-facing, long-lived, used to create/manage runs

Run token:
  internal, short-lived, used by one sandbox to talk to control plane

LiteLLM virtual key:
  short-lived, used by one run or role to call model gateway

GitHub token:
  short-lived installation token scoped to repo operations

BYOK provider key:
  stored in vault, not exposed to sandbox in preferred design
```

## API key object

```txt
id
tenant_id
name
prefix
key_hash
owner_type
owner_id
status
environment
scopes
restrictions_json
limits_json
last_used_at
expires_at
created_by_user_id
created_at
revoked_at
```

## Default restrictions

- no production secrets
- no auto-merge
- no approval bypass
- no unrestricted repo access
- per-run budget required
- concurrency limit required
- expiration recommended

## Key templates

- Read-only repo analysis key
- Draft PR agent key
- CI repair key
- Eval runner key
- Environment setup key
- Admin automation key later
