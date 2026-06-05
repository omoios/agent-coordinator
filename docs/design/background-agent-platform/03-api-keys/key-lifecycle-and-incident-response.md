# API Key Lifecycle and Incident Response

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## States

```txt
active
suspended
expired
revoked
```

## Rotation

1. Create new key.
2. Deploy new key.
3. Observe usage.
4. Revoke old key.

## Revocation cascade

When a platform key is revoked:

- block new runs
- optionally cancel active runs
- revoke child run tokens
- revoke child LiteLLM virtual keys
- mark related webhooks if needed
- create audit event

## Leak response

1. Revoke/suspend key.
2. Find runs created by key.
3. Cancel active runs if needed.
4. Revoke child credentials.
5. Review logs/artifacts.
6. Notify tenant admins.
7. Rotate affected downstream secrets.
8. Export incident report.
