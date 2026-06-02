# API Key System Design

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
