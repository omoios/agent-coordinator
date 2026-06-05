# System Context

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Intended stack

```txt
Frontend:
  Vite
  React
  coding-agent chat UI
  tool cards
  stream/event renderer

Auth:
  Better Auth
  organizations/teams if needed
  platform API key wrapper

Database:
  PostgreSQL for authoritative metadata
  Cloudflare D1/SQLite for chat and session data
  Drizzle for schema/query management

Cloud/runtime:
  Cloudflare Workers for app/API edge layer
  Cloudflare Pages or Workers assets for frontend
  Cloudflare Queues or Durable Objects if useful
  R2 for large artifacts if desired

Agent controller:
  Python service for sandbox orchestration if SDKs fit better
  Node/Hono possible if TypeScript-first orchestration is easier

Model gateway:
  LiteLLM

Sandbox providers:
  Local Docker for development
  Daytona or Modal for managed sandbox v1
  Kubernetes for deeper control later
```

## Control plane

The control plane is trusted. It owns:

- authentication
- tenant resolution
- API key verification
- authorization
- secret resolution
- model routing
- run creation
- event ingestion
- audit logging
- billing and usage attribution
- sandbox lifecycle requests

## Data plane

The sandbox/agent runtime is not trusted with broad authority. It receives only a run contract and short-lived credentials.

## Storage split

Postgres owns important metadata and authorization-critical data.

D1/SQLite can store chat messages and session state when access is controlled by the control plane.

Object storage holds large artifacts.

Secret vault holds actual secrets.

LiteLLM holds or references model-provider credentials and issues virtual keys.
