# Provider Neutrality — No Default Provider

This backend is provider-neutral by design: there is **no** default model or provider at
any layer. Re-introducing one — Anthropic especially — is a regression. Guard against it.
(Distilled from the multi-tenant model work; see `AGENTS.md` for context.)

## Rules
- Never hardcode a provider or model default. If no model is specified, surface the error
  `"No model specified and session has no default model"` — never silently pick one.
- Provider is always **derived** from the model string: `provider = model.split("/")[0]`.
  Never set a provider independently of the model.
- A bare model (no `/`) maps to provider `"unknown"`, **never** `"anthropic"`:
  - `bridge.py`: `provider_id, model_id = "unknown", model`
  - `entrypoint.py`: logs `opencode.bare_model` and sets `canonical_model = None`
- `"anthropic"` may appear ONLY as: (a) a key in the `provider → ENV_VAR` mapping table,
  (b) the `provider_id == "anthropic"` gate for Anthropic-only thinking budgets, or
  (c) docstring / example text. **Never as a fallback value.**

## The six layers that must stay neutral
A change to model/provider routing must keep all six free of hardcoded defaults:

1. `src/do/session-do.ts` — `model.split("/")[0]` else `null`
2. `src/lib/mcp-config.ts` — `options.provider ?? null` (no string fallback)
3. `packages/modal-infra/src/web_api.py` — `request.get("provider")`, no default
4. `…/agent_coordinator_sandbox_runtime/types.py` — `provider: str | None = None`
5. `…/agent_coordinator_sandbox_runtime/entrypoint.py` — bare model → warn + `canonical_model = None`
6. `…/agent_coordinator_sandbox_runtime/bridge.py` — bare model → provider `"unknown"`

## Verify
- `cd packages/sandbox-runtime && uv run pytest` — provider-routing tests
- Grep guard before merge: no new `?? "anthropic"`, `= "anthropic"`, or
  `provider="anthropic"` defaults outside the three allowed cases above.
