# Security Threat Model

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Key risks

- tenant data leakage
- raw provider key exposure
- sandbox escape
- malicious repo code
- prompt injection
- secrets printed in logs
- secrets committed to PR
- rogue API key
- runaway model spend
- cross-tenant artifact access
- webhook spoofing
- internal admin overreach

## Defensive patterns

- tenant-scoped queries
- short-lived run tokens
- LiteLLM virtual keys
- GitHub installation tokens
- sandbox isolation
- network egress control
- log redaction
- approval gates
- image scanning
- audit logs
- incident response path
