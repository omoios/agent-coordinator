# Control Plane API Router Map (v1)

## 1. Purpose

This file is the canonical map of the v1 FastAPI surface for the control plane. It enumerates every router the public API, sandbox runtime, and internal services call: `/v1/auth/*`, `/v1/github/*`, `/v1/repos/*`, `/v1/environments/*`, `/v1/secrets/*`, `/v1/api-keys/*`, `/v1/agent-runs` (+ lifecycle sub-paths), `/v1/evals/*`, `/v1/storage/*`, `/v1/webhooks/github`, `/internal/agent-runs/:id/bootstrap`, `/internal/model/responses`, and `/health`. Each route is specified with method, path, auth requirement, request/response Pydantic shapes, idempotency behavior, and tenant-scoping guarantees.

The router layer is intentionally thin: it validates input, resolves the `Actor` and `TenantContext` via a single typed dependency chain (`require_auth -> resolve_context -> current_tenant`), delegates to the service modules described in the sibling files, and emits the durable cues (idempotency keys, ack-required events, sequence cursors, alarm-driven watchdogs) the rest of the platform consumes. No business logic lives here — the routers exist to enforce the cross-cutting invariants (auth precedence `x-api-key -> Bearer -> cookie`, tenant isolation on every query, idempotency on every write) that the platform's multi-tenant safety depends on.

## 2. Data shapes

These extend the shared contracts in [`./shared-contracts.md`](./shared-contracts.md) (re-exported by [`./02-data-models.md`](./02-data-models.md)) without redefining `Actor`, `TenantContext`, `AgentRunContract`, or `AgentEvent`.

```python
# routers/_shapes.py — request/response bodies only (full models live in 02-data-models.md)
from pydantic import BaseModel, Field
from datetime import datetime
from typing import Literal

class ApiKeyCreateReq(BaseModel):
    name: str; scopes: set[str] = Field(default_factory=set)
    expires_at: datetime | None = None
class ApiKeyResp(BaseModel):
    id: str; name: str; scopes: set[str]; prefix: str  # "ak_live_abc..."
    secret: str | None = None; created_at: datetime    # secret returned ONCE at creation
    revoked_at: datetime | None = None

class RepoResp(BaseModel):
    repo_id: str; tenant_id: str; full_name: str
    installation_id: str; default_branch: str; last_synced_at: datetime | None
class SyncResp(BaseModel):
    repo_id: str; synced_repos: int; cursor: str | None  # null when finished

class EnvUpsertReq(BaseModel):
    repo_id: str; profile_name: str; base_image: str
    setup_commands: list[str] = Field(default_factory=list)
class EnvValidateResp(BaseModel):
    environment_id: str; ok: bool; findings: list[dict]

class SecretUpsertReq(BaseModel):
    name: str; value: str; scopes: set[str]  # envelope handled in 06-secrets-service.md
class SecretResp(BaseModel):  # value NEVER returned by the router
    name: str; scopes: set[str]; rotated_at: datetime
class RunCreateReq(BaseModel):
    repo: str; environment: str; base_branch: str; task: str
    agent_mode: Literal["draft_pr", "ask", "apply"]; model: dict  # ModelConfig
    allowed_secret_refs: list[str] = Field(default_factory=list)
class RunCreateResp(BaseModel):
    run_id: str; status: Literal["queued"]
    stream_url: str  # "/v1/agent-runs/{id}/events"
class ApprovalReq(BaseModel):
    approved: bool; reason: str | None = None
class RunMessageReq(BaseModel):
    text: str; trace_id: str

class EvalCreateReq(BaseModel):
    name: str; grader_ref: str; bindings: list[str]
class EvalRunResp(BaseModel):
    eval_run_id: str; run_id: str
    verdict: Literal["pass", "fail", "warn", "pending"]

class VectorSearchReq(BaseModel):
    query: str; top_k: int = 5
    scope: Literal["workspace", "memory", "skills"]
```

```sql
-- route-relevant DDL; full schema in 02-data-models.md
CREATE TABLE IF NOT EXISTS idempotency_keys (
  tenant_id TEXT NOT NULL, key TEXT NOT NULL, endpoint TEXT NOT NULL,
  response JSONB NOT NULL, status_code INT NOT NULL,  -- cached 200 body
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,    -- TTL 24h
  PRIMARY KEY (tenant_id, key)
);
CREATE TABLE IF NOT EXISTS event_cursors (
  tenant_id TEXT NOT NULL, run_id TEXT NOT NULL, consumer_id TEXT NOT NULL,
  last_seq BIGINT NOT NULL, last_ack_seq BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id, consumer_id)
);
```

## 3. FastAPI pseudocode

```python
# app/main.py — router wiring
from fastapi import FastAPI
from routers import (auth, github, repos, environments, secrets, api_keys,
                     agent_runs, evals, storage, webhooks, internal, health)

def create_app() -> FastAPI:
    app = FastAPI(title="agent-coordinator", version="1.0")
    app.include_router(health.router)                              # /health
    app.include_router(auth.router,         prefix="/v1/auth")
    app.include_router(github.router,       prefix="/v1/github")
    app.include_router(repos.router,        prefix="/v1/repos")
    app.include_router(environments.router, prefix="/v1/environments")
    app.include_router(secrets.router,      prefix="/v1/secrets")
    app.include_router(api_keys.router,     prefix="/v1/api-keys")
    app.include_router(agent_runs.router,   prefix="/v1/agent-runs")
    app.include_router(evals.router,        prefix="/v1/evals")
    app.include_router(storage.router,      prefix="/v1/storage")
    app.include_router(webhooks.router,     prefix="/v1/webhooks")
    app.include_router(internal.router)                            # /internal/*
    return app
app = create_app()
```

```python
# routers/_deps.py — the SINGLE typed DI chain: require_auth -> resolve_context -> current_tenant
from fastapi import Depends, Header, Request, HTTPException, Cookie, status
from typing import Annotated
from .services import auth_svc, tenant_svc

async def require_auth(request: Request,
    x_api_key: Annotated[str | None, Header(alias="x-api-key")] = None,
    authorization: Annotated[str | None, Header()] = None,
    session: Annotated[str | None, Cookie(alias="better-auth.session_token")] = None):
    if x_api_key and x_api_key.startswith("ak_live_"):
        return await auth_svc.resolve_api_key(x_api_key, request)
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        if token.startswith("run_"):
            return await auth_svc.resolve_run_token(token)        # sandbox actor
        if token.startswith("model_proxy_"):
            return await auth_svc.resolve_model_proxy_token(token)
        return await auth_svc.resolve_session_jwt(token)
    if session:
        return await auth_svc.resolve_session_cookie(session)
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "missing credentials")

async def resolve_context(actor = Depends(require_auth)):
    """SINGLE org resolver: valid activeOrganizationId else earliest membership else auto-personal."""
    ctx = await tenant_svc.resolve_context(actor)
    if ctx is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "no tenant membership")
    return ctx

async def current_tenant(ctx = Depends(resolve_context)) -> str:
    return ctx.tenant_id

def require_scopes(*scopes: str):  # scoped dependency factory
    async def _check(ctx = Depends(resolve_context)):
        missing = set(scopes) - ctx.scopes
        if missing:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"missing scopes: {missing}")
        return ctx
    return _check

IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key")]
TenantDep = Annotated[str, Depends(current_tenant)]
```

```python
# routers/auth.py — /v1/auth/*
router = APIRouter(tags=["auth"])
@router.get("/login/github")
async def login_github(request: Request, return_to: str | None = None):
    return await auth_svc.begin_github_oauth(request, return_to)
@router.get("/callback/github")
async def callback_github(code: str, state: str, request: Request):
    return await auth_svc.finish_github_oauth(code, state, request)
@router.post("/install/github")
async def install_github(installation_id: str, actor=Depends(require_auth)):
    return await auth_svc.provision_installation(installation_id, actor)
@router.post("/logout")
async def logout(actor=Depends(require_auth)): return await auth_svc.logout(actor)
@router.get("/me")
async def me(actor=Depends(require_auth), tenant_id: TenantDep):
    return await auth_svc.me(actor, tenant_id)
```

```python
# routers/github.py, repos.py, environments.py, secrets.py, api_keys.py — compact
# (each GET depends on TenantDep; mutating routes add require_scopes(...) + IdempotencyKey)
github = APIRouter(tags=["github"])
@github.get("/installations"); @github.get("/installations/{iid}/repositories")

repos = APIRouter(tags=["repos"])
@repos.get("")                       # list, ?cursor
@repos.get("/{repo_id}")             # get
@repos.post("/{repo_id}/sync", dependencies=[Depends(require_scopes("repos:write"))])

environments = APIRouter(tags=["environments"])
EW = Depends(require_scopes("envs:write"))
@environments.get("")
@environments.post("", dependencies=[EW]); @environments.put("/{env_id}", dependencies=[EW])
@environments.delete("/{env_id}", dependencies=[EW])
@environments.post("/{env_id}/validate-setup")         # runs Detective agent
@environments.post("/{env_id}/setup-runs", dependencies=[EW])

secrets = APIRouter(tags=["secrets"])
SS = Depends(require_scopes("secrets:write")); SR = Depends(require_scopes("secrets:rotate"))
@secrets.get("")                                       # metadata only (never values)
@secrets.post("", dependencies=[SS]); @secrets.delete("/{name}", dependencies=[SS])
@secrets.post("/{name}/rotate", dependencies=[SR])

api_keys = APIRouter(tags=["api-keys"])
KW = Depends(require_scopes("apikeys:write"))
@api_keys.get("")
@api_keys.post("", dependencies=[KW])  # returns secret ONCE
@api_keys.post("/{key_id}/revoke", dependencies=[KW])
```

```python
# routers/agent_runs.py — the lifecycle surface (showcase)
from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import StreamingResponse
router = APIRouter(tags=["agent-runs"])

@router.post("", status_code=status.HTTP_202_ACCEPTED,
             dependencies=[Depends(require_scopes("runs:write"))])
async def create_run(body: RunCreateReq, tenant_id: TenantDep, idem: IdempotencyKey):
    return await runs_svc.enqueue(body, tenant_id, idem)   # same idem -> same run_id

@router.get("")
async def list_runs(tenant_id: TenantDep, status_filter: str | None = None, cursor: str | None = None, limit: int = 50): ...
@router.get("/{run_id}")
async def get_run(run_id: str, tenant_id: TenantDep): ...

@router.post("/{run_id}/cancel", dependencies=[Depends(require_scopes("runs:write"))])
async def cancel_run(run_id: str, tenant_id: TenantDep, idem: IdempotencyKey):
    return await runs_svc.request_cancel(run_id, tenant_id, idem)

@router.get("/{run_id}/events")
async def stream_events(run_id: str, request: Request, tenant_id: TenantDep, last_seq: int | None = None):
    async def gen():  # SSE; replay from last_ack_seq+1, ack via POST .../events/ack
        async for ev in events_svc.replay_and_subscribe(run_id, tenant_id, last_seq):
            if await request.is_disconnected(): break
            yield f"id: {ev.sequence}\nevent: {ev.event_type}\ndata: {ev.model_dump_json()}\n\n"
    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

@router.post("/{run_id}/approvals/{approval_id}")
async def decide_approval(run_id: str, approval_id: str, body: ApprovalReq, tenant_id: TenantDep, idem: IdempotencyKey):
    return await approvals_svc.decide(run_id, approval_id, body, tenant_id, idem)
@router.post("/{run_id}/messages", dependencies=[Depends(require_scopes("runs:write"))])
async def post_message(run_id: str, body: RunMessageReq, tenant_id: TenantDep, idem: IdempotencyKey):
    return await runs_svc.inject_user_message(run_id, body, tenant_id, idem)
```

```python
# routers/evals.py, storage.py — compact (all depend on TenantDep; writes on require_scopes)
evals = APIRouter(tags=["evals"])
W = Depends(require_scopes("evals:write"))
@evals.get(""); @evals.post("", dependencies=[W])
@evals.post("/{eval_id}/bindings", dependencies=[W]); @evals.post("/{eval_id}/run", dependencies=[W])
@evals.get("/{eval_id}/runs/{run_id}")

storage = APIRouter(tags=["storage"])
SR = Depends(require_scopes("storage:read")); SW = Depends(require_scopes("storage:write"))
@storage.post("/files", dependencies=[SW])
@storage.get("/files", dependencies=[SR]); @storage.get("/files/{path:path}", dependencies=[SR])
@storage.post("/vector-search", dependencies=[SR]); @storage.get("/memory-candidates", dependencies=[SR])
```

```python
# routers/webhooks.py — github webhook ingest (HMAC-signed, NOT user-auth)
router = APIRouter(tags=["webhooks"])
@router.post("/github")
async def github_webhook(request: Request,
                         x_hub_signature_256: Annotated[str, Header()],
                         x_github_event: Annotated[str, Header()]):
    # NO require_auth: HMAC verified against the App webhook secret
    return await webhooks_svc.ingest(request, x_hub_signature_256, x_github_event)
```

```python
# routers/internal.py — sandbox-only endpoints (run_token / model_proxy_token auth)
router = APIRouter(tags=["internal"])
@router.post("/internal/agent-runs/{run_id}/bootstrap")
async def bootstrap(run_id: str, actor=Depends(require_auth)):
    # actor.kind == "sandbox"; returns signed AgentRunContract + JIT secrets (see ./03-run-contract.md)
    return await runs_svc.bootstrap(run_id, actor)

@router.post("/internal/model/responses")
async def model_proxy(request: Request, actor=Depends(require_auth)):
    # actor carries model_proxy_* token; stream passthrough to provider.
    return await model_svc.proxy(request, actor)

```python
# routers/health.py — no auth, used by the load balancer
router = APIRouter(tags=["health"])
@router.get("/health")
async def health(): return {"status": "ok"}
```

## 4. Durable-cue mechanics

The router layer is the **point of issue** for four durable cues; services carry them forward.
- **Idempotency keys.** Every state-changing write accepts `Idempotency-Key`. The `idempotency_keys` table (Section 2) is keyed `(tenant_id, key)`. First request executes and caches `(response, status_code)` with a 24h TTL; replays return the cached body without re-executing side effects. A retried `POST /v1/agent-runs` with the same key returns the same `run_id` even if the run has since progressed past `queued`.
- **Ack-required events.** Critical lifecycle events (`run.completed`, `run.failed`, diff `tool.output`, `pr.opened`) carry an `ackId` in the SSE stream. The client POSTs `last_seq` to `/v1/agent-runs/{id}/events/ack`; the router updates `event_cursors.last_ack_seq`. Until acked, the event hub ([`./11-event-stream.md`](./11-event-stream.md)) re-emits on a backoff.
- **Sequence cursors.** `GET /{run_id}/events?last_seq=N` replays from `last_ack_seq + 1` — the resume point after a client reconnect. Exactly-once in spirit, at-least-once in delivery. Webhook fan-out uses the same cursor keyed by `(tenant_id, run_id, consumer_id)`.
- **Alarm-driven watchdogs (no sleep loops).** The router does not poll. `POST /{run_id}/cancel` enqueues a `cancel_requested` event; the durable queue in [`./10-durable-queues.md`](./10-durable-queues.md) arms alarms (`exec_timeout=5min`, `heartbeat_stale=1min`, `inactivity=30min`) that drive the FSM transition `running -> cancelling -> destroyed` independently of any HTTP request.

## 5. Auth & tenant enforcement

Concrete walk-through for `POST /v1/agent-runs` — the highest-stakes endpoint.

```python
@router.post("", status_code=status.HTTP_202_ACCEPTED)
async def create_run(
    body: RunCreateReq,
    request: Request,
    idem: IdempotencyKey,                                   # 1. dedupe
    ctx: TenantContext = Depends(require_scopes("runs:write")),  # 2+3+4 chain
):
    cached = await idem_svc.lookup(ctx.tenant_id, idem)     # (1) replay BEFORE work
    if cached: return cached
    # (2) Tenant scoping already enforced: ctx.tenant_id is the ONLY tenant
    #     this request can touch. body carries NO tenant_id field — it is
    #     injected below, never trusted from the client.
    if ctx.actor.kind not in ("user", "api_key"):
        raise HTTPException(403, "sandbox actors cannot spawn runs")
    await auth_svc.assert_live(ctx.actor)                   # (3) not revoked mid-request
    # (4) Cross-resource authz: repo + env + secret refs must belong to
    #     ctx.tenant_id; runs_svc is forbidden from taking any other tenant_id.
    run = await runs_svc.enqueue(body, ctx.tenant_id, idem, ctx.actor)
    await idem_svc.cache(ctx.tenant_id, idem, run, "/v1/agent-runs", 202)  # (5) cache
    return run
```

Two invariants make this safe: **(a)** no request body field named `tenant_id` is ever honored — the value comes exclusively from the resolved `TenantContext`, so a client cannot escalate by passing a foreign tenant; **(b)** `runs_svc.enqueue`'s signature takes `tenant_id` as a positional arg with no default, forcing every caller through the resolver.

## 6. Failure modes & tests

```python
# tests/test_api_routes.py — pytest + httpx.AsyncClient, ASGI transport
import pytest, httpx
from app.main import app

@pytest.fixture
async def client():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://test") as c:
        yield c

@pytest.mark.asyncio
async def test_unauthenticated_request_rejected(client):
    """No x-api-key, no Bearer, no cookie -> 401."""
    r = await client.post("/v1/agent-runs", json={"repo": "acme/x", "task": "..."})
    assert r.status_code == 401
    assert r.json()["error"] == "missing credentials"

@pytest.mark.asyncio
async def test_tenant_isolation_cannot_be_overridden(client, mock_api_key):
    """A client-sent tenant_id MUST be ignored; runs are invisible cross-tenant."""
    headers = {"x-api-key": "ak_live_tenant_a", "Idempotency-Key": "k-1"}
    body = {"repo": "acme/x", "task": "...", "tenant_id": "tenant_B"}  # escalation attempt
    r = await client.post("/v1/agent-runs", json=body, headers=headers)
    assert r.status_code == 202
    run_id = r.json()["run_id"]
    got = await client.get(f"/v1/agent-runs/{run_id}",
                           headers={"x-api-key": "ak_live_tenant_B"})
    assert got.status_code == 404  # invisible from tenant_B

@pytest.mark.asyncio
async def test_idempotency_replay_returns_same_run_id(client, mock_api_key):
    """Same Idempotency-Key on retry returns cached 202 + identical run_id, one enqueue."""
    headers = {"x-api-key": "ak_live_tenant_a", "Idempotency-Key": "k-2"}
    body = {"repo": "acme/x", "task": "fix tests", "environment": "staging",
            "base_branch": "main", "agent_mode": "draft_pr", "model": {}}
    r1 = await client.post("/v1/agent-runs", json=body, headers=headers)
    r2 = await client.post("/v1/agent-runs", json=body, headers=headers)  # retry
    assert r1.status_code == r2.status_code == 202
    assert r1.json()["run_id"] == r2.json()["run_id"]
    assert await enqueue_count() == 1

@pytest.mark.asyncio
async def test_sse_cursor_resume_skips_acked(client, mock_run_with_events):
    """Reconnect with ?last_seq=N replays only events after N."""
    headers = {"x-api-key": "ak_live_tenant_a"}
    async with client.stream("GET", f"/v1/agent-runs/{mock_run_with_events}/events",
                             params={"last_seq": 5}, headers=headers) as s:
        seqs = []
        async for line in s.aiter_lines():
            if line.startswith("id: "): seqs.append(int(line[4:]))
    assert min(seqs) >= 6  # nothing at or before the cursor is re-sent

@pytest.mark.asyncio
async def test_webhook_endpoint_requires_hmac_not_session(client):
    """Webhooks are HMAC-signed; a valid user cookie must NOT authenticate them."""
    headers = {"Cookie": "better-auth.session_token=user_session_xyz"}  # no HMAC
    r = await client.post("/v1/webhooks/github", headers=headers, json={"zen": "hi"})
    assert r.status_code == 401
```

## 7. Cross-references

**Sibling files in this pack:**
- [`./02-data-models.md`](./02-data-models.md) — full Pydantic + SQL schema (router bodies extend these).
- [`./03-run-contract.md`](./03-run-contract.md) — signed `AgentRunContract` returned by `/internal/agent-runs/{id}/bootstrap`.
- [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — Better Auth bridge, `ak_live_*` lifecycle, scope catalog used by `require_scopes`.
- [`./05-github-integration.md`](./05-github-integration.md) — OAuth callback + App install + webhook HMAC verification.
- [`./06-secrets-service.md`](./06-secrets-service.md) — KMS envelope encryption behind `/v1/secrets/*`.
- [`./07-environment-profiles.md`](./07-environment-profiles.md) — Detective/Builder/Verifier agents behind `validate-setup` and `setup-runs`.
- [`./10-durable-queues.md`](./10-durable-queues.md) — run queue, FSM transitions, cancellation cascade.
- [`./12-evals.md`](./12-evals.md) — registry + grader behind `/v1/evals/*`.

**Source design doc:** [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) — spawning API (lines 2742–2798), event schema and storage split (lines 22585–22655).
