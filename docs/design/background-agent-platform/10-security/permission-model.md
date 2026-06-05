# Permission Model

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Authorization layers

1. User/session permission
2. Tenant membership
3. Team role
4. API key scopes
5. Resource restrictions
6. Environment policy
7. Agent mode policy
8. Runtime command policy
9. Approval policy

## Policy decision

```txt
allowed
reason
matched_rules
required_approval
redactions
```

## Rule

Frontend can explain permissions. Backend decides permissions.
