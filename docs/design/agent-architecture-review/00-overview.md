# Overview

> Read-only architecture review of `agent-coordinator`. This document summarizes what the system *is today*, then frames it against the intended background-agent platform described in `docs/design/background-agent-architecture-pack/`.

## Product purpose

`agent-coordinator` is the **control plane** for a hosted background coding-agent SDK. A downstream SaaS (or a developer using `@agent-coordinator/sdk` / `agentctl`) creates a *session*, points it at a GitHub repo, and starts an agent. The platform spins up a disposable, tenant-scoped sandbox that runs an embedded coding agent (OpenCode), checks out the repo, executes tools/commands, calls model providers, and **streams structured events back over a WebSocket** to be persisted and forwarded to clients.

Everything is scoped to a `(userId, organizationId)` tenant tuple. The repo's own description (`CLAUDE.md`) and the architecture pack (`00-executive-summary.md`) agree on the two-layer split:

- **Control plane** — tenancy, auth, API keys, sessions, secrets, audit, event streams, cost accounting. (This repo's `src/`.)
- **Agent data plane** — disposable sandboxes that run the agent. (This repo's `packages/modal-infra/` + `packages/sandbox-runtime/`, executed on Modal.)

The pack's stated core loop is *connect GitHub → select repo → choose environment/secrets/policies → run agent → stream events → evals → review diff/PR → update history/memory*. **Today the implemented slice is the middle of that loop**: create session → start Modal sandbox → stream events. The framing pieces (environment profiles, policies, evals, diff/PR review, memory) are not yet built.

## Main architectural components

| Component | Where | Role | Status vs pack |
|---|---|---|---|
| Hono Worker (router + auth + REST) | `src/index.ts` | Single control-plane HTTP entry; auth, session CRUD, secrets CRUD, audit, DO routing | Exists clearly |
| `SessionDO` Durable Object | `src/do/session-do.ts` (~2180 lines) | Per-session actor: private SQLite, WebSocket hub, FIFO message queue, alarm watchdogs, Modal spawn, event processing | Exists clearly |
| D1 (Drizzle) | `src/db/*` + `drizzle/*.sql` | Tenant metadata: `session_index`, `audit_log`, `tenant_secret`, `provider_usage`, plus generated Better Auth tables | Exists clearly (control-plane subset only) |
| Auth | `src/lib/auth.ts`, `resolve-context.ts` | Better Auth (cookie / Bearer / x-api-key); single org resolver | Exists clearly |
| Secrets | `src/lib/{secret-repo.ts, crypto.ts}` | Per-tenant AES-GCM (HKDF from `ENCRYPTION_KEY` + org id), repo-scoped | Exists partially (no model proxy) |
| Modal data plane | `packages/modal-infra/` | `api_create/warm/snapshot/restore/health` FastAPI endpoints, HMAC auth, GitHub-App tokens, image builds | Exists clearly (single provider) |
| In-sandbox runtime | `packages/sandbox-runtime/` | Supervisor entrypoint + `bridge.py` (WSS back to DO) + OpenCode integration | Exists clearly |
| SDK | `packages/sdk/` | TS client: sessions, secrets, files, auth, streaming | Exists clearly |
| Chat UI | `packages/chat/` | Void + React + assistant-ui chat surface — **defaults to `mock` mode** | Exists partially (mocked) |
| Web SPA | `packages/web/` | Thin TanStack-router console: sessions, new session, secrets, settings | Exists partially |
| CLI | `packages/cli/` (`agentctl`) | Ink terminal chat client | Exists clearly |

## Main technologies used

- **Runtime / control plane:** Cloudflare Workers, Hono 4, Durable Objects (with embedded SQLite), D1, Drizzle ORM, Wrangler. `nodejs_compat` flag enabled.
- **Auth:** Better Auth 1.3 with `organization`, `admin`, and `apiKey` plugins; GitHub social provider; Resend for invitation email.
- **Data plane:** Modal (Python, `uv`-managed), FastAPI endpoints (`fastapi_endpoint`), HMAC-signed control-plane→Modal auth.
- **In-sandbox agent:** OpenCode, driven by a Python `bridge.py` over WSS; tools and plugins in JS.
- **UI:** Void (Vite plugin + Cloudflare deploy), React, assistant-ui, TanStack Router (web SPA), Ink (CLI).
- **Observability:** custom `trace_id` correlation across Worker → DO → Modal (`src/lib/correlation.ts`), not OpenTelemetry.
- **Tests:** Vitest via `@cloudflare/vitest-pool-workers` (real Workers isolate + miniflare + D1); 12 TS test files plus Python `pytest` suites in the two Python packages.

## Current maturity level

The system is best understood as **two of the architecture pack's nine domains built to production quality, with the other seven absent or thin.**

**Solid (real):**
- Multi-tenant control plane — tenant isolation by construction via DO ID `${organizationId}:${sessionId}`, a single fail-closed org resolver, audit logging, repo-scoped per-tenant encrypted secrets.
- Modal data plane + bridge — full spawn / event-streaming / snapshot / restore lifecycle with ack-and-resend reliability on critical events.

**Partial:**
- Secrets/BYOK — per-tenant encryption exists, but the pack's recommended **model proxy** does not; raw model keys / a shared Modal `llm-secrets` are injected into the sandbox.
- Chat UI — a complete component library and event model, but the runtime **defaults to `mock`** (`packages/chat/src/lib/config.ts`); real mode is opt-in and unproven.
- Web SPA — a thin session/secrets console, not the pack's five product pages.

**Not started:**
- Generic `SandboxProvider` abstraction (Modal is hardwired into the DO).
- `EnvironmentProfile`, `PreferenceProfile`, `PolicyFile`.
- Eval registry / runner, tenant-scoped `Skill` store, agent `Memory` / memory-candidate store.
- The signed `AgentRunContract` + just-in-time bootstrap fetch.

Two declared-but-dead pieces confirm the system is mid-flight:
- **Cron is dead.** `wrangler.jsonc` declares a `0 2 * * *` trigger and `src/cron/repo-image-build.ts` exports `handleRepoImageCron`, but `src/index.ts:1175` is `export default app` — no `scheduled` handler, so the cron never runs.
- **MCP-config is unwired in the Worker.** `src/lib/mcp-config.ts` has no TypeScript importer; MCP validation actually lives in the Python `sandbox-runtime` (`entrypoint.py`).

## Biggest architectural uncertainty

**Provider neutrality vs. a hardwired Modal data plane.** The pack's central principle is that *"the control plane should not care where the agent runs"* (`03-agent-runtime-and-providers.md`), proposing a `SandboxProvider` interface with Docker/Modal/Daytona/Kubernetes implementations and a *signed `AgentRunContract`* that the sandbox fetches just-in-time. The current code does the opposite: `SessionDO.spawnSandbox()` builds Modal-shaped config and calls Modal's `api_create_sandbox` directly (`src/do/session-do.ts:1369`+), injecting secrets as env vars at spawn time rather than via a JIT bootstrap fetch. There is **no provider interface and no run contract** anywhere in `src/`. The open questions:

1. Is Modal-only a deliberate long-term choice, or is the `SandboxProvider` seam expected later — and if so, can it be retrofitted given how much Modal-specific logic now lives inside the 2180-line DO?
2. Is the security model (env-var secret injection at spawn) acceptable, or should it move to the pack's model-proxy + short-lived run-token + JIT bootstrap design before more providers are added?

These are the load-bearing decisions; almost every other missing domain (environments, evals, policies, memory) attaches to the run-contract abstraction the pack assumes.
