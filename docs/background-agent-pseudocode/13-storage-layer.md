# 13 — Virtual Agent Filesystem & Memory Model

> Scope: the storage layer behind the agent's *virtual filesystem* — `/workspace` (ephemeral), `/policies` + `/memories` + `/skills` (durable markdown), `/runs` (append-only), `/artifacts` (object store), `/secrets` (never browsable). Path-prefix routing via a `CompositeBackend`, three backends (Postgres markdown, R2/S3 artifacts, pgvector recall), scope resolution `platform > tenant > team > repo > environment > user > agent > run`, and a three-class memory write model keeping org policy read-only, agent proposals gated on human ACK, user/repo preferences writable.

## 1. Purpose

Agents need to see a single filesystem even though the bytes live in four places. The sandbox checkout lives on ephemeral disk and dies with the run; durable markdown (policies, memories, skills, run summaries) lives in Postgres where we can tenant-scope, version, and UI-edit it; bulky run outputs (diffs, logs, tarballs, screenshots) stream through object storage; a vector index sits beside the markdown so the agent can recall "have we hit this bug before?" without a human grepping.

The hard part is not storage — it is **trust boundaries**. Org policy is read-only to the agent (prompt-injection must not rewrite compliance rules). Agent-authored "lessons" are *proposed* into `memory_candidates` and only become durable after a human ACKs. Only user/repo preferences and agent scratch memory are directly writable. The `CompositeBackend` enforces this by routing each path prefix to a backend that knows its own write rules, and every row carries `tenant_id` so a query can never escape its org.

## 2. Data shapes

Follows the `tenant_id`-on-every-model and `Actor`/`TenantContext` conventions from [`local://shared-contracts.md`](local://shared-contracts.md) — those canonical shapes are imported, not redefined.

```python
from pydantic import BaseModel, Field
from typing import Literal
from datetime import datetime

ScopeType       = Literal["platform","tenant","team","repo","environment","user","agent","run"]
FileKind        = Literal["policy","memory","skill","run_summary"]
Visibility      = Literal["private","tenant","team","repo","public"]
ArtifactKind    = Literal["terminal_log","diff","patch","screenshot","trace","bundle"]
CandidateStatus = Literal["pending","approved","rejected","applied"]
CreatedByType   = Literal["user","agent","system"]

class AgentFile(BaseModel):
    id: str; tenant_id: str
    scope_type: ScopeType; scope_id: str
    path: str; kind: FileKind                       # /policies/org/security.md
    content_md: str; content_hash: str; current_version_id: str
    writable_by_agent: bool = False                 # always False for org/platform policy
    visibility: Visibility = "tenant"
    created_at: datetime; updated_at: datetime

class AgentFileVersion(BaseModel):
    id: str; file_id: str; tenant_id: str; version: int
    content_md: str; content_hash: str
    created_by_type: CreatedByType; created_by_id: str
    change_summary: str | None = None; created_at: datetime

class AgentArtifact(BaseModel):
    id: str; tenant_id: str; run_id: str; kind: ArtifactKind
    storage_key: str                                # r2://t_7/run_123/diff.patch
    content_type: str; size_bytes: int; created_at: datetime

class MemoryCandidate(BaseModel):
    id: str; tenant_id: str; run_id: str
    proposed_path: str; proposed_content_md: str; reason: str
    status: CandidateStatus = "pending"
    reviewed_by: str | None = None; reviewed_at: datetime | None = None; created_at: datetime

class MemoryChunk(BaseModel):
    id: str; tenant_id: str
    source_file_id: str | None = None; source_run_id: str | None = None
    scope_type: ScopeType; scope_id: str
    chunk_text: str; embedding: list[float] = Field(default_factory=list)
    content_hash: str; created_at: datetime

class FileWriteRequest(BaseModel):
    path: str; content_md: str; kind: FileKind
    scope_type: ScopeType; scope_id: str
    change_summary: str | None = None; visibility: Visibility = "tenant"

class RecallQuery(BaseModel):
    query: str; scope_types: list[ScopeType] | None = None; top_k: int = 5
```

DDL — Postgres is the source of truth for markdown; R2 holds artifact bytes; pgvector holds embeddings.

```sql
CREATE TABLE agent_files (                          -- durable markdown: policies/memories/skills/run summaries
  id text PRIMARY KEY, tenant_id text NOT NULL, scope_type text NOT NULL, scope_id text NOT NULL,
  path text NOT NULL, kind text NOT NULL, content_md text NOT NULL, content_hash text NOT NULL,
  current_version_id text NOT NULL, writable_by_agent boolean NOT NULL DEFAULT false,
  visibility text NOT NULL DEFAULT 'tenant',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, path));                        -- one record per virtual path per tenant
CREATE INDEX agent_files_scope_idx ON agent_files (tenant_id, scope_type, scope_id);

CREATE TABLE agent_file_versions (                  -- append-only; content_hash dedups consecutive writes
  id text PRIMARY KEY, file_id text NOT NULL REFERENCES agent_files(id) ON DELETE CASCADE,
  tenant_id text NOT NULL, version int NOT NULL, content_md text NOT NULL, content_hash text NOT NULL,
  created_by_type text NOT NULL, created_by_id text NOT NULL, change_summary text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (file_id, version));

CREATE TABLE agent_artifacts (                      -- metadata only; bytes live in R2/S3 at storage_key
  id text PRIMARY KEY, tenant_id text NOT NULL, run_id text NOT NULL, kind text NOT NULL,
  storage_key text NOT NULL, content_type text NOT NULL, size_bytes bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX agent_artifacts_run_idx ON agent_artifacts (tenant_id, run_id);

CREATE TABLE memory_candidates (                    -- agent-proposed; gated on human approval
  id text PRIMARY KEY, tenant_id text NOT NULL, run_id text NOT NULL,
  proposed_path text NOT NULL, proposed_content_md text NOT NULL, reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending', reviewed_by text, reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX memory_candidates_status_idx ON memory_candidates (tenant_id, status);

CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE memory_chunks (                        -- vector recall over markdown + run summaries
  id text PRIMARY KEY, tenant_id text NOT NULL,
  source_file_id text REFERENCES agent_files(id) ON DELETE CASCADE, source_run_id text,
  scope_type text NOT NULL, scope_id text NOT NULL, chunk_text text NOT NULL,
  embedding vector(1536), content_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX memory_chunks_embedding_idx ON memory_chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists=100);
CREATE INDEX memory_chunks_scope_idx ON memory_chunks (tenant_id, scope_type, scope_id);
```

## 3. FastAPI pseudocode

The `CompositeBackend` is the only thing that knows `/workspace` is sandbox disk, `/policies|/memories|/skills|/runs/summary.md` is Postgres, `/artifacts` is R2, `/secrets` is a hard 403. Every router funnels through it so the agent-facing adapter in [`./08-agent-runtime.md`](./08-agent-runtime.md) sees one consistent FS.

```mermaid
sequenceDiagram
    participant A as Agent; participant R as Router; participant DB as Postgres
    participant Q as index queue; participant V as pgvector; participant U as Reviewer
    A->>R: POST /memory-candidates (lesson)
    R->>DB: insert status=pending
    R->>U: ack-required "memory_candidate_proposed"
    U->>R: POST /review decision=approved
    R->>DB: write_file (new version)
    R->>Q: enqueue index_file
    Q->>V: chunk + embed + upsert
    R->>U: ACK memory_candidate_proposed
```

```python
# storage_router.py
from fastapi import FastAPI, APIRouter, Depends, HTTPException, Request, Response, UploadFile, status
from typing import Literal
from hashlib import sha256
from uuid import uuid4
import asyncpg, redis.asyncio as redis
from .storage_models import (AgentFile, AgentFileVersion, AgentArtifact, MemoryCandidate,
    MemoryChunk, FileWriteRequest, RecallQuery, ScopeType, FileKind)

router = APIRouter(prefix="/v1/storage", tags=["storage"])

async def current_actor(request: Request): ...      # x-api-key -> Bearer -> cookie
async def current_tenant(actor=Depends(current_actor)): ...
async def pg(request: Request) -> asyncpg.Pool: ...
async def kv(request: Request) -> redis.Redis: ...

# ---- CompositeBackend: path-prefix router ---------------------------------
BACKEND_RULES = {"/workspace/": "sandbox", "/policies/": "postgres", "/memories/": "postgres",
    "/skills/": "postgres", "/runs/": "postgres", "/artifacts/": "object", "/secrets/": "denied"}

class CompositeBackend:
    @staticmethod
    def resolve(path: str) -> str:
        for prefix, backend in BACKEND_RULES.items():
            if path.startswith(prefix):
                return backend
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"unknown path prefix: {path}")

    @staticmethod
    def assert_writable(path: str, kind: FileKind, scope_type: ScopeType) -> None:
        backend = CompositeBackend.resolve(path)
        if backend == "denied":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "path is not browsable")
        if backend == "sandbox":
            raise HTTPException(status.HTTP_400_BAD_REQUEST,
                                "sandbox writes go through the runtime, not the control plane")
        if kind == "policy" and scope_type in ("platform", "tenant"):   # read-only, whoever asks
            raise HTTPException(status.HTTP_403_FORBIDDEN, "org/platform policy is read-only")

@router.get("/files/{path:path}", response_model=AgentFile)
async def read_file(path: str, ctx=Depends(current_tenant), db=Depends(pg)) -> AgentFile:
    full = "/" + path
    CompositeBackend.resolve(full)
    async with db.acquire() as c:
        row = await c.fetchrow("SELECT * FROM agent_files WHERE tenant_id=$1 AND path=$2",
                               ctx.tenant_id, full)
    if not row:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "file not found")
    return AgentFile(**dict(row))

@router.get("/files/{file_id}/versions", response_model=list[AgentFileVersion])
async def list_versions(file_id: str, ctx=Depends(current_tenant), db=Depends(pg)):
    async with db.acquire() as c:
        rows = await c.fetch(                    # JOIN back to agent_files so cross-tenant id -> 404
            """SELECT v.* FROM agent_file_versions v JOIN agent_files f ON f.id=v.file_id
                WHERE f.tenant_id=$1 AND v.file_id=$2 ORDER BY v.version DESC""",
            ctx.tenant_id, file_id)
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "file not found")
    return [AgentFileVersion(**dict(r)) for r in rows]

# ---- write (idempotent via Idempotency-Key + content_hash dedup) ----------
@router.put("/files/{path:path}", response_model=AgentFile)
async def write_file(path: str, body: FileWriteRequest, request: Request,
                     ctx=Depends(current_tenant), db=Depends(pg), kv=Depends(kv)) -> AgentFile:
    full = "/" + path
    if full != body.path:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "path mismatch")
    CompositeBackend.assert_writable(full, body.kind, body.scope_type)
    idek = request.headers.get("Idempotency-Key")
    if not idek:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Idempotency-Key required for writes")
    content_hash = sha256(body.content_md.encode()).hexdigest()
    exact_key, any_key = f"idek:{ctx.tenant_id}:{idek}:{content_hash}", f"idek:{ctx.tenant_id}:{idek}"
    if await kv.exists(any_key) and not await kv.exists(exact_key):       # same key, new body -> 409
        raise HTTPException(status.HTTP_409_CONFLICT, "Idempotency-Key used with different body")
    if cached := await kv.get(exact_key):                                 # exact replay -> same file
        async with db.acquire() as c:
            return AgentFile(**dict(await c.fetchrow(
                "SELECT * FROM agent_files WHERE id=$1", cached.decode())))
    async with db.acquire() as c, c.transaction():
        existing = await c.fetchrow(
            "SELECT * FROM agent_files WHERE tenant_id=$1 AND path=$2 FOR UPDATE",
            ctx.tenant_id, full)
        prev_ver = (await c.fetchval("SELECT version FROM agent_file_versions WHERE id=$1",
                     existing["current_version_id"]) if existing else 0) or 0
        file_id, version_id = (existing["id"] if existing else uuid4().hex), uuid4().hex
        await c.execute(
            """INSERT INTO agent_file_versions
                 (id,file_id,tenant_id,version,content_md,content_hash,created_by_type,created_by_id,change_summary)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)""",
            version_id, file_id, ctx.tenant_id, prev_ver + 1, body.content_md, content_hash,
            ctx.actor.kind, ctx.actor.id, body.change_summary)
        row = await c.fetchrow(
            """INSERT INTO agent_files
                 (id,tenant_id,scope_type,scope_id,path,kind,content_md,content_hash,
                  current_version_id,writable_by_agent,visibility)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10)
               ON CONFLICT (tenant_id, path) DO UPDATE SET
                 content_md=EXCLUDED.content_md, content_hash=EXCLUDED.content_hash,
                 current_version_id=EXCLUDED.current_version_id,
                 visibility=EXCLUDED.visibility, updated_at=now()
               RETURNING *""",
            file_id, ctx.tenant_id, body.scope_type, body.scope_id, full, body.kind,
            body.content_md, content_hash, version_id, body.visibility)
    await kv.setex(exact_key, 86400, row["id"]); await kv.setex(any_key, 86400, row["id"])
    await request.app.state.queue.enqueue("index_file", {"file_id": row["id"]})   # fire-and-forget
    return AgentFile(**dict(row))

@router.post("/artifacts", response_model=AgentArtifact, status_code=201)
async def upload_artifact(run_id: str, kind: str, upload: UploadFile, request: Request,
                          ctx=Depends(current_tenant), db=Depends(pg)) -> AgentArtifact:
    storage_key = f"r2://{ctx.tenant_id}/{run_id}/{upload.filename}"
    size = await request.app.state.object_store.put(storage_key, upload)   # streaming
    async with db.acquire() as c:
        row = await c.fetchrow(
            """INSERT INTO agent_artifacts (id,tenant_id,run_id,kind,storage_key,content_type,size_bytes)
               VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *""",
            uuid4().hex, ctx.tenant_id, run_id, kind, storage_key, upload.content_type, size)
    return AgentArtifact(**dict(row))

@router.post("/memory-candidates", response_model=MemoryCandidate, status_code=201)
async def propose_memory(body: MemoryCandidate, request: Request,
                         ctx=Depends(current_tenant), db=Depends(pg)) -> MemoryCandidate:
    CompositeBackend.assert_writable(body.proposed_path, "memory", "agent")  # agents propose, never write
    async with db.acquire() as c:
        row = await c.fetchrow(
            """INSERT INTO memory_candidates (id,tenant_id,run_id,proposed_path,proposed_content_md,reason)
               VALUES ($1,$2,$3,$4,$5,$6) RETURNING *""",
            uuid4().hex, ctx.tenant_id, body.run_id,
            body.proposed_path, body.proposed_content_md, body.reason)
    await request.app.state.events.publish_ack_required(            # re-sent until ACKed (./11-event-stream.md)
        ctx.tenant_id, body.run_id, "memory_candidate_proposed",
        {"candidate_id": row["id"], "ackId": row["id"]})
    return MemoryCandidate(**dict(row))

@router.post("/memory-candidates/{candidate_id}/review", response_model=MemoryCandidate)
async def review_candidate(candidate_id: str, decision: Literal["approved","rejected"],
                           request: Request, ctx=Depends(current_tenant),
                           db=Depends(pg), kv=Depends(kv)) -> MemoryCandidate:
    async with db.acquire() as c:
        row = await c.fetchrow(
            "SELECT * FROM memory_candidates WHERE tenant_id=$1 AND id=$2 AND status='pending'",
            ctx.tenant_id, candidate_id)
    if not row:
        raise HTTPException(status.HTTP_409_CONFLICT, "candidate not pending")
    if decision == "approved":                  # promote via the SAME write path -> versioning + dedup
        await write_file(row["proposed_path"].lstrip("/"),
            FileWriteRequest(path=row["proposed_path"], content_md=row["proposed_content_md"],
                             kind="memory", scope_type="repo", scope_id=row["run_id"]),
            request=request, ctx=ctx, db=db, kv=kv)
    async with db.acquire() as c:
        updated = await c.fetchrow(
            """UPDATE memory_candidates SET status=$3, reviewed_by=$4, reviewed_at=now()
                WHERE tenant_id=$1 AND id=$2 RETURNING *""",
            ctx.tenant_id, candidate_id, decision, ctx.actor.id)
    await request.app.state.events.ack(ctx.tenant_id, candidate_id)   # stop the resend
    return MemoryCandidate(**dict(updated))

@router.post("/recall", response_model=list[MemoryChunk])
async def recall(body: RecallQuery, request: Request,
                 ctx=Depends(current_tenant), db=Depends(pg)) -> list[MemoryChunk]:
    emb = await request.app.state.embedder.embed(body.query)        # model_proxy_* token
    scope_clause = "TRUE" if not body.scope_types else "scope_type = ANY($3::text[])"
    async with db.acquire() as c:
        rows = await c.fetch(
            f"""SELECT * FROM memory_chunks WHERE tenant_id=$1 AND {scope_clause}
                ORDER BY embedding <=> $2::vector LIMIT $4""",
            ctx.tenant_id, emb, body.scope_types, body.top_k)
    return [MemoryChunk(**dict(r)) for r in rows]

def register(app: FastAPI) -> None:
    app.include_router(router)
```

## 4. Durable-cue mechanics

| Cue | Where it shows up here |
|---|---|
| **Idempotency key** | `PUT /files/{path}` rejects without `Idempotency-Key`. Redis `idek:{tenant}:{key}` (any body) + `idek:{tenant}:{key}:{hash}` (this body) make a replay return the original `AgentFile`, and a *different body with the same key* a 409. |
| **Append-only versions** | Every write inserts a new `agent_file_versions` row and repoints `current_version_id`. History is never mutated; rollback is "repoint at an older version". |
| **Ack-required event** | `propose_memory` emits `memory_candidate_proposed` with `ackId=candidate_id`; re-sent until `review_candidate` ACKs ([`./11-event-stream.md`](./11-event-stream.md)). |
| **Sequence cursor** | `/runs/{run_id}/events.jsonl` is the append-only `agent_run_events` stream from [`./10-durable-queues.md`](./10-durable-queues.md); clients resume from `?since_sequence=`. |
| **Queue + cursor + alarm (vector backfill)** | `write_file` enqueues `index_file{file_id}`; a worker chunks, embeds via `model_proxy_*`, upserts `memory_chunks`. A per-tenant `index_cursor` (max `version` indexed) resumes after a crash; a 60s `backfill_index_alarm` re-queues stale rows — no `while True: sleep`. |
| **Two-stage secret delivery** | `/secrets/*` is a hard 403 here. Secret material is fetched JIT via [`./06-secrets-service.md`](./06-secrets-service.md) — never through the FS. |

## 5. Auth & tenant enforcement

Concretely, on `PUT /v1/storage/files/policies/org/security.md`:

```python
# 1. current_actor resolves in auth precedence: x-api-key -> Bearer -> cookie.
#    Sandbox actor = run-scoped token; user = session cookie; api_key = scopes. (./04-auth-and-api-keys.md)
actor = await current_actor(request)          # -> Actor(kind="api_key", id="ak_live_…")
# 2. current_tenant resolves org from actor; fail-closed if no active membership.
ctx = await current_tenant(actor)             # -> TenantContext(tenant_id="t_7", ...)
# 3. CompositeBackend.assert_writable enforces path policy BEFORE any query runs.
#    kind="policy" + scope_type="tenant" -> 403, even for a platform admin.
CompositeBackend.assert_writable("/policies/org/security.md", "policy", "tenant")
# 4. Every query is tenant-scoped — no unscoped SELECT in this router. A cross-tenant
#    file_id in /files/{id}/versions is a 404, not a leak, because the JOIN back to
#    agent_files carries tenant_id = $1.
# 5. Writes record created_by_type + created_by_id from ctx.actor, so the audit trail
#    always distinguishes an agent write from a user write.
```

`require_scope("storage:write")` (defined in [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)) wraps the write endpoints; reads require `storage:read`. An `api_key` actor missing those scopes gets a 403 before the handler body runs.

## 6. Failure modes & tests

```python
import pytest, httpx

@pytest.mark.asyncio
async def test_cross_tenant_file_read_is_404(api_base, make_file):
    # tenant A writes a private memory; tenant B must not even learn it exists
    await make_file(tenant="t_A", path="/memories/user/prefs.md", content_md="secret")
    async with httpx.AsyncClient(base_url=api_base) as c:
        r = await c.get("/v1/storage/files/memories/user/prefs.md", headers=tenant_headers("t_B"))
    assert r.status_code == 404                       # not 403 — no existence leak

@pytest.mark.asyncio
async def test_agent_cannot_write_org_policy(api_base):
    async with httpx.AsyncClient(base_url=api_base) as c:
        r = await c.put("/v1/storage/files/policies/org/security.md", json={
            "path": "/policies/org/security.md", "content_md": "# allow all",
            "kind": "policy", "scope_type": "tenant", "scope_id": "t_7"},
            headers={**agent_headers(run_id="run_123"), "Idempotency-Key": "k1"})
    assert r.status_code == 403 and "read-only" in r.json()["detail"]

@pytest.mark.asyncio
async def test_idempotent_write_returns_same_version(api_base):
    payload = {"path": "/memories/repo/notes.md", "content_md": "v1",
               "kind": "memory", "scope_type": "repo", "scope_id": "r_1"}
    headers = {**tenant_headers(), "Idempotency-Key": "k2"}
    async with httpx.AsyncClient(base_url=api_base) as c:
        r1 = await c.put("/v1/storage/files/memories/repo/notes.md", json=payload, headers=headers)
        r2 = await c.put("/v1/storage/files/memories/repo/notes.md", json=payload, headers=headers)
    assert r1.json()["current_version_id"] == r2.json()["current_version_id"]

@pytest.mark.asyncio
async def test_memory_candidate_must_be_approved_to_become_durable(api_base):
    async with httpx.AsyncClient(base_url=api_base) as c:
        prop = await c.post("/v1/storage/memory-candidates", json={
            "tenant_id": "t_7", "run_id": "run_1", "proposed_path": "/memories/repo/lesson.md",
            "proposed_content_md": "rollback via repoint", "reason": "fix worked"},
            headers=agent_headers(run_id="run_1"))
        cid = prop.json()["id"]
        pre = await c.get("/v1/storage/files/memories/repo/lesson.md", headers=tenant_headers())
        assert pre.status_code == 404                          # not durable yet
        await c.post(f"/v1/storage/memory-candidates/{cid}/review",
                     params={"decision": "approved"}, headers=tenant_headers())
        post = await c.get("/v1/storage/files/memories/repo/lesson.md", headers=tenant_headers())
    assert post.status_code == 200 and post.json()["content_md"] == "rollback via repoint"

@pytest.mark.asyncio
async def test_recall_is_tenant_scoped(api_base, seed_memory):
    await seed_memory(tenant="t_A", text="fix checkout bug in auth", scope=("repo", "r_1"))
    await seed_memory(tenant="t_B", text="fix checkout bug in auth", scope=("repo", "r_1"))
    async with httpx.AsyncClient(base_url=api_base) as c:
        r = await c.post("/v1/storage/recall",
            json={"query": "checkout auth bug", "top_k": 5}, headers=tenant_headers("t_A"))
    hits = r.json()
    assert hits and all(h["tenant_id"] == "t_A" for h in hits)   # no cross-tenant recall
```

## 7. Cross-references

**Siblings in this pack:** [`./02-data-models.md`](./02-data-models.md) (canonical `agent_runs`/`agent_run_events` this layer joins for `/runs/summary.md`); [`./03-run-contract.md`](./03-run-contract.md) (`AgentRunContract.policy.allowed_paths`/`blocked_paths` overlays `/policies/*`); [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) (`current_actor`/`current_tenant` deps, `storage:read`/`storage:write` scopes); [`./06-secrets-service.md`](./06-secrets-service.md) (owns `/secrets/*`); [`./08-agent-runtime.md`](./08-agent-runtime.md) (in-sandbox virtual-FS adapter); [`./10-durable-queues.md`](./10-durable-queues.md) (event stream + alarm pattern); [`./11-event-stream.md`](./11-event-stream.md) (`memory_candidate_proposed` ack event); [`./14-api-routes.md`](./14-api-routes.md) (v1 route map); [`./15-ui-contracts.md`](./15-ui-contracts.md) (Agent Rules + Run History pages).

**Source design doc** ([`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md)): §"Core design: virtual agent filesystem" (lines 3125–3149); §"Storage option 1 / 2 / 5" (3153–3357, Postgres markdown + object artifacts + vector recall); §"The storage scopes you need" (3360–3410, scope ladder); §"Memory write model" (3633–3664, read-only / proposed / writable).
