# Learnings: API Key Restrictions & Limits (Wave 1)

## Storage Strategy
- Restrictions/limits are stored in Better Auth's existing `metadata` JSON field under `restrictions` and `limits` sub-keys (not new columns/tables).
- The `metadata` field is a TEXT column containing JSON; Better Auth's apiKey plugin with `enableMetadata: true` already handles parse/serialize.
- Only non-default restrictions are attached to keep metadata lean — if all defaults, the keys are omitted.

## Self-Mint Endpoint Extension
- `/api/me/api-key` now accepts optional `restrictions` and `limits` body fields.
- Validation runs before key creation, returning 400 with a clear error message.
- Dangerous defaults (`productionSecrets: true`, `approvalBypass: true`) are rejected outright for self-mint.
- Repo allowlist entries must be in `owner/name` format, with two exceptions: `*` (wildcard all) and `owner/*` (wildcard org).
- AgentMode must be one of: `full_access`, `read_only`, `draft_pr`.

## Enforcement Point
- Key restrictions are extracted in `requireAuth` (api-key path) and normalized into context variable `keyRestrictions`.
- Repo restriction enforced at `POST /api/sessions` — checks `checkRepoRestriction()` right after entitlement check.
- Human principals (cookie/Bearer) have `keyRestrictions=null` and bypass enforcement.
- Denial generates an `api_key.restriction_denied` audit event.

## Key Types
- `ApiKeyRestrictions`: repos, environments, agentMode, modelRoutes, productionSecrets, approvalBypass
- `ApiKeyLimits`: perRunBudget, concurrency, maxRunsPerDay (stored but not enforced in Wave 1)
