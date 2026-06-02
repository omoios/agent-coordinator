# Agent Coordinator — Architecture Review (Final Report)

> Read-only review of `agent-coordinator` against the intended background-agent platform in `docs/design/background-agent-architecture-pack/`. All load-bearing claims were cross-checked against the code (citations are `file:line`).

## Current architecture in one page

`agent-coordinator` is the **control plane** for a hosted background coding-agent SDK, built as a single Cloudflare Worker (Hono, entry `src/index.ts`) plus a per-session Durable Object (`src/do/session-do.ts`). Auth is Better Auth (cookie / Bearer / `x-api-key`); `src/lib/resolve-context.ts` is the single, fail-closed org resolver. Everything is scoped to a `(userId, organizationId)` tuple.

Tenant isolation is **by construction**: the DO is addressed as `${organizationId}:${sessionId}` (`src/index.ts:351-353`), so one org cannot name another org's DO; a defense-in-depth org match runs on every routed request (`:344-348`, WS path `:578-583`). The DO owns a private SQLite (session/messages/events/artifacts/sandbox_state), a FIFO message queue, a hibernation-safe WebSocket hub, and alarm watchdogs. D1 (Drizzle) holds exactly four app tables — `session_index`, `audit_log`, `tenant_secret`, `provider_usage` — plus generated Better Auth tables.

The **data plane is Modal only**. `SessionDO.spawnSandbox` resolves a GitHub App installation token, decrypts the tenant's repo-scoped secrets, merges them with `RESERVED_SYSTEM_KEYS` taking precedence (a privilege-escalation guard, `session-do.ts:1262-1288`), HMAC-signs a Modal token, and POSTs `api_create_sandbox`. The sandbox runs OpenCode + a Python supervisor/bridge that dials **back** to the DO over WSS, authenticates with an opaque SHA-256-compared token, and streams ~12 structured event types with `ackId` + re-send-until-acked on the five critical types. Secrets are encrypted per-tenant with an AES-GCM key bound to `organization_id` (`crypto.ts:105-134`).

There is **no provider abstraction, no signed run contract, no model proxy, no environment/preference/policy/skill/memory/eval models, and four of the five product pages are missing** (the chat UI defaults to mock).

## What is working

- **Tenant isolation by construction.** DO-ID partitioning + single fail-closed resolver + org-scoped D1 queries. Verified solid.
- **Per-tenant secret encryption.** AES-GCM key derived from `ENCRYPTION_KEY` + `organization_id` with key-rotation fallback; secrets injected at runtime, never baked into images. Verified solid.
- **Clean control-plane / data-plane split with reliable event streaming.** Outbound-only WSS, the browser never touches the sandbox, critical events are acked-and-resent. This is the strongest-matching part of the pack.
- **Reserved-key override as a privilege-escalation guard.** User secrets cannot shadow system identity vars at spawn. Verified.
- **Cost accounting.** `provider_usage` written per `step_finish` (`session-do.ts:511,847`).

## What feels iffy

- **GitHub tokens are minted by `(owner, repo)` with no tenant entitlement check** — any org can get a write token for any repo the shared App is installed on (`github-token-resolver.ts:229-266`; no org check at `session-do.ts:1419-1438`). This is a genuine cross-tenant break.
- **`__init` debug action + test-injector are gated by the absence of one env var.** `__init` rewrites a DO's org id and auth-token hash and returns the raw token (`session-do.ts:1929-1966`), reachable because `/ws` forwards the raw query string. Only `!ALLOW_LOCAL_ORIGIN` stands in the way; no positive production assertion.
- **Opaque session-lifetime token, config pushed at spawn.** No `exp`/`capabilities`/`run_id`, no rotation, no JIT bootstrap; the secret-exposure window is the whole run.
- **Dead/phantom code.** Cron is declared but unwired (`export default app`), and its body queries a `session_snapshots` table that exists in no migration. Warm/snapshot/restore are built in Modal but never called. `mcp-config.ts` is validated but unwired.
- **Two divergent UIs, neither canonical.** The polished `packages/chat` defaults to mock; the real-wired `packages/web` is thin.

## Biggest mismatches with the intended architecture

1. **Provider neutrality.** The pack's core principle (“the control plane should not care where the agent runs”) is inverted — Modal is hardwired; no `SandboxProvider` interface exists.
2. **The signed run contract.** The pack wants a short-TTL, capability-scoped token and a JIT `/bootstrap` fetch; the code uses an opaque token and pushes everything as spawn env.
3. **Whole domains absent.** EnvironmentProfile, PreferenceProfile, PolicyFile, Skill store, agent Memory (+ propose→approve), and the Eval registry/runner have no counterpart. Only `model`/`reasoning_effort` stand in for preferences.
4. **The five product pages.** Only Chat Workspace exists (partial, duplicated, mock-default); Diff/PR Review and Agent Rules/Environment are entirely missing.
5. **GitHub isolation.** No per-tenant installation/repo entitlement model.

## Highest-leverage next step

**Close the GitHub cross-tenant hole, then introduce the two seams everything hangs off of.** Concretely: (1) bind installations/repos to `organization_id` and check entitlement before minting tokens (Tier-1 security blocker), then (2) extract a `SandboxProvider` interface and (3) replace the opaque token with a signed run contract + JIT bootstrap. EnvironmentProfile, policies, preferences, evals, model proxy, and memory all attach to the run contract — building them first would be throwaway work.

## Suggested migration path

```txt
Must fix before multi-tenant beta:
  - GitHub installation/repo entitlement tables + checks (closes the cross-tenant write-token risk)
  - Positive production guard on __init / inject-test-session (not just absence of ALLOW_LOCAL_ORIGIN)
  - API-key scopes/allowed-repos + re-enable rate limiting
  - Cron: wire it (and add missing tables) or delete the trigger + dead file

Should fix soon (the seams):
  - SandboxProvider interface with one ModalSandboxProvider
  - Signed short-TTL run token (tenant/run/sandbox/capabilities/exp) + JIT /bootstrap
  - Wire snapshot-on-idle / restore-on-resume (already built in Modal)
  - De-mock the chat UI onto the real event model; pick one canonical UI; add run-event-history SDK resource
  - Monotonic event sequence; decide if run history must outlive the DO

Can wait (product depth):
  - Model proxy (central metering/limits/redaction/fallback, clean BYOK)
  - EnvironmentProfile / PreferenceProfile / PolicyFile + resolution chain
  - Memory + skills store (agent_files / memory_candidates + R2) with propose->approve
  - Evals (command + diff/path first, then rubric)
  - Remaining product pages + GitHub-connect/repo-picker flow
```

The foundations (tenant isolation, secret encryption, event streaming) are good enough to build on. The work is closing a small number of real cross-tenant holes and then introducing the provider seam and run contract before adding the seven missing domains on top of them.
