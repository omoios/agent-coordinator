# 12 — Eval Registry, Grader Loop & Bindings

> Part of the background-agent pseudocode pack. See [`./_PLAN.md`](./_PLAN.md) for conventions and [`./02-data-models.md`](./02-data-models.md) for the canonical model layer. Source design doc: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"Eval definition model" (lines 3959–4416).

## 1. Purpose

Evals are the platform's quality and audit layer. An **eval** is a reusable, versioned, tenant-scoped object — a rubric, a command, a diff/path check, a security scan, a policy check, or a human-approval gate — that is *attached* to an agent run and *graded* against the run's outputs (transcript, commands, diff, PR). The grader produces one of five verdicts: `satisfied`, `needs_revision`, `failed`, `grader_error`, or `max_iterations_reached`. When an eval returns `needs_revision` and `execution.autoIterate` is on, the control plane injects the grader's feedback into the agent transcript and reruns — capped at `execution.maxIterations`. Blocking evals (`blocks_run`, `blocks_pr`) gate the run lifecycle FSM defined in [`./10-durable-queues.md`](./10-durable-queues.md).

This file specifies: the `EvalDefinition` / `EvalRun` shapes (extending the shared contracts), registry CRUD at `/v1/evals`, per-run attachment, the grader loop, the binding resolver (`always` / `before_pr` / per-environment / per-path-glob), and capability restrictions on eval-emitted tools. Evals emit into the event stream ([`./11-event-stream.md`](./11-event-stream.md)) as `eval.started`, `eval.completed`, `eval.feedback_injected`.

## 2. Data shapes

Imports/extends [`./shared-contracts.md`](../../local/shared-contracts.md); we **import** `Actor`, `TenantContext`, `AgentEvent` and **extend** them — never redefine.

```python
# evals/models.py
from pydantic import BaseModel, Field
from datetime import datetime
from typing import Literal
from shared_contracts import Actor, TenantContext, AgentEvent  # canonical

EvalKind    = Literal["rubric", "command", "diff_check", "security_check", "policy_check", "human_approval"]
EvalStatus  = Literal["draft", "active", "archived"]
EvalWhen    = Literal["before_run", "during_run", "after_run", "before_pr", "on_command"]
EvalVerdict = Literal["satisfied", "needs_revision", "failed", "grader_error", "max_iterations_reached"]

class EvalScope(BaseModel):
    type: Literal["org", "team", "repo", "environment", "user"]
    id: str

class EvalCriterion(BaseModel):
    id: str; description: str; weight: float = 1.0

class EvalContent(BaseModel):
    markdown: str | None = None; command: str | None = None
    criteria: list[EvalCriterion] = []
    allowed_tools: list[str] = []       # capability allowlist for this eval
    grader_prompt: str | None = None

class EvalExecution(BaseModel):
    when: EvalWhen
    max_iterations: int = Field(default=1, ge=1, le=10)
    blocks_run: bool = False; blocks_pr: bool = False; auto_iterate: bool = False

class EvalModelRef(BaseModel):
    provider: Literal["openai", "anthropic", "openrouter"]
    model: str; byok_secret_ref: str | None = None   # resolved via ./06-secrets-service.md

class EvalDefinition(BaseModel):
    id: str; tenant_id: str; name: str; description: str | None = None
    scope: EvalScope; kind: EvalKind
    version: int = 1; status: EvalStatus = "draft"
    content: EvalContent; execution: EvalExecution; model: EvalModelRef | None = None
    created_by: str; created_at: datetime; updated_at: datetime

class CriterionResult(BaseModel):
    criterion: str; verdict: Literal["pass", "fail", "unknown"]; explanation: str

class EvalRun(BaseModel):
    id: str; tenant_id: str
    eval_definition_id: str; eval_definition_version: int; agent_run_id: str
    target_type: Literal["task", "command", "diff", "pr", "artifact", "transcript"]
    target_id: str | None = None; iteration: int = 0
    status: Literal["queued", "running"] | EvalVerdict = "queued"
    score: float | None = None; summary: str | None = None
    criteria_results: list[CriterionResult] = []
    grader_error_message: str | None = None
    created_at: datetime; completed_at: datetime | None = None

class EvalBinding(BaseModel):
    id: str; tenant_id: str; eval_definition_id: str
    match: Literal["always", "before_pr"]
    environment_ids: list[str] | None = None    # None = any env
    path_globs: list[str] | None = None         # None = any path; e.g. ["auth/**"]
    created_by: str; created_at: datetime
```

SQL DDL (`tenant_id` mandatory on every row):

```sql
CREATE TABLE eval_definitions (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
    scope_type TEXT NOT NULL, scope_id TEXT NOT NULL, kind TEXT NOT NULL, version INT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', content JSONB NOT NULL, execution JSONB NOT NULL,
    model_ref JSONB, created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL, UNIQUE (tenant_id, name, version));
CREATE TABLE eval_runs (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, eval_definition_id TEXT NOT NULL,
    eval_definition_version INT NOT NULL, agent_run_id TEXT NOT NULL, target_type TEXT NOT NULL,
    target_id TEXT, iteration INT NOT NULL DEFAULT 0, status TEXT NOT NULL, score REAL,
    summary TEXT, criteria_results JSONB, grader_error_message TEXT, created_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ, idempotency_key TEXT UNIQUE);
CREATE TABLE eval_bindings (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, eval_definition_id TEXT NOT NULL,
    match TEXT NOT NULL, environment_ids JSONB, path_globs JSONB,
    created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL);
```

## 3. FastAPI pseudocode

Registry CRUD, per-run attachment, binding resolution, and the alarm-driven grader loop. Every router depends on `current_actor` and `current_tenant` (resolved per [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)); every write takes an `Idempotency-Key`.

```python
# evals/router.py
from fastapi import APIRouter, Depends, HTTPException, Header, Annotated
from pydantic import BaseModel
from datetime import datetime
import asyncpg, redis.asyncio as redis, uuid
from shared_contracts import Actor, TenantContext
from evals.models import EvalDefinition, EvalRun, EvalContent, EvalExecution

router = APIRouter(prefix="/v1/evals", tags=["evals"])

# ---- typed dependencies (see ./04-auth-and-api-keys.md; full impl in §5) ----
async def current_actor(x_api_key: Annotated[str | None, Header()] = None,
                        authorization: Annotated[str | None, Header()] = None) -> Actor: ...
async def current_tenant(actor: Annotated[Actor, Depends(current_actor)]) -> TenantContext: ...

def require_scope(scope: str):
    async def _check(t: Annotated[TenantContext, Depends(current_tenant)]) -> TenantContext:
        if scope not in t.scopes:
            raise HTTPException(403, detail=f"missing scope {scope}")
        return t
    return _check

# ---- registry CRUD ----------------------------------------------------------
class CreateEvalRequest(BaseModel):
    name: str; scope: dict; kind: str
    content: EvalContent; execution: EvalExecution
    model: dict | None = None; description: str | None = None

@router.post("", response_model=EvalDefinition, status_code=201)
async def create_eval(
    body: CreateEvalRequest,
    tenant: Annotated[TenantContext, Depends(require_scope("evals:create"))],
    idem: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    pool: asyncpg.Pool = Depends(...),
):
    if idem:  # replay -> return original
        prior = await pool.fetchrow(
            "SELECT * FROM eval_definitions WHERE tenant_id=$1 AND content->>'__idem'=$2",
            tenant.tenant_id, idem)
        if prior: return EvalDefinition(**prior)
    now = datetime.utcnow()
    doc = EvalDefinition(
        id=f"eval_{uuid.uuid4().hex[:12]}", tenant_id=tenant.tenant_id, name=body.name,
        scope=body.scope, kind=body.kind, version=1, status="draft", content=body.content,
        execution=body.execution, model=body.model,
        created_by=tenant.actor.id, created_at=now, updated_at=now)
    await pool.execute(
        "INSERT INTO eval_definitions (id,tenant_id,name,scope_type,scope_id,kind,version,"
        "status,content,execution,model_ref,created_by,created_at,updated_at) "
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
        doc.id, doc.tenant_id, doc.name, doc.scope.type, doc.scope.id, doc.kind,
        doc.version, doc.status, doc.content.model_dump_json(),
        doc.execution.model_dump_json(), doc.model, doc.created_by, now, now)
    return doc

@router.get("/{eval_id}", response_model=EvalDefinition)
async def get_eval(eval_id: str,
    tenant: Annotated[TenantContext, Depends(require_scope("evals:read"))],
    pool: asyncpg.Pool = Depends(...)):
    row = await pool.fetchrow(
        "SELECT * FROM eval_definitions WHERE id=$1 AND tenant_id=$2", eval_id, tenant.tenant_id)
    if not row: raise HTTPException(404, "eval not found")
    return EvalDefinition(**row)

@router.post("/{eval_id}/activate", response_model=EvalDefinition)
async def activate_eval(eval_id: str,
    tenant: Annotated[TenantContext, Depends(require_scope("evals:update"))],
    pool: asyncpg.Pool = Depends(...)):
    res = await pool.execute(
        "UPDATE eval_definitions SET status='active', updated_at=$3 "
        "WHERE id=$1 AND tenant_id=$2 AND status='draft'",
        eval_id, tenant.tenant_id, datetime.utcnow())
    if res == "UPDATE 0": raise HTTPException(409, "eval not draft or not found")
    return await get_eval(eval_id, tenant, pool)

# ---- per-run attachment -----------------------------------------------------
class AttachEvalsRequest(BaseModel):
    agent_run_id: str
    eval_ids: list[str] = []
    inline: list[CreateEvalRequest] = []   # createIfMissing semantics

@router.post("/attach", response_model=list[EvalRun], status_code=201)
async def attach_to_run(
    body: AttachEvalsRequest,
    tenant: Annotated[TenantContext, Depends(require_scope("evals:run"))],
    pool: asyncpg.Pool = Depends(...), r: redis.Redis = Depends(...),
):
    # 1. cross-tenant guard: every eval_id must be active in this tenant
    rows = await pool.fetch(
        "SELECT id FROM eval_definitions WHERE id = ANY($1::text[]) "
        "AND tenant_id=$2 AND status='active'", body.eval_ids, tenant.tenant_id)
    if len(rows) != len(body.eval_ids):
        raise HTTPException(403, "eval not in tenant or not active")
    # 2. inline createIfMissing
    for inline in body.inline:
        body.eval_ids.append((await create_eval(inline, tenant, None, pool)).id)
    # 3. enqueue one EvalRun per eval; grader picks them up by alarm
    runs: list[EvalRun] = []
    for eid in body.eval_ids:
        run = EvalRun(id=f"evalrun_{uuid.uuid4().hex[:12]}", tenant_id=tenant.tenant_id,
            eval_definition_id=eid, eval_definition_version=1,
            agent_run_id=body.agent_run_id, target_type="task",
            status="queued", created_at=datetime.utcnow())
        await pool.execute(
            "INSERT INTO eval_runs (id,tenant_id,eval_definition_id,eval_definition_version,"
            "agent_run_id,target_type,status,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
            run.id, run.tenant_id, run.eval_definition_id, run.eval_definition_version,
            run.agent_run_id, run.target_type, run.status, run.created_at)
        await r.xadd("evals:grade", {"eval_run_id": run.id, "tenant_id": run.tenant_id})
        runs.append(run)
    return runs

# ---- binding resolution (called by the run allocator) -----------------------
async def resolve_bindings(tenant_id: str, environment_id: str,
                           changed_paths: list[str], pool: asyncpg.Pool) -> list[EvalDefinition]:
    """Default-attach evals: 'always'/'before_pr', per-env, per-path-glob."""
    import fnmatch
    rows = await pool.fetch(
        "SELECT b.environment_ids, b.path_globs, d.* FROM eval_bindings b "
        "JOIN eval_definitions d ON d.id=b.eval_definition_id "
        "WHERE b.tenant_id=$1 AND d.status='active'", tenant_id)
    out: list[EvalDefinition] = []
    for row in rows:
        if row["environment_ids"] and environment_id not in row["environment_ids"]: continue
        if row["path_globs"] and not any(fnmatch.fnmatch(p, g)
                for p in changed_paths for g in row["path_globs"]): continue
        out.append(EvalDefinition(**{k: row[k] for k in row.keys() if k in EvalDefinition.model_fields}))
    return out

# ---- grader loop: grade -> needs_revision -> inject -> rerun -> cap ---------
# Alarm-driven: the worker arms a per-run alarm instead of sleeping.
async def grade_once(run: EvalRun, definition: EvalDefinition,
                     pool: asyncpg.Pool, r: redis.Redis) -> str:
    await emit_event(run, "eval.started", r)
    try:
        verdict, score, criteria = await invoke_grader(definition, run)  # rubric LLM / command / diff
    except Exception as e:
        await mark_terminal(run, "grader_error", pool, grader_error_message=str(e), r=r)
        return "grader_error"
    run.iteration += 1
    if verdict == "needs_revision" and run.iteration >= definition.execution.max_iterations:
        verdict = "max_iterations_reached"
    if verdict == "needs_revision" and definition.execution.auto_iterate:
        await inject_feedback(run, criteria, r)    # emits eval.feedback_injected (ack-required)
        await r.xadd("evals:grade", {"eval_run_id": run.id, "tenant_id": run.tenant_id})
    else:
        await mark_terminal(run, verdict, pool, score=score, criteria=criteria, r=r)
    await emit_event(run, "eval.completed", r, extra={"verdict": verdict, "summary": run.summary})
    return verdict

async def eval_worker(r: redis.Redis, pool: asyncpg.Pool):
    """Drains 'evals:grade'; arms a 5m alarm per run. No sleep loops."""
    while True:
        for _stream, msgs in (await r.xread({"evals:grade": "$"}, count=16, block=10_000)):
            for _mid, data in msgs:
                run, definition = await load_run_and_def(data["eval_run_id"], pool)
                if run.tenant_id != data["tenant_id"]: continue  # defensive
                await grade_once(run, definition, pool, r)
                await r.set(f"eval:alarm:{run.id}", "1", ex=300)  # watchdog TTL
```

The grader loop sequence (the only place ordering is load-bearing):

```mermaid
sequenceDiagram
    participant Q as evals:grade
    participant Worker
    participant Grader
    participant Agent as Agent Run
    Allocator->>Q: enqueue eval_run_id (idempotent, from attach_to_run)
    Q->>Worker: drain entry
    Worker->>Grader: invoke (rubric/command/diff)
    Grader-->>Worker: verdict + criteria
    alt needs_revision AND autoIterate AND iter < max
        Worker->>Agent: inject feedback (eval.feedback_injected, ack-required)
        Worker->>Q: re-enqueue (iteration++)
    else satisfied / failed / max_reached / grader_error
        Worker->>Worker: mark_terminal, emit eval.completed (ack-required)
    end
```

## 4. Durable-cue mechanics

This slice uses the patterns defined in [`./10-durable-queues.md`](./10-durable-queues.md):

- **Append-only Redis Stream `evals:grade`.** Every `EvalRun` enqueues `{eval_run_id, tenant_id}`; the stream survives a worker crash and is re-drained on restart. Re-enqueue on `needs_revision` is idempotent because the worker reads `iteration` from the row, not the message.
- **Ack-required events.** `eval.completed` and `eval.feedback_injected` are published through the event hub ([`./11-event-stream.md`](./11-event-stream.md)) with an `ackId`; the hub re-sends until the consumer ACKs. The runtime must ACK `feedback_injected` before the worker records the iteration complete.
- **Alarm-driven watchdog (no sleep loops).** Each iteration arms `eval:alarm:{run_id}` (300s TTL); a watchdog force-fails any non-terminal run whose alarm has expired as `grader_error`. No `await asyncio.sleep` in the grader path.
- **Idempotency keys.** `POST /v1/evals` and `/attach` honor the `Idempotency-Key` header; `eval_runs.idempotency_key` is `UNIQUE`, so a retried attach cannot create duplicate rows.
- **Sequence cursor.** Eval events carry the per-run `sequence` (from `AgentEvent`); after a crash the UI replays from the last ACKed sequence, so a half-graded iteration is not lost.

## 5. Auth & tenant enforcement

Concrete enforcement for `POST /v1/evals`. Auth precedence is `x-api-key` → `Bearer` → cookie, resolved inside `current_actor` ([`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)). `require_scope("evals:create")` then enforces the API-key scope. Tenant scoping is **structural**: every `INSERT`/`SELECT` filters on `tenant_id`, so a forged foreign-tenant id simply returns zero rows.

```python
# evals/auth.py
from fastapi import Header, HTTPException, Request, Annotated
from shared_contracts import Actor, TenantContext

LOOKUP = {  # pseudocode tokens only
    "ak_live_demo":     Actor(kind="api_key", id="key_demo", display_name="demo key"),
    "ak_live_readonly": Actor(kind="api_key", id="key_ro",   display_name="ro key")}
SCOPES = {"ak_live_demo": {"evals:read","evals:create","evals:update","evals:run","evals:bind"},
          "ak_live_readonly": {"evals:read"}}

async def current_actor(request: Request,
                        x_api_key: Annotated[str | None, Header()] = None,
                        authorization: Annotated[str | None, Header()] = None) -> Actor:
    # 1. x-api-key (highest precedence)
    if x_api_key and x_api_key.startswith("ak_live_"):
        actor = LOOKUP.get(x_api_key)
        if not actor: raise HTTPException(401, "unknown api key")
        request.state.scopes = SCOPES[x_api_key]
        return actor
    # 2. Bearer run token / session token
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1]
        if token.startswith("run_"): return Actor(kind="sandbox", id=token)  # run-scoped
        return await resolve_session_actor(token)
    # 3. cookie
    sess = request.cookies.get("better-auth.session_token")
    if sess: return await resolve_session_actor(sess)
    raise HTTPException(401, "no credentials")

async def current_tenant(actor: Annotated[Actor, Depends(current_actor)]) -> TenantContext:
    ctx = await resolve_context(actor)              # single org resolver
    if not ctx.organization_id: raise HTTPException(403, "no active organization")
    ctx.scopes = getattr(_request_state, "scopes", set())
    return ctx
```

## 6. Failure modes & tests

```python
# tests/test_evals.py
import pytest
@pytest.fixture
def auth_headers():
    return {"x-api-key": "ak_live_demo", "X-Tenant-Id": "org_acme"}

async def test_cross_tenant_attach_rejected(client, auth_headers):  # eval in tenant B -> tenant A attach = 403
    other = await client.post("/v1/evals",
        headers={**auth_headers, "X-Tenant-Id": "org_other"},
        json={"name": "B-only", "scope": {"type": "repo", "id": "repo_b"}, "kind": "rubric",
              "content": {"markdown": "- ok"}, "execution": {"when": "before_pr"}})
    resp = await client.post("/v1/evals/attach", headers=auth_headers,
        json={"agent_run_id": "run_abc", "eval_ids": [other.json()["id"]]})
    assert resp.status_code == 403

async def test_grader_loop_caps_at_max_iterations(client, auth_headers, monkeypatch):  # iter cap halts the loop
    created = await client.post("/v1/evals", headers=auth_headers, json={
        "name": "Strict", "scope": {"type": "repo", "id": "repo_1"}, "kind": "rubric",
        "content": {"markdown": "- tests pass"},
        "execution": {"when": "after_run", "max_iterations": 3, "auto_iterate": True}})
    monkeypatch.setattr(evals.router, "invoke_grader",
                        lambda *a: _async(("needs_revision", 0.4, [])))
    run = (await client.post("/v1/evals/attach", headers=auth_headers,
            json={"agent_run_id": "run_1", "eval_ids": [created.json()["id"]]})).json()[0]
    await drain_eval_worker_once()
    final = (await client.get(f"/v1/evals/runs/{run['id']}", headers=auth_headers)).json()
    assert final["status"] == "max_iterations_reached" and final["iteration"] == 3

async def test_non_blocking_grader_error_does_not_block_pr(client, auth_headers, monkeypatch):  # blocksPr=False
    created = await client.post("/v1/evals", headers=auth_headers, json={
        "name": "Soft", "scope": {"type": "repo", "id": "repo_1"}, "kind": "command",
        "content": {"command": "pytest"}, "execution": {"when": "before_pr", "blocks_pr": False}})
    async def boom(*_): raise RuntimeError("grader crashed")
    monkeypatch.setattr(evals.router, "invoke_grader", boom)
    run = (await client.post("/v1/evals/attach", headers=auth_headers,
            json={"agent_run_id": "run_2", "eval_ids": [created.json()["id"]]})).json()[0]
    await drain_eval_worker_once()
    final = await client.get(f"/v1/evals/runs/{run['id']}", headers=auth_headers)
    assert final.json()["status"] == "grader_error"
    pr_gate = await client.get("/v1/agent-runs/run_2/pr-gate", headers=auth_headers)
    assert pr_gate.json()["pr_allowed"] is True    # blocksPr=False honored

async def test_missing_scope_rejected(client):  # api key lacking evals:create -> 403
    headers = {"x-api-key": "ak_live_readonly", "X-Tenant-Id": "org_acme"}
    resp = await client.post("/v1/evals", headers=headers, json={
        "name": "x", "scope": {"type": "repo", "id": "r"}, "kind": "rubric",
        "content": {"markdown": "- ok"}, "execution": {"when": "before_pr"}})
    assert resp.status_code == 403
```

Edge cases covered: (1) cross-tenant attach is structurally impossible; (2) the grader loop terminates at `max_iterations` regardless of verdict; (3) `blocksPr=False` isolates grader failures from the PR gate; (4) scope enforcement happens before any write.

## 7. Cross-references

- [`./02-data-models.md`](./02-data-models.md) — canonical Pydantic + DDL; `EvalDefinition`/`EvalRun` join on `tenant_id` and `agent_run_id`.
- [`./10-durable-queues.md`](./10-durable-queues.md) — `evals:grade` stream, alarm watchdog, run FSM; `blocks_run`/`blocks_pr` gate transitions here.
- [`./11-event-stream.md`](./11-event-stream.md) — `eval.started`, `eval.completed`, `eval.feedback_injected` events and ack-required fan-out.
- [`./08-agent-runtime.md`](./08-agent-runtime.md) — in-sandbox side that consumes injected feedback and emits the transcript the grader reads.
- [`./06-secrets-service.md`](./06-secrets-service.md) — resolves `model.byok_secret_ref`; enforces "eval may not access secrets" capability restrictions.
- [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — `current_actor`, `current_tenant`, and the `evals:create|read|update|run|bind` scopes.
- [`./14-api-routes.md`](./14-api-routes.md) — full `/v1/evals*` surface in the router map.
- Source: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) lines 3959–4416 (eval model, attachment, execution loop, multi-tenant concerns, MVP).
