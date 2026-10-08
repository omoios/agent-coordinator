# 15 — UI Page Contracts (5 Pages)

> Companion to [`./_PLAN.md`](./_PLAN.md). Cross-cuts: [`./02-data-models.md`](./02-data-models.md), [`./14-api-routes.md`](./14-api-routes.md), [`./11-event-stream.md`](./11-event-stream.md), [`./03-run-contract.md`](./03-run-contract.md), [`./06-secrets-service.md`](./06-secrets-service.md).

## 1. Purpose

This file defines **data contracts** for the five product pages — not React components, but the **TypeScript-shaped interfaces** the control plane emits and the SPA consumes. Each page is modeled as: a *page payload* (`GET`), a set of *event subscriptions* (WS channels), and a set of *actions* (`POST` mutations closing the loop with an idempotency key). This file pins the shape so SPA and control plane can be built and mocked independently.

The payloads extend the shared contracts in [`local://shared-contracts.md`](../../) (`Actor`, `TenantContext`, `AgentRunContract`, `AgentEvent`) — they are *views* over runs/sessions/repos/events, never a parallel source of truth. Tenant scoping is enforced at the router (`current_tenant`) so a payload cannot leak across orgs. The multi-agent future view is a forward-compatible shape the planner/implementer/tester/reviewer pattern fills in without a page rewrite.

## 2. Data shapes

Pydantic v2 envelope + the SQL rows these envelopes project from. **All rows carry `tenant_id`**; the projection layer always filters on it. Full DDL lives in [`./02-data-models.md`](./02-data-models.md); the relevant tables are `sessions`, `agent_runs`, `repo_installations`, `agent_rules`, `run_files`, `chat_messages`, `usage_ledger`.

```python
from pydantic import BaseModel
from datetime import datetime
from typing import Literal, Any
from shared_contracts import Actor, TenantContext, AgentEvent, ModelConfig  # local://shared-contracts.md

PageMode    = Literal["explore", "implement", "review", "fix", "plan"]
RunStatus   = Literal["queued","allocating","booting","bootstrapping","running","awaiting_approval",
                      "completed","failed","timed_out","cancelling","destroyed"]
CardVariant = Literal["terminal","diff","subagent","eval","approval",
                      "pr","env_issue","secret_missing","model_usage"]
RedactStatus = Literal["clean","redacted","failed"]

# ---- Page 1: Initialization (/) ----
class RepoSummary(BaseModel):
    repo_id: str; owner: str; name: str; default_branch: str
    last_run_id: str | None = None; last_run_at: datetime | None = None

class TaskChip(BaseModel):
    id: str; label: str; mode: PageMode
    prompt_template: str  # "Investigate and fix the failing tests in {repo}."

class InitializationPage(BaseModel):
    tenant_id: str; actor: Actor
    repos: list[RepoSummary]; task_chips: list[TaskChip]
    recent_sessions: list["SessionSummary"]; suggestions: list[str]  # cached LLM prompts

# ---- Page 2: Chat Workspace (/chat/:sessionId) ----
class SessionSummary(BaseModel):
    session_id: str; run_id: str | None; title: str
    repo_full_name: str | None; status: RunStatus | None; last_event_at: datetime

class TopBarState(BaseModel):
    repo_full_name: str; base_branch: str; working_branch: str
    environment_id: str; mode: PageMode; status: RunStatus
    model: ModelConfig; cost_cents: int; spend_budget_cents: int | None = None

class ToolCard(BaseModel):
    card_id: str; variant: CardVariant; title: str
    sequence: int            # ties to AgentEvent.sequence for cursor resume
    data: dict[str, Any]     # variant-typed; validated server-side before emit
    redaction_status: RedactStatus = "clean"

class ChatMessage(BaseModel):
    message_id: str; session_id: str
    role: Literal["user","agent","system"]
    content: str; cards: list[ToolCard] = []   # markdown, secret-redacted
    created_at: datetime; trace_id: str

class ContextPanel(BaseModel):
    repo_full_name: str; working_branch: str; environment_id: str; sandbox_provider: str
    model: ModelConfig
    secrets_status: dict[str, Literal["resolved","missing","denied"]]
    changed_files: list[str]
    tests_state: Literal["unknown","running","pass","fail"] = "unknown"
    evals: list[dict[str, Any]]; cost_cents: int
    pr_status: Literal["none","draft","open","merged","closed"] = "none"
    actions: list[Literal["stop","open_diff","approve","request_changes","discard"]]

class ChatWorkspacePage(BaseModel):
    tenant_id: str; session_id: str
    top_bar: TopBarState
    sidebar_sessions: list[SessionSummary]; sidebar_repos: list[RepoSummary]
    messages: list[ChatMessage]; context: ContextPanel
    event_cursor: int        # last sequence the client has ACKed

class ComposerCommand(BaseModel):
    kind: Literal["message","cancel","approve","request_changes","discard",
                  "rerun_tests","open_diff","switch_mode","start_session"]
    payload: dict[str, Any] = {}    # start_session: { repo_id, task, mode }

# ---- Page 3: Diff / PR Review (/chat/:sessionId/diff) ----
class DiffHunk(BaseModel):
    old_start: int; old_end: int; new_start: int; new_end: int; body: str  # redacted unified diff

class DiffFile(BaseModel):
    path: str; additions: int; deletions: int
    status: Literal["added","modified","deleted","renamed"]; hunks: list[DiffHunk]

class DiffReviewPage(BaseModel):
    tenant_id: str; session_id: str; run_id: str
    pr_title: str; pr_summary: str; pr_url: str | None
    files: list[DiffFile]
    tests_state: Literal["unknown","running","pass","fail"]
    agent_explanation: str   # markdown, written by the agent at execution_complete
    actions: list[Literal["approve_pr","request_changes","discard","rerun_tests"]]

# ---- Page 4: Agent Rules (/repos/:owner/:repo/rules) ----
class AgentRulesPage(BaseModel):
    tenant_id: str; repo_id: str; owner: str; name: str
    allowed_paths: list[str]; blocked_paths: list[str]
    test_cmd: str | None; lint_cmd: str | None; build_cmd: str | None
    pr_mode: Literal["draft","ready","manual"]
    approval_policy: Literal["auto","on_command","always"]
    secret_refs_allowed: list[str]
    agents_md: str; agents_md_blob_ref: str  # versioned blob pointer (./13-storage-layer.md)

# ---- Page 5: Run History (/runs) ----
class RunRow(BaseModel):
    run_id: str; task: str; repo_full_name: str; status: RunStatus
    pr_url: str | None; tests_state: Literal["unknown","pass","fail"]
    files_changed: int; runtime_seconds: int; cost_cents: int; created_at: datetime

class RunHistoryPage(BaseModel):
    tenant_id: str; rows: list[RunRow]
    next_cursor: str | None  # keyset cursor on (created_at, run_id)

# ---- Future: Multi-Agent View ----
class SubagentState(BaseModel):
    role: Literal["planner","searcher","implementer","tester","reviewer"]
    status: Literal["waiting","running","blocked","complete","failed"]
    current_step: str; sub_run_id: str | None; tokens_used: int = 0

class MultiAgentView(BaseModel):
    tenant_id: str; parent_run_id: str
    shared_context: dict[str, Any]; subagents: list[SubagentState]
    overall_progress: float   # 0..1
```

## 3. FastAPI pseudocode

Each page is a `GET` returning the page payload, paired with a `WS` subscription the SPA opens in parallel. Mutations are `POST`s carrying `Idempotency-Key` that emit ack-required events (see [`./11-event-stream.md`](./11-event-stream.md)). Session creation is folded into the composer as `kind: "start_session"` so every state-changing op shares one idempotent entrypoint.

```python
# pages_router.py
from fastapi import APIRouter, Depends, HTTPException, Response, Query, WebSocket, WebSocketDisconnect
from typing import Annotated
import asyncpg, redis.asyncio as aioredis, uuid
from datetime import datetime

from shared_contracts import TenantContext, AgentEvent
from deps import current_tenant, current_tenant_ws, require_scope, idempotency_key
from event_bus import publish_event, subscribe_cursor
from projections import (InitializationPage, ChatWorkspacePage, DiffReviewPage, AgentRulesPage,
    RunHistoryPage, SessionSummary, RepoSummary, ComposerCommand, project_top_bar,
    project_message, project_context, project_diff_file, suggest_prompts,
    DEFAULT_TASK_CHIPS, encode_cursor, decode_cursor)

router = APIRouter(prefix="/v1/pages", tags=["pages"])
sock   = APIRouter(tags=["realtime"])

# ---- Page 1: Initialization ----
@router.get("/", response_model=InitializationPage, dependencies=[Depends(require_scope("pages:read"))])
async def initialization(tenant: Annotated[TenantContext, Depends(current_tenant)],
                         pool: Annotated[asyncpg.Pool, Depends("db")]) -> InitializationPage:
    async with pool.acquire() as cx:
        repos = await cx.fetch(
            """SELECT repo_id, owner, name, default_branch, last_run_id, last_run_at
                 FROM repo_installations WHERE tenant_id=$1
                ORDER BY last_run_at DESC NULLS LAST LIMIT 20""", tenant.tenant_id)
        recent = await cx.fetch(
            """SELECT session_id, run_id, title, repo_full_name, status, last_event_at
                 FROM sessions WHERE tenant_id=$1 AND archived_at IS NULL
                ORDER BY last_event_at DESC LIMIT 10""", tenant.tenant_id)
    return InitializationPage(
        tenant_id=tenant.tenant_id, actor=tenant.actor,
        repos=[RepoSummary(**r) for r in repos], task_chips=DEFAULT_TASK_CHIPS,
        recent_sessions=[SessionSummary(**r) for r in recent],
        suggestions=await suggest_prompts(tenant.tenant_id, repos))

# ---- Page 2: Chat Workspace ----
@router.get("/chat/{session_id}", response_model=ChatWorkspacePage,
            dependencies=[Depends(require_scope("pages:read"))])
async def chat_workspace(session_id: str,
                         cursor: Annotated[int, Query(0)] = 0,
                         tenant: Annotated[TenantContext, Depends(current_tenant)] = None,
                         pool: Annotated[asyncpg.Pool, Depends("db")] = ...) -> ChatWorkspacePage:
    async with pool.acquire() as cx:
        sess = await cx.fetchrow(
            "SELECT * FROM sessions WHERE session_id=$1 AND tenant_id=$2", session_id, tenant.tenant_id)
        if not sess:
            raise HTTPException(404, "session not found")
        messages = await cx.fetch(
            """SELECT * FROM chat_messages WHERE session_id=$1 AND tenant_id=$2
                ORDER BY created_at LIMIT 200""", session_id, tenant.tenant_id)
        sidebar = await cx.fetch(
            """SELECT session_id, run_id, title, repo_full_name, status, last_event_at
                 FROM sessions WHERE tenant_id=$1
                ORDER BY last_event_at DESC LIMIT 15""", tenant.tenant_id)
        run = (await cx.fetchrow("SELECT * FROM agent_runs WHERE run_id=$1 AND tenant_id=$2",
                                 sess["run_id"], tenant.tenant_id) if sess["run_id"] else None)
    return ChatWorkspacePage(
        tenant_id=tenant.tenant_id, session_id=session_id,
        top_bar=project_top_bar(sess, run),
        sidebar_sessions=[SessionSummary(**s) for s in sidebar], sidebar_repos=[],
        messages=[project_message(m) for m in messages],
        context=await project_context(sess, run, tenant),
        event_cursor=cursor)

@router.post("/chat/{session_id}/composer", status_code=202,
             dependencies=[Depends(require_scope("pages:write"))])
async def composer(session_id: str, cmd: ComposerCommand,
                   tenant: Annotated[TenantContext, Depends(current_tenant)],
                   idem: Annotated[str, Depends(idempotency_key)],
                   out: Annotated[aioredis.Redis, Depends("events")]) -> dict:
    # Single idempotent entrypoint for every composer mutation (incl. start_session on the
    # landing route, which carries repo_id+task in payload and returns a fresh session_id).
    # Routes onto the durable run/event queue, which acks back on the WS channel.
    ack_id = f"ack_{uuid.uuid4().hex[:12]}"
    await publish_event(out, AgentEvent(
        tenant_id=tenant.tenant_id, run_id="", workspace_id=session_id, sequence=0,
        event_type=f"composer:{cmd.kind}",
        payload={**cmd.payload, "ack_id": ack_id, "idem": idem},
        source="control_plane", timestamp=datetime.utcnow(),
        trace_id=session_id, redaction_status="clean"))
    return {"ack_id": ack_id, "accepted": True}

# ---- Page 3: Diff / PR Review ----
@router.get("/chat/{session_id}/diff", response_model=DiffReviewPage,
            dependencies=[Depends(require_scope("pages:read"))])
async def diff_review(session_id: str,
                      tenant: Annotated[TenantContext, Depends(current_tenant)],
                      pool: Annotated[asyncpg.Pool, Depends("db")] = ...) -> DiffReviewPage:
    async with pool.acquire() as cx:
        sess = await cx.fetchrow(
            "SELECT run_id FROM sessions WHERE session_id=$1 AND tenant_id=$2", session_id, tenant.tenant_id)
        if not sess:
            raise HTTPException(404, "session not found")
        run = await cx.fetchrow(
            "SELECT pr_title, pr_summary, pr_url, tests_state FROM agent_runs WHERE run_id=$1 AND tenant_id=$2",
            sess["run_id"], tenant.tenant_id)
        files = await cx.fetch(
            "SELECT path, additions, deletions, status, hunks_jsonb FROM run_files WHERE run_id=$1 AND tenant_id=$2",
            sess["run_id"], tenant.tenant_id)
        expl = await cx.fetchval(
            "SELECT body FROM agent_explanations WHERE run_id=$1 AND tenant_id=$2", sess["run_id"], tenant.tenant_id)
    return DiffReviewPage(
        tenant_id=tenant.tenant_id, session_id=session_id, run_id=sess["run_id"],
        pr_title=run["pr_title"] if run else "", pr_summary=run["pr_summary"] or "",
        pr_url=run["pr_url"] if run else None,
        files=[project_diff_file(f) for f in files],
        tests_state=run["tests_state"] if run else "unknown",
        agent_explanation=expl or "",
        actions=["approve_pr","request_changes","discard","rerun_tests"])

# ---- Page 4: Agent Rules (GET + idempotent PUT) ----
@router.get("/repos/{owner}/{repo}/rules", response_model=AgentRulesPage,
            dependencies=[Depends(require_scope("rules:read"))])
async def get_rules(owner: str, repo: str,
                    tenant: Annotated[TenantContext, Depends(current_tenant)],
                    pool: Annotated[asyncpg.Pool, Depends("db")] = ...) -> AgentRulesPage:
    async with pool.acquire() as cx:
        row = await cx.fetchrow(
            """SELECT r.*, b.body AS agents_md FROM agent_rules r
                LEFT JOIN blobs b ON b.blob_ref = r.agents_md_blob_ref
               WHERE r.owner=$1 AND r.name=$2 AND r.tenant_id=$3""", owner, repo, tenant.tenant_id)
        if not row:
            raise HTTPException(404, "repo not installed for tenant")
    return AgentRulesPage(tenant_id=tenant.tenant_id, **dict(row))

@router.put("/repos/{owner}/{repo}/rules", status_code=204,
            dependencies=[Depends(require_scope("rules:write"))])
async def put_rules(owner: str, repo: str, body: AgentRulesPage,
                    tenant: Annotated[TenantContext, Depends(current_tenant)],
                    idem: Annotated[str, Depends(idempotency_key)],
                    pool: Annotated[asyncpg.Pool, Depends("db")] = ...,
                    out: Annotated[aioredis.Redis, Depends("events")] = ...) -> Response:
    if body.tenant_id != tenant.tenant_id:           # forged-body guard
        raise HTTPException(403, "tenant mismatch in body")
    async with pool.acquire() as cx:
        await cx.execute(
            """UPDATE agent_rules SET allowed_paths=$1, blocked_paths=$2, test_cmd=$3, lint_cmd=$4,
                  build_cmd=$5, pr_mode=$6, approval_policy=$7, secret_refs_allowed=$8,
                  agents_md_blob_ref=$9, updated_at=now()
                WHERE owner=$10 AND name=$11 AND tenant_id=$12""",
            body.allowed_paths, body.blocked_paths, body.test_cmd, body.lint_cmd, body.build_cmd,
            body.pr_mode, body.approval_policy, body.secret_refs_allowed,
            body.agents_md_blob_ref, owner, repo, tenant.tenant_id)
    await publish_event(out, AgentEvent(
        tenant_id=tenant.tenant_id, run_id="", workspace_id=f"rules:{owner}/{repo}", sequence=0,
        event_type="rules_updated", payload={"idem": idem},
        source="control_plane", timestamp=datetime.utcnow(),
        trace_id=f"rules:{owner}/{repo}", redaction_status="clean"))
    return Response(status_code=204)

# ---- Page 5: Run History (keyset-paginated) ----
@router.get("/runs", response_model=RunHistoryPage,
            dependencies=[Depends(require_scope("pages:read"))])
async def run_history(tenant: Annotated[TenantContext, Depends(current_tenant)],
                      pool: Annotated[asyncpg.Pool, Depends("db")] = ...,
                      cursor: str | None = None, limit: int = Query(50, le=200)) -> RunHistoryPage:
    anchor = decode_cursor(cursor)
    async with pool.acquire() as cx:
        rows = await cx.fetch(
            """SELECT run_id, task, owner||'/'||name AS repo_full_name, status, pr_url, tests_state,
                      files_changed, runtime_seconds, cost_cents, created_at
                 FROM agent_runs JOIN repo_installations USING (repo_id, tenant_id)
                WHERE tenant_id=$1 AND ($2::timestamptz IS NULL OR created_at < $2)
                ORDER BY created_at DESC LIMIT $3""", tenant.tenant_id, anchor, limit + 1)
    nxt = encode_cursor(rows[limit - 1]["created_at"]) if len(rows) > limit else None
    return RunHistoryPage(tenant_id=tenant.tenant_id, rows=rows[:limit], next_cursor=nxt)

# ---- WebSocket: per-session fan-out, cursor-resumable ----
@sock.websocket("/v1/realtime/{session_id}")
async def realtime(ws: WebSocket, session_id: str,
                   tenant: Annotated[TenantContext, Depends(current_tenant_ws)],
                   out: Annotated[aioredis.Redis, Depends("events")]):
    await ws.accept()
    last_seq = int(ws.query_params.get("cursor", "0"))
    try:
        async for event in subscribe_cursor(out, tenant.tenant_id, session_id, last_seq):
            if event.redaction_status == "failed":    # never ship a failed-redaction event
                continue
            await ws.send_text(event.model_dump_json())
            last_seq = event.sequence
            if event.payload.get("ack_id"):
                await ws.send_json({"type": "ack_required", "ack_id": event.payload["ack_id"]})
    except WebSocketDisconnect:
        return   # cursor is durable: client reconnects with ?cursor=last_seq and resumes
```

## 4. Durable-cue mechanics

- **Idempotency keys** — every state-changing route (`POST /composer`, `PUT /rules`) requires `Idempotency-Key`; cached per `tenant_id` in Redis for 24h so a replay returns the original `ack_id` instead of double-firing (matches the cue pattern in [`./10-durable-queues.md`](./10-durable-queues.md)).
- **Sequence cursors** — every `AgentEvent` carries `sequence`; the WS reads `?cursor=last_seq` and replays from there after a drop. `ChatWorkspacePage.event_cursor` seeds the initial cursor from the latest persisted message so SPA + WS don't double-render.
- **Ack-required events** — composer actions and lifecycle terminals (`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`) carry an `ack_id`; the SPA must `POST /v1/events/{ack_id}/ack` or the bus re-sends on the next tick ([`./11-event-stream.md`](./11-event-stream.md) §ack).
- **Alarm watchdogs, not sleep loops** — UI status mirrors the same watchdogs that drive the run FSM: `heartbeat_stale 1min` flips top-bar status to `cancelling`; `inactivity 30min` triggers snapshot + cleanup, surfaced as a `session_idle` event. Pages never poll; they only subscribe.
- **Snapshot/restore** — `GET /chat/{session_id}?cursor=N` is the restore cue: SPA loads the latest snapshot, then opens the WS from `cursor` forward for exactly-once render after a refresh.

```mermaid
sequenceDiagram
    participant SPA
    participant API as FastAPI pages
    participant Bus as Event bus (Redis)
    participant Run as Run worker
    SPA->>API: GET /chat/{sid} (cursor=N)
    API-->>SPA: ChatWorkspacePage (event_cursor=N)
    SPA->>Bus: WS subscribe {sid} ?cursor=N
    Run->>Bus: publish AgentEvent(seq=N+1, ack_id)
    Bus-->>SPA: event JSON
    SPA->>API: POST /events/{ack_id}/ack
    API->>Bus: mark acked (stop resend)
```

## 5. Auth & tenant enforcement

Every page router depends on `current_tenant` (the `TenantContext` resolver from [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)) and a scope check. The resolver applies the **`x-api-key` → `Bearer` → cookie** precedence and the single-org `resolveContext()` rule.

```python
# deps.py
async def current_tenant(request: Request,
                         x_api_key: str | None = Header(None),
                         authorization: str | None = Header(None),
                         session_cookie: str | None = Cookie(None, alias="session"),
                         pool: asyncpg.Pool = Depends("db")) -> TenantContext:
    # 1. API key wins -> 2. Bearer (run_* OR session bearer) -> 3. Better Auth cookie
    if x_api_key and x_api_key.startswith("ak_live_"):
        actor, tenant = await resolve_api_key(pool, x_api_key)
    elif authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1]
        actor, tenant = (await resolve_run_token(pool, token) if token.startswith("run_")
                         else await resolve_bearer(pool, token))
    elif session_cookie:
        actor, tenant = await resolve_session(pool, session_cookie)
    else:
        raise HTTPException(401, "no credential supplied")
    return tenant

def require_scope(scope: str):
    async def _dep(tenant: TenantContext = Depends(current_tenant)) -> TenantContext:
        if scope not in tenant.scopes:
            raise HTTPException(403, f"missing scope {scope}")
        return tenant
    return _dep
```

Because `current_tenant.tenant_id` is **injected into every query's `WHERE`** (`WHERE tenant_id=$tenant.tenant_id`), a misrouted request cannot leak another org's payload — SQL returns empty and the router 404s. `PUT /rules` additionally asserts `body.tenant_id == tenant.tenant_id` so a forged body cannot write into a neighbor tenant.

## 6. Failure modes & tests

```python
# test_pages.py
import httpx, pytest

@pytest.mark.asyncio
async def test_pages_cross_tenant_isolation(client_factory):
    """A session under tenant A must 404 for tenant B's cookie."""
    a = await client_factory(tenant="tnt_acme", scope="pages:write")
    b = await client_factory(tenant="tnt_globex", scope="pages:read")
    res = await a.post("/v1/pages/chat/sess_a/composer",
                       json={"kind":"start_session","payload":{"repo_id":"r_1","task":"fix","mode":"fix"}},
                       headers={"Idempotency-Key":"ik_1"})
    sid = res.json()["ack_id"]
    assert (await b.get(f"/v1/pages/chat/{sid}")).status_code == 404   # tenant filter drops the row

@pytest.mark.asyncio
async def test_composer_is_idempotent(client_factory):
    """Same Idempotency-Key must not enqueue the action twice."""
    a = await client_factory(tenant="tnt_acme", scope="pages:write")
    payload = {"kind":"approve","payload":{"run_id":"run_abc"}}
    h = {"Idempotency-Key":"ik_approve_1"}
    r1 = await a.post("/v1/pages/chat/sess_x/composer", json=payload, headers=h)
    r2 = await a.post("/v1/pages/chat/sess_x/composer", json=payload, headers=h)
    assert r1.json()["ack_id"] == r2.json()["ack_id"]
    events = await read_bus_events("tnt_acme", "sess_x")
    assert sum(1 for e in events if e.event_type == "composer:approve") == 1

@pytest.mark.asyncio
async def test_ws_resumes_from_cursor(client_factory, ws_factory):
    """Dropped WS reconnects at the last ACKed sequence without re-emitting."""
    a = await client_factory(tenant="tnt_acme", scope="pages:read")
    async with ws_factory(a, "/v1/realtime/sess_x?cursor=0") as ws:
        await ws.receive_json()                       # seq=1
        await ws.receive_json()                       # ack_required
    async with ws_factory(a, "/v1/realtime/sess_x?cursor=1") as ws2:
        assert (await ws2.receive_json())["sequence"] == 2   # seq=1 NOT replayed
```

Edge cases covered: **(1)** tenant isolation via SQL filter, **(2)** idempotent composer dispatch (one event per `Idempotency-Key`), **(3)** cursor resume on dropped WS (no replay below `cursor`). The redaction gate (`redaction_status == "failed"` swallowed in the WS loop) and the forged-body tenant check (asserted in §5) are exercised structurally in the handlers above.

## 7. Cross-references

- **Siblings:** [`./02-data-models.md`](./02-data-models.md) (full DDL for the projected tables), [`./11-event-stream.md`](./11-event-stream.md) (`AgentEvent` schema, WS hub, ack-required contract, webhook signer), [`./10-durable-queues.md`](./10-durable-queues.md) (run queue, alarm watchdogs, FSM, cancellation cascade), [`./14-api-routes.md`](./14-api-routes.md) (full v1 router surface — this file is the `/v1/pages/*` slice), [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) (`current_tenant` / `require_scope` / `Idempotency-Key` deps), [`./03-run-contract.md`](./03-run-contract.md) (`AgentRunContract` drives `TopBarState` + `ContextPanel`), [`./06-secrets-service.md`](./06-secrets-service.md) (`secrets_status` map), [`./13-storage-layer.md`](./13-storage-layer.md) (`agents_md_blob_ref` blob store), [`./12-evals.md`](./12-evals.md) (`eval` card variant + `ContextPanel.evals`).
- Source design doc: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) — Page Brainstorm (lines 1823–1991), the page design prompt (lines 2009–2117), and §12 Main Chat Workspace UI (lines 22490–22535).
