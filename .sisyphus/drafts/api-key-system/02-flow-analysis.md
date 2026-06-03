# Flow Analysis — API Key System

## Flow 1: Self-Mint API Key

```
User POSTs to /api/me/api-key { name, scopes?, expiresIn? }
  → Authenticate (requireAuth, resolveContext)
  → Validate: if principalKind='apiKey', scopes ⊆ existing key's scopes
  → Validate scopes ⊆ KNOWN_SCOPES
  → If no scopes: use DEFAULT_SCOPES = sessions:read/write, runs:read/write
  → If no expiresIn: use 90 days
  → Call better-auth.apiKey.create({ ... })
  → Store { name, prefix, key_hash, permissions, expiresAt, metadata.orgId }
  → Return { key: "aw_live_xxx", id, name, scopes, expiresAt }
```

## Flow 2: Key Usage at Spawn (Current)

```
Client sends x-api-key to POST /api/sessions
  → requireAuth: verify key hash, extract scopes
  → requireScope('sessions:write'): check key has scope
  → resolveContext: org from metadata.organizationId
  → ❌ No restrictions check (repo allowlist doesn't exist)
  → ❌ No budget check (limits_json doesn't exist)
  → ❌ No environment check
  → Create session
  → doSpawn → mint GitHub token → start sandbox
  → key's scopes never checked again during run
```

## Flow 3: Key Usage at Spawn (Target)

```
Client sends x-api-key to POST /v1/agent-runs
  → requireAuth: verify key hash
  → resolveContext: org from metadata
  → SAFETY GATE:
    1. ✅ Check key status (active/suspended/revoked/expired)
    2. ✅ Check key scopes cover the requested actions
    3. ✅ Check repo allowance (key.restrictions.repos)
    4. ✅ Check environment allowance (key.restrictions.environments)
    5. ✅ Check budget available (key.limits.perRunBudget)
    6. ✅ Check concurrency cap (key.limits.concurrency)
    7. ✅ Resolve environment profile
    8. ✅ Resolve allowed secrets (key.restrictions.productionSecrets)
    9. ✅ Create signed AgentRunContract
    10. ✅ Mint run token
    11. ✅ Mint LiteLLM virtual key
    12. ✅ Mint GitHub installation token
    13. Start sandbox
    14. Audit event: RUN_CREATED
```

## Flow 4: Key Revocation Cascade (Target)

```
Admin or system revokes key
  → Update key status to 'revoked'
  → Query active runs initiated by this key
  → For each run:
    → Cancel run (send stop to sandbox)
    → Revoke run token
    → Revoke LiteLLM virtual key
    → Write audit event: CREDENTIALS_REVOKED
  → Block new spawn attempts with this key (checked in safety gate step 1)
  → Write audit event: KEY_REVOKED
```

## Flow 5: Scope Enforcement at Route Level

```
Request to /api/secrets (x-api-key auth)
  → requireScope('secrets:read')
  → Check: does key.permissions include 'secrets:read'?
  → If principalKind='user' → bypass (always allowed)
  → If scopes=null → grandfathered → allowed
  → If scopes contains 'secrets:read' → allowed
  → Else → 403 Forbidden
```
