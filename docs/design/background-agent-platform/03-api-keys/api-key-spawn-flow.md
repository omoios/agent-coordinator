# API Key Agent Spawn Flow

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Public request

```txt
POST /v1/agent-runs
Authorization: Bearer aw_live_xxx
```

Payload includes:

- repo
- branch
- environment
- task
- mode
- model route
- evals
- budget hints
- metadata
- webhook URL

## Control plane steps

1. Verify API key hash.
2. Resolve tenant and owner.
3. Check key status and expiration.
4. Check scopes.
5. Check repo/environment restrictions.
6. Check budgets and rate limits.
7. Create agent run.
8. Resolve environment profile.
9. Resolve allowed secret references.
10. Create run token.
11. Create LiteLLM virtual key.
12. Mint GitHub installation token.
13. Start sandbox.
14. Stream events.

## Important rule

The platform API key must not enter the sandbox.
