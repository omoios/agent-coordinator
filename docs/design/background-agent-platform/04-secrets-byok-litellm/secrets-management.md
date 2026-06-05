# Secrets Management

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Current State (as of 2026-06-05)

> What of this design is **already implemented**, and where. Everything else in this document is target design. Living gap list: [`docs/gaps-and-issues/`](../../../gaps-and-issues/).

- **Per-tenant AES-GCM encryption** — Implemented. `src/lib/crypto.ts` — HKDF(master key, org_id) → per-tenant AES-GCM key; random 96-bit IV per write; auth tag stored separately.
- **Secret storage (tenant_secret table)** — Implemented. `src/db/pg/app-schema.ts` — Postgres table with encrypted value, IV, tag, key_id, key_version, lifecycle status (active/disabled/revoked), and partial unique indexes per scope tuple.
- **Full scope hierarchy (org→team→repo→environment→user→run)** — Implemented. `src/lib/secret-repo.ts` (`SCOPE_PRECEDENCE`, `getEffectiveSecrets`) — all six scopes stored, resolved in precedence order with per-row exclusion rules.
- **Secret versioning and rollback** — Implemented. `src/db/pg/app-schema.ts` (`secret_versions` table) + `src/lib/secret-repo.ts` (`appendVersion`, `rollback`) — every write appends an immutable version row; rollback restores a prior version as a new version entry.
- **Per-secret access-policy narrowing** — Implemented. `src/db/pg/app-schema.ts` (`secret_access_policies` table) + `src/lib/secret-repo.ts` (`checkAccessPolicy`, `principalSatisfiesPolicies`) — allowlist per capability (`read_metadata` / `use_runtime`); role grants apply when no policy rows exist.
- **Runtime injection with system-key override** — Implemented. `src/do/session-do.ts` (`RESERVED_SYSTEM_KEYS`, `mergeSandboxEnvVars`, `buildSandboxEnvVars`) — effective secrets fetched across all scopes, then merged: reserved system keys always win over user secrets.
- **Key rotation fallback** — Implemented. `src/lib/crypto.ts` (`decryptWithFallback`) + `src/lib/secret-repo.ts` — `ENCRYPTION_KEY_PREVIOUS` tried automatically on primary-key decrypt failure; logs which key version succeeded.
- **Output redaction and LiteLLM virtual-key gateway** — Partial. `src/lib/redact-snippet.ts` redacts token-shaped strings from response snippets. `src/lib/model-gateway/` mints run-scoped virtual keys at spawn and revokes them on teardown (`src/do/session-do.ts`). Raw BYOK stripping (`LITELLM_STRIP_BYOK="1"`) is wired but off by default; full BYOK-via-gateway enforcement (no raw provider keys in sandbox) is not yet the default path.

## Secret categories

- tenant model provider keys
- GitHub tokens
- registry credentials
- environment variables
- database URLs
- webhook signing secrets
- internal service credentials
- run tokens
- LiteLLM virtual keys

## Source of truth

Your application secret vault should be the source of truth for tenant-supplied secrets.

Postgres should store metadata only:

```txt
secret_id
tenant_id
name
scope
version
status
created_by
created_at
```

## Secret scopes

```txt
org
team
repo
environment
run
user
```

## Runtime delivery

Only inject secrets needed for the current run. Prefer injecting short-lived derived credentials instead of long-lived raw secrets.

## Redaction

Redact:

- known stored secret values
- token-looking strings
- provider keys
- GitHub tokens
- database URLs
- `.env` lines
