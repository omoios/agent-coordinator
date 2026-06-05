# Product Thesis

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

The market already has many individual coding assistants. Your opportunity is a platform for controlled background agents that can be spawned programmatically and governed centrally.

## Core thesis

Teams and products do not only need an AI coder. They need safe agent infrastructure:

- API keys
- tenant boundaries
- sandbox orchestration
- GitHub integration
- model routing
- BYOK
- secrets
- evals
- logs
- run history
- approval gates
- environment profiles
- audit trails

## What to avoid

Avoid building only a generic chat page. The chat page matters, but the differentiated product is the control plane behind it.

## What to emphasize

- Spawn agents with an API
- Restrict what they can do
- Observe every step
- Route models centrally
- Evaluate outputs
- Stop and revoke quickly
- Produce reviewable PRs and reports
