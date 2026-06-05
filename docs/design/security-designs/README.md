# Security Designs — GitHub Entitlement & API-Key Scopes

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Status: **Proposed** (design only, no code changed). Authored 2026-06-02.
> Compared against the design pack at `docs/design/background-agent-platform/` (03-api-keys, 10-security, 11-api-surface, 12-data-models). All load-bearing, code-anchored claims were cross-checked against the codebase (8/8 hold — see `_design-notes/coordinator-verification.md`).

Closing two confirmed multi-tenant security gaps from the architecture review, on the current stack (D1/Drizzle, Better Auth, Modal), with a non-breaking phased rollout. No LiteLLM/run-token work (noted where it attaches later).

## Read in this order
1. [`decisions-for-kevin.md`](./decisions-for-kevin.md) — the 12 choices that need sign-off before build (start here).
2. [`github-entitlement.md`](./github-entitlement.md) — org→repo entitlement: installation→org binding (GitHub App Setup URL), `github_installation` + `installation_repository` model, inbound `POST /api/webhooks/github` (HMAC, new `GITHUB_WEBHOOK_SECRET`), enforcement at session-create + spawn.
3. [`api-key-scopes.md`](./api-key-scopes.md) — least-privilege `resource:action` scopes stored in the existing `apikey.permissions` column (no migration), a `requireScope()` middleware + per-route table, self-mint scopes + default expiry, scope-less-key grandfathering.
4. [`rollout-plan.md`](./rollout-plan.md) — unified non-breaking phasing (scaffold → shadow-mode → hard-enforce), combined run-creation gate, new config, risks.
5. [`_design-notes/`](./_design-notes/) — raw specialist designs + the cross-check log.

## Scope
Design only. Implementation follows after the `decisions-for-kevin.md` sign-off; the rollout plan is structured so each phase is independently shippable and reversible.
