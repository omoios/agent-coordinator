# Backend Control Plane

## Responsibilities

The control plane is the trusted decision system.

It should:

1. Authenticate users and API keys.
2. Resolve tenant context.
3. Authorize actions.
4. Create runs.
5. Mint short-lived credentials.
6. Start sandboxes through provider adapters.
7. Receive and persist events.
8. Enforce budgets.
9. Cancel runs.
10. Store audit logs.
11. Notify UI and webhooks.

## Suggested API boundaries

```txt
Public API
  frontend and customer servers

Internal Agent API
  sandboxes with run tokens

Admin/Worker API
  internal jobs and controller services

LiteLLM Admin Integration
  server-side only
```

## Avoid

- Sandboxes using customer API keys
- Browsers talking directly to sandboxes
- Agents making policy decisions
- Model calls directly from browser
