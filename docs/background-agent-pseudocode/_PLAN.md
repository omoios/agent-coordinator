# Plan — Background Agent Platform Pseudocode Pack

**Source of truth:** [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) (23.5k-line design handoff).

**Goal:** A self-contained pack of Markdown files under `docs/background-agent-pseudocode/` that specifies the **entire** multi-tenant background coding-agent platform as **FastAPI-style Python pseudocode** — detailed enough to test the auth flow and the run lifecycle end-to-end against mocks.

**"Durable cues"** is read two ways and both are covered:
1. **Durable queues** — append-only run queues, idempotent dispatch, retry/backoff, at-least-once delivery, ack-required events.
2. **Durable execution cues** — alarm-driven watchdogs, in-band signals, sequence-cursor resumes, snapshot/restore hooks (the "cue" that survives a crash and tells the system what to do next).

## Layout (21 files)

Integration files (written by the orchestrator):
- `README.md` — index + how to read the pack + diagram of files
- `_PLAN.md` — this file
- `00-architecture.md` — system architecture, control/data plane, component map
- `01-glossary.md` — terms, acronyms, cross-reference table
- `17-end-to-end-walkthrough.md` — the auth → run → PR happy path, sequenced

Fan-out files (one parallel agent each, FastAPI pseudocode):
- `02-data-models.md` — Pydantic v2 models + SQL schemas (Drizzle-equivalent)
- `03-run-contract.md` — the signed `AgentRunContract` (the central durable cue)
- `04-auth-and-api-keys.md` — Better Auth bridge, session cookies, `ak_live_*` API keys, scopes
- `05-github-integration.md` — OAuth login, GitHub App install, installation tokens, webhook ingest
- `06-secrets-service.md` — secret resolution, KMS envelope encryption, JIT injection
- `07-environment-profiles.md` — repo env profiles + Detective/Builder/Verifier setup agents
- `08-agent-runtime.md` — in-sandbox FastAPI runtime: tool loop, OpenAI calls, event bridge
- `09-sandbox-providers.md` — `SandboxProvider` port + Docker/Modal/Daytona/K8s adapters
- `10-durable-queues.md` — run queue, alarm watchdogs, ack/retry, lifecycle FSM, cancellation cascade
- `11-event-stream.md` — event schema, WebSocket hub, SSE fan-out, webhook signer
- `12-evals.md` — eval registry, grader loop, verdict injection, bindings
- `13-storage-layer.md` — virtual agent filesystem (policies/memories/skills/runs/artifacts)
- `14-api-routes.md` — full control-plane FastAPI router list (v1 surface)
- `15-ui-contracts.md` — the 5 product pages + their data contracts (TS-shape sketches)
- `16-test-harness.md` — pytest layout, auth fixtures, mock providers, scenario library

## Conventions every fan-out file MUST follow

- **Language:** Python 3.12 + FastAPI + Pydantic v2 + `asyncio`. SQL shown as DDL. UI snippets shown as TS-shape interfaces.
- **Imports:** `from fastapi import FastAPI, APIRouter, Depends, HTTPException, Request, Response`, `from pydantic import BaseModel, Field`, `from typing import ...`, `import asyncpg`/`import redis.asyncio` where the storage matters.
- **Tenant scoping:** every model carries `tenant_id: str`. Every router depends on `current_actor` (resolved session or API key) and `current_tenant` (the resolved org). No unscoped queries.
- **Durable execution:** every state-changing op is idempotent (idempotency key), every external effect is ack-confirmed, every long-running op is resumable from a sequence cursor.
- **Auth precedence** (matches the real codebase): `x-api-key` → `Authorization: Bearer` → session cookie. `resolveContext()` is the single org resolver.
- **Cross-references:** each file links siblings with relative paths (`./02-data-models.md`, etc.) and links back to the source design doc.
- **No real secrets.** Pseudocode only. Tokens are shown as `ak_live_*`, `ghs_*`, `run_*`, `model_proxy_*`.
- **Sections per file:** (1) Purpose, (2) Data shapes, (3) FastAPI pseudocode, (4) Durable-cue mechanics, (5) Auth/tenant enforcement, (6) Failure modes + tests, (7) Cross-references.
- **Length:** ~250–400 lines each. Substantial but bounded.

## Generation strategy

Single parallel `task` batch of 16 agents (one per fan-out file). Each agent gets:
- this `_PLAN.md` content (the shared contract),
- the relevant slice pointers into the source design doc,
- the output path,
- the convention block above.

After the batch returns, the orchestrator writes the 4 integration files (README, architecture, glossary, walkthrough) that reference every fan-out file, then verifies cross-links and the auth-flow testability claim.

## Acceptance

- All 21 files exist under `docs/background-agent-pseudocode/`.
- Every fan-out file has FastAPI pseudocode, Pydantic models, and at least one durable-cue mechanic.
- The auth flow is traceable: signup → cookie → create API key → spawn run → stream events → cancel, all from the pseudocode in `04` + `14` + `10` + `11`.
- Every file cross-links at least two siblings; `README.md` links all 20.
- `17-end-to-end-walkthrough.md` reads as a single narrated happy path that names the file/section behind each step.
