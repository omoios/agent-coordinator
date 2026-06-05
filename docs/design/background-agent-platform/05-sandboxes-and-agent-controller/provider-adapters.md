# Sandbox Provider Adapters

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Providers

- Local Docker
- Daytona
- Modal
- Kubernetes
- ECS/Fargate later
- Fly Machines later

## Local Docker

Best for development.

## Daytona

Good for managed agent sandboxes and dev environments.

## Modal

Good for Python-heavy serverless sandbox execution and custom images.

## Kubernetes

Good later for control, network policy, enterprise isolation, and scheduling.

## Provider-independent start

```txt
Create run
  -> provider receives run contract reference
  -> starts sandbox with RUN_TOKEN and CONTROL_PLANE_URL
  -> agent fetches full contract
  -> agent streams events
```

## Do not

- inject long-lived tenant provider keys
- expose sandbox public URLs to browsers by default
- reuse dirty sandboxes across tenants
