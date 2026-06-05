# Reference Architecture

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## System shape

```txt
Vite/React frontend
  -> Cloudflare Workers API
  -> Better Auth
  -> Postgres metadata DB
  -> D1 chat/session DB
  -> LiteLLM model gateway
  -> Agent Controller
  -> Sandbox Providers
  -> GitHub App / Repos
```

## Control plane responsibilities

- tenant resolution
- user auth
- API key auth
- policy decisions
- secret resolution
- environment profile resolution
- run creation
- sandbox provider selection
- run token minting
- LiteLLM virtual key minting
- event ingestion
- audit logging
- billing/metering
- run cancellation

## Data plane responsibilities

- execute sandbox
- clone repo
- run commands
- call model gateway
- edit files
- generate patches
- open PRs through short-lived token
- stream events back
- exit and cleanup

## Design rule

The sandbox never decides tenant authorization. It receives a contract from the control plane.
