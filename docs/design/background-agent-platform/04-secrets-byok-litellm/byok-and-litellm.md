# BYOK and LiteLLM

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Goal

Tenants can store provider keys, but agents call one stable model gateway URL.

```txt
Agent
  -> LiteLLM URL
  -> provider selected by route
```

## Flow

1. Tenant adds provider key.
2. Your vault stores it securely.
3. Your control plane creates or updates a LiteLLM model route.
4. Agent run starts.
5. Control plane creates LiteLLM virtual key for the run.
6. Agent receives `OPENAI_BASE_URL`, `OPENAI_API_KEY`, and model alias.
7. LiteLLM routes to the correct provider.
8. Usage is tracked by tenant, run, model route, and API key.

## Preferred sandbox environment

```txt
OPENAI_BASE_URL=https://llm.yourapp.com/v1
OPENAI_API_KEY=<run-scoped-litellm-key>
OPENAI_MODEL=<tenant/model-alias>
```

## Provenance UI

Show:

- model alias
- provider
- tenant key display name
- secret version
- virtual key expiry
- estimated spend

Never show raw provider keys.
