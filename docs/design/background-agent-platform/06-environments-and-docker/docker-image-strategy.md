# Docker Image Strategy

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Three models

## 1. Your base image + user setup commands

Best for v1.

```txt
trusted agent/fullstack image
  + repo setup commands
  + runtime secrets
```

## 2. User base image + your agent layer

Useful when customers need exact runtimes.

```txt
customer image
  + your agent runtime
```

## 3. Agent sidecar + workspace container

Best long-term architecture.

```txt
agent runtime container
workspace container
shared volume or controlled IPC
```

## Safety

- pin images by digest
- scan images
- do not bake secrets into images
- do not snapshot secrets
- run non-root where possible
- restrict privileges
