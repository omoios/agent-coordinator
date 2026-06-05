# Environment Autodiscovery

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Goal

Let an agent discover how to set up a repo.

## Agents

1. Environment Detective
2. Environment Builder
3. Environment Verifier

## Flow

```txt
Detect files
  -> infer package manager
  -> infer install/test/build commands
  -> detect services/secrets
  -> run clean sandbox setup
  -> repair failures
  -> verify
  -> save environment profile
```

## Files to inspect

- README
- AGENTS.md
- package.json
- lockfiles
- pyproject.toml
- requirements.txt
- Dockerfile
- docker-compose.yml
- Makefile
- workflows
- .env.example
- scripts

## Human approval

Require approval before:

- persistent generated files
- new dependencies
- production-like secrets
- broad network access
