# Background Agent Platform Design Pack

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

This package is intended to be extracted at your repository root.

It creates:

```txt
docs/design/background-agent-platform/
```

The goal is to give you a large design and architecture knowledge base for a multi-tenant, API-first background coding agent system.

## What this includes

- Multi-tenant architecture docs
- API key system design
- Secret management and BYOK with LiteLLM
- Cloudflare/Vite/React/Better Auth/Drizzle/Postgres/D1 assumptions
- Agent controller design
- Sandbox provider design for Docker, Modal, Daytona, and Kubernetes
- Environment profiles and custom Docker image strategy
- User/actor docs
- Page flows
- Demo possibilities
- Evals, memory, policies, skills, and storage
- Monitoring, OTel, audit, billing, and edge cases
- Iterative build plan where every step is a complete app
- Babysitter-style completion checklists
- Prompts for architecture review, design agents, implementation agents, and security review

## Suggested reading order

1. `00-overview/executive-summary.md`
2. `00-overview/system-context.md`
3. `01-product/actor-map.md`
4. `02-architecture/reference-architecture.md`
5. `03-api-keys/api-key-system-design.md`
6. `14-iteration-plan/iterative-complete-app-roadmap.md`

## Rule for codebase-review agents

If you use an agent to inspect your codebase, start with a read-only documentation pass. Keep output under:

```txt
docs/design/agent-architecture-review/
```

Do not let it modify source code until it has produced a review and a scoped implementation plan.
