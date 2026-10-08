# Data Models & SQL Schemas

> File `02` of the pseudocode pack. Siblings referenced by relative path (e.g. `./03-run-contract.md`). Source: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"Minimal data model" (L2563), §"Data model sketch" (L3667), §"Event Schema" (L22585), §"Storage Split" (L22623), §"Env profiles" (L23293).

## 1. Purpose

This file is the **single source of truth for every persisted shape**. It defines the Pydantic v2 models that cross the wire, the SQL DDL that stores them, and the **storage split** between Postgres (identity, auth, billing, run metadata, secrets, env profiles) and SQLite/Durable-Object storage (chat sessions, message chunks, event cursors). Every row in every table carries `tenant_id`; every query is scoped through the `current_tenant` dependency.

Models IMPORT come verbatim from [`local://shared-contracts.md`](../../local/shared-contracts.md) (`Actor`, `TenantContext`, `AgentRunContract`, `AgentEvent`). This file EXTENDS them — never redefines. Concrete row types (`Secret`, `Environment`, `AgentRun`, `EnvironmentProfile`, …) are consumed by `./03-run-contract.md`, `./06-secrets-service.md`, `./07-environment-profiles.md`, `./11-event-stream.md`.

## 2. Data shapes

### 2.1 Storage split

```mermaid
sequenceDiagram
    participant S as Sandbox
    participant CP as Control Plane
    participant PG as Postgres (identity/auth/runs)
    participant DO as SQLite/DO (chat/cursors)
    S->>CP: POST /internal/agent-runs/{id}/bootstrap (RUN_TOKEN)
    CP->>PG: read run + resolve secrets + mint ghs_/model_proxy_
    CP-->>S: AgentRunContract + JIT tokens
    S->>CP: POST /events (sequence N, ackId)
    CP->>PG: insert agent_run_events
    CP->>DO: upsert event_cursor(run_id, N)
    CP-->>S: 202 {ackId, committed: N}
```

**Postgres owns** identity/auth/billing/run-metadata: tenants, users, memberships, api_keys, github_installations, repositories, environments, secrets (+versions+policies), agent_runs (+events+artifacts+approvals+costs), pull_requests, audit_logs, evals, agent_files (+versions), environment_profiles (+versions+setup_runs+issues+repairs). **SQLite/DO owns** chat/session/cursor: chat_sessions, chat_messages, chat_message_chunks, session_ui_state, chat_summaries, event_cursors. **The sandbox never touches either DB directly** — it talks to the control plane with a `run_*` token.

### 2.2 Pydantic v2 models (extending shared contracts)

```python
from pydantic import BaseModel, Field, EmailStr
from datetime import datetime
from typing import Literal, Any
# IMPORT (do not redefine): Actor, TenantContext, GitPermissions, RunPolicy,
#   ModelConfig, AgentRunContract, AgentEvent — from local://shared-contracts.md

ScopeType = Literal["org", "team", "repo", "environment"]
RunStatus = Literal["queued","allocating","booting","bootstrapping","running","awaiting_approval",
    "completed","failed","timed_out","cancelling","destroyed"]

class Tenant(BaseModel):
    tenant_id: str; organization_id: str; name: str
    plan: Literal["free","pro","enterprise"] = "free"; created_at: datetime
class User(BaseModel):
    user_id: str; email: EmailStr; display_name: str | None = None; github_user_id: str | None = None
class TenantMembership(BaseModel):
    tenant_id: str; user_id: str
    role: Literal["owner","admin","member","billing"] = "member"; accepted_at: datetime | None = None
class Team(BaseModel):
    team_id: str; tenant_id: str; name: str
class ApiKey(BaseModel):
    api_key_id: str; tenant_id: str; name: str; prefix: str            # first 12 chars of ak_live_*
    hashed_secret: str                                                 # never plaintext
    scopes: set[str] = set()                                           # {"runs:write","secrets:read"}
    created_by_user_id: str | None = None; last_used_at: datetime | None = None
    revoked_at: datetime | None = None
class GithubInstallation(BaseModel):
    installation_id: str; tenant_id: str; account_login: str; app_id: int
    target_type: Literal["User","Organization"]; suspended_at: datetime | None = None
class Repository(BaseModel):
    repo_id: str; tenant_id: str; installation_id: str; full_name: str
    clone_url: str; default_branch: str; archived: bool = False
class RepositoryPermission(BaseModel):
    repo_id: str; actor_kind: Literal["user","api_key","team"]; actor_id: str
    permission: Literal["read","write","admin"]
class Environment(BaseModel):
    environment_id: str; tenant_id: str; name: str; scope_type: ScopeType; scope_id: str
    setup_instructions: str | None = None; profile_id: str | None = None
class EnvironmentBinding(BaseModel):
    environment_id: str; repo_id: str; auto_setup: bool = False
class EnvironmentVariable(BaseModel):
    environment_id: str; key: str; value: str; source: Literal["inline","secret_ref"]
class Secret(BaseModel):
    secret_id: str; tenant_id: str; name: str; scope_type: ScopeType; scope_id: str
    current_version: int; kms_key_id: str; created_by: str
    created_at: datetime; deleted_at: datetime | None = None
class SecretVersion(BaseModel):
    version_id: str; secret_id: str; version: int; encrypted_value: bytes   # KMS envelope ciphertext
    created_by: str; created_at: datetime; revoked_at: datetime | None = None
class SecretAccessPolicy(BaseModel):
    policy_id: str; secret_id: str; tenant_id: str; effect: Literal["allow","deny"]
    principal: Literal["actor","api_key","run"]; principal_id: str
    actions: set[Literal["read","decrypt","rotate"]]
class AgentRun(BaseModel):                                       # row form of AgentRunContract
    run_id: str; tenant_id: str; repo_id: str; environment_id: str
    created_by_user_id: str | None = None; created_by_api_key_id: str | None = None
    task: str; status: RunStatus = "queued"; agent_mode: Literal["propose","act"] = "act"
    base_branch: str; working_branch: str; pull_request_url: str | None = None
    idempotency_key: str | None = None; last_event_sequence: int = 0  # replay-after-crash cursor
    started_at: datetime | None = None; completed_at: datetime | None = None
class AgentRunArtifact(BaseModel):
    artifact_id: str; tenant_id: str; run_id: str
    kind: Literal["diff","logs","screenshot","eval_report","snapshot"]
    storage_key: str; content_type: str; size_bytes: int; created_at: datetime
class AgentRunApproval(BaseModel):
    approval_id: str; tenant_id: str; run_id: str; requested_by: str; action: str
    status: Literal["pending","approved","rejected","expired"] = "pending"
    decided_by: str | None = None; decided_at: datetime | None = None; expires_at: datetime
class AgentRunCost(BaseModel):
    run_id: str; tenant_id: str; provider: str; input_tokens: int; output_tokens: int
    usd_micros: int                                              # 1e-6 USD, integer math
    recorded_at: datetime
class PullRequest(BaseModel):
    pr_id: str; tenant_id: str; run_id: str; repo_id: str
    number: int; html_url: str; state: Literal["open","closed","merged"]
class AuditLog(BaseModel):
    audit_id: str; tenant_id: str
    actor_kind: Literal["user","api_key","sandbox","system"]; actor_id: str
    action: str; target_type: str; target_id: str; payload: dict[str, Any]; created_at: datetime
class Eval(BaseModel):
    eval_id: str; tenant_id: str; name: str
    grader: Literal["exit_code","regex","llm_judge","snapshot_diff"]; config: dict[str, Any]
class EvalRun(BaseModel):
    eval_run_id: str; tenant_id: str; eval_id: str; agent_run_id: str
    verdict: Literal["pass","fail","error","pending"] = "pending"
    started_at: datetime; completed_at: datetime | None = None
class AgentFile(BaseModel):
    file_id: str; tenant_id: str; scope_type: ScopeType; scope_id: str; path: str
    kind: Literal["policy","memory","skill","run_summary"]; current_version_id: str
    writable_by_agent: bool = False; visibility: Literal["private","team","org"] = "team"
class AgentFileVersion(BaseModel):
    version_id: str; file_id: str; version: int; content_md: str; content_hash: str
    created_by_type: Literal["user","agent","system"]; created_by_id: str; change_summary: str | None = None
class MemoryCandidate(BaseModel):
    candidate_id: str; tenant_id: str; run_id: str; proposed_path: str; proposed_content_md: str
    reason: str; status: Literal["pending","approved","rejected"] = "pending"; reviewed_by: str | None = None
class EnvironmentProfile(BaseModel):
    profile_id: str; tenant_id: str; repo_id: str; name: str
    status: Literal["draft","verified","stale","failed"] = "draft"
    confidence_score: float = 0.0; current_version_id: str
    last_verified_commit: str | None = None; last_verified_at: datetime | None = None
class EnvironmentProfileVersion(BaseModel):
    version_id: str; profile_id: str; version: int; base_image: str
    package_manager: Literal["npm","pnpm","yarn","bun","pip","uv","cargo","go","mix","none"]
    install_commands: list[str]; setup_commands: list[str]; test_commands: list[str]
    lint_commands: list[str]; build_commands: list[str]; start_commands: list[str]
    services: list[dict[str, Any]]; required_secrets: list[str]; generated_files: dict[str, str]
    network_policy: Literal["none","allowlist","open"]; created_by: str
class EnvironmentSetupRun(BaseModel):
    setup_run_id: str; tenant_id: str; repo_id: str; profile_id: str
    status: Literal["detecting","building","verifying","succeeded","failed"]
    harness_type: Literal["docker","modal","daytona","k8s"]; sandbox_provider: str
    sandbox_id: str | None = None; detective_session_id: str | None = None
    builder_session_id: str | None = None; verifier_session_id: str | None = None
    logs_artifact_id: str | None = None; created_by: str
class EnvironmentIssue(BaseModel):
    issue_id: str; tenant_id: str; setup_run_id: str
    issue_type: Literal["missing_secret","port_conflict","build_error","test_flake","start_timeout","lint_failure"]
    severity: Literal["info","warn","error","fatal"]; payload: dict[str, Any]
    status: Literal["open","repairing","resolved","wontfix"] = "open"
class EnvironmentRepair(BaseModel):
    repair_id: str; tenant_id: str; issue_id: str; proposed_change: dict[str, Any]
    status: Literal["proposed","approved","applied","rejected"] = "proposed"
    approved_by: str | None = None; applied_at: datetime | None = None
```

### 2.3 SQL DDL — Postgres (authoritative)

```sql
-- identity / auth / billing
CREATE TABLE tenants (tenant_id TEXT PRIMARY KEY, organization_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE users (user_id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,
    display_name TEXT, github_user_id TEXT UNIQUE);
CREATE TABLE tenant_memberships (tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    user_id TEXT NOT NULL REFERENCES users(user_id), role TEXT NOT NULL DEFAULT 'member',
    accepted_at TIMESTAMPTZ, PRIMARY KEY (tenant_id, user_id));
CREATE TABLE teams (team_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    name TEXT NOT NULL, UNIQUE (tenant_id, name));
CREATE TABLE api_keys (api_key_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    name TEXT NOT NULL, prefix TEXT NOT NULL, hashed_secret TEXT NOT NULL, scopes TEXT[] NOT NULL DEFAULT '{}',
    created_by_user_id TEXT REFERENCES users(user_id), last_used_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_api_keys_hash ON api_keys(tenant_id, hashed_secret) WHERE revoked_at IS NULL;
-- github
CREATE TABLE github_installations (installation_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    account_login TEXT NOT NULL, app_id INT NOT NULL, target_type TEXT NOT NULL, suspended_at TIMESTAMPTZ);
CREATE TABLE repositories (repo_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    installation_id TEXT NOT NULL REFERENCES github_installations(installation_id), full_name TEXT NOT NULL,
    clone_url TEXT NOT NULL, default_branch TEXT NOT NULL, archived BOOLEAN NOT NULL DEFAULT false);
CREATE INDEX idx_repos_tenant ON repositories(tenant_id, full_name);
-- environments + secrets (tenant-specific KMS encryption context; see ./06-secrets-service.md)
CREATE TABLE environments (environment_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    name TEXT NOT NULL, scope_type TEXT NOT NULL, scope_id TEXT NOT NULL, setup_instructions TEXT, profile_id TEXT,
    UNIQUE (tenant_id, scope_type, scope_id, name));
CREATE TABLE environment_bindings (environment_id TEXT NOT NULL REFERENCES environments(environment_id),
    repo_id TEXT NOT NULL REFERENCES repositories(repo_id), auto_setup BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (environment_id, repo_id));
CREATE TABLE environment_variables (environment_id TEXT NOT NULL REFERENCES environments(environment_id),
    key TEXT NOT NULL, value TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY (environment_id, key));
CREATE TABLE secrets (secret_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    name TEXT NOT NULL, scope_type TEXT NOT NULL, scope_id TEXT NOT NULL, current_version INT NOT NULL DEFAULT 1,
    kms_key_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ, UNIQUE (tenant_id, scope_type, scope_id, name));
CREATE TABLE secret_versions (version_id TEXT PRIMARY KEY, secret_id TEXT NOT NULL REFERENCES secrets(secret_id),
    version INT NOT NULL, encrypted_value BYTEA NOT NULL, created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), revoked_at TIMESTAMPTZ, UNIQUE (secret_id, version));
CREATE TABLE secret_access_policies (policy_id TEXT PRIMARY KEY, secret_id TEXT NOT NULL REFERENCES secrets(secret_id),
    tenant_id TEXT NOT NULL, effect TEXT NOT NULL, principal TEXT NOT NULL, principal_id TEXT NOT NULL, actions TEXT[] NOT NULL);
-- runs + events + artifacts + approvals + costs
CREATE TABLE agent_runs (run_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),
    repo_id TEXT NOT NULL REFERENCES repositories(repo_id), environment_id TEXT NOT NULL REFERENCES environments(environment_id),
    created_by_user_id TEXT REFERENCES users(user_id), created_by_api_key_id TEXT REFERENCES api_keys(api_key_id),
    task TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', agent_mode TEXT NOT NULL DEFAULT 'act',
    base_branch TEXT NOT NULL, working_branch TEXT NOT NULL, pull_request_url TEXT,
    idempotency_key TEXT, last_event_sequence INT NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_runs_tenant_status ON agent_runs(tenant_id, status, created_at DESC);
CREATE UNIQUE INDEX idx_runs_idem ON agent_runs(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE agent_run_events (event_id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES agent_runs(run_id), sequence INT NOT NULL, event_type TEXT NOT NULL,
    payload JSONB NOT NULL, source TEXT NOT NULL, trace_id TEXT, redaction_status TEXT NOT NULL DEFAULT 'clean',
    ack_id TEXT, acked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (run_id, sequence));
CREATE INDEX idx_events_run_seq ON agent_run_events(tenant_id, run_id, sequence);
CREATE INDEX idx_events_unacked ON agent_run_events(tenant_id, ack_id) WHERE ack_id IS NOT NULL AND acked_at IS NULL;
CREATE TABLE agent_run_artifacts (artifact_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES agent_runs(run_id), kind TEXT NOT NULL, storage_key TEXT NOT NULL,
    content_type TEXT NOT NULL, size_bytes BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_artifacts_run ON agent_run_artifacts(tenant_id, run_id);
CREATE TABLE agent_run_approvals (approval_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES agent_runs(run_id), requested_by TEXT NOT NULL, action TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT, decided_at TIMESTAMPTZ, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE agent_run_costs (run_id TEXT NOT NULL REFERENCES agent_runs(run_id), tenant_id TEXT NOT NULL,
    provider TEXT NOT NULL, input_tokens INT NOT NULL, output_tokens INT NOT NULL, usd_micros BIGINT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (run_id, provider, recorded_at));
CREATE TABLE pull_requests (pr_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES agent_runs(run_id), repo_id TEXT NOT NULL REFERENCES repositories(repo_id),
    number INT NOT NULL, html_url TEXT NOT NULL, state TEXT NOT NULL);
CREATE TABLE audit_logs (audit_id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, actor_kind TEXT NOT NULL,
    actor_id TEXT NOT NULL, action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL,
    payload JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_audit_tenant_time ON audit_logs(tenant_id, created_at DESC);
-- evals
CREATE TABLE evals (eval_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
    grader TEXT NOT NULL, config JSONB NOT NULL, UNIQUE (tenant_id, name));
CREATE TABLE eval_runs (eval_run_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, eval_id TEXT NOT NULL,
    agent_run_id TEXT NOT NULL REFERENCES agent_runs(run_id), verdict TEXT NOT NULL DEFAULT 'pending',
    started_at TIMESTAMPTZ NOT NULL, completed_at TIMESTAMPTZ);
-- agent files (virtual FS; see ./13-storage-layer.md)
CREATE TABLE agent_files (file_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, scope_type TEXT NOT NULL,
    scope_id TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, current_version_id TEXT NOT NULL,
    writable_by_agent BOOLEAN NOT NULL DEFAULT false, visibility TEXT NOT NULL DEFAULT 'team',
    UNIQUE (tenant_id, scope_type, scope_id, path));
CREATE TABLE agent_file_versions (version_id TEXT PRIMARY KEY, file_id TEXT NOT NULL REFERENCES agent_files(file_id),
    version INT NOT NULL, content_md TEXT NOT NULL, content_hash TEXT NOT NULL, created_by_type TEXT NOT NULL,
    created_by_id TEXT NOT NULL, change_summary TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (file_id, version));
CREATE TABLE memory_candidates (candidate_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES agent_runs(run_id), proposed_path TEXT NOT NULL,
    proposed_content_md TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    reviewed_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- env profiles + setup runs (see ./07-environment-profiles.md)
CREATE TABLE environment_profiles (profile_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    repo_id TEXT NOT NULL REFERENCES repositories(repo_id), name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
    confidence_score REAL NOT NULL DEFAULT 0, current_version_id TEXT NOT NULL, last_verified_commit TEXT,
    last_verified_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE environment_profile_versions (version_id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES environment_profiles(profile_id), version INT NOT NULL, base_image TEXT NOT NULL,
    package_manager TEXT NOT NULL, install_commands JSONB NOT NULL, setup_commands JSONB NOT NULL, test_commands JSONB NOT NULL,
    lint_commands JSONB NOT NULL, build_commands JSONB NOT NULL, start_commands JSONB NOT NULL, services JSONB NOT NULL,
    required_secrets JSONB NOT NULL, generated_files JSONB NOT NULL, network_policy TEXT NOT NULL, validation JSONB NOT NULL,
    created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE environment_setup_runs (setup_run_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    repo_id TEXT NOT NULL REFERENCES repositories(repo_id), profile_id TEXT NOT NULL REFERENCES environment_profiles(profile_id),
    status TEXT NOT NULL, harness_type TEXT NOT NULL, sandbox_provider TEXT NOT NULL, sandbox_id TEXT,
    detective_session_id TEXT, builder_session_id TEXT, verifier_session_id TEXT, started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ, logs_artifact_id TEXT, created_by TEXT NOT NULL);
CREATE TABLE environment_setup_events (event_id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL,
    setup_run_id TEXT NOT NULL REFERENCES environment_setup_runs(setup_run_id), sequence INT NOT NULL,
    event_type TEXT NOT NULL, payload JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (setup_run_id, sequence));
CREATE TABLE environment_issues (issue_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    setup_run_id TEXT NOT NULL REFERENCES environment_setup_runs(setup_run_id), issue_type TEXT NOT NULL,
    severity TEXT NOT NULL, payload JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'open',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), resolved_at TIMESTAMPTZ);
CREATE TABLE environment_repairs (repair_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    issue_id TEXT NOT NULL REFERENCES environment_issues(issue_id), proposed_change JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'proposed', approved_by TEXT, applied_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- idempotency ledger (consulted by every state-changing endpoint in §3)
CREATE TABLE idempotency (tenant_id TEXT NOT NULL, key TEXT NOT NULL, table_name TEXT NOT NULL,
    resource_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, key, table_name));
```

### 2.4 SQL DDL — SQLite / Durable Object (chat + cursors)

```sql
-- Co-located with the DO owning the chat session. NOT authoritative for identity.
CREATE TABLE chat_sessions (session_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, run_id TEXT,
    user_id TEXT, title TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE chat_messages (message_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES chat_sessions(session_id),
    role TEXT NOT NULL, content TEXT NOT NULL, trace_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE chat_message_chunks (chunk_id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL REFERENCES chat_messages(message_id), ordinal INT NOT NULL, delta TEXT NOT NULL,
    UNIQUE (message_id, ordinal));
CREATE TABLE session_ui_state (session_id TEXT PRIMARY KEY REFERENCES chat_sessions(session_id),
    scroll_y REAL, expanded_trace_id TEXT, payload TEXT);
CREATE TABLE chat_summaries (session_id TEXT PRIMARY KEY REFERENCES chat_sessions(session_id),
    summary TEXT NOT NULL, generated_at TEXT NOT NULL);
-- per-subscriber cursor the SSE/WS layer reads to resume a stream after reconnect
CREATE TABLE event_cursors (run_id TEXT NOT NULL, subscriber_id TEXT NOT NULL,
    last_acked_sequence INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (run_id, subscriber_id));
```

## 3. FastAPI pseudocode

```python
# routers/data.py — typed dependencies + CRUD for the data plane.
# Auth precedence, idempotency, and tenant scoping are enforced HERE, not in handlers.
from fastapi import APIRouter, Depends, HTTPException, Header, Request, Response
from pydantic import BaseModel, Field
from typing import Annotated, Literal
import asyncpg, json, ulid
from .shared import Actor, TenantContext          # IMPORT from shared-contracts
from .models02 import Secret, Environment, AgentRun

router = APIRouter(prefix="/v1", tags=["data"])

class Pool:
    async def acquire(self): ...                  # async ctx mgr returning a connection
    async def tx(self): ...                       # async ctx mgr, READ COMMITTED, auto-rollback
PoolDep = Annotated[Pool, Depends(get_pool)]

# ---- Typed auth dependencies. Order is load-bearing: x-api-key -> Bearer -> cookie ----
async def current_actor(
    request: Request,
    x_api_key: Annotated[str | None, Header()] = None,
    authorization: Annotated[str | None, Header()] = None,
) -> Actor:
    if x_api_key and x_api_key.startswith("ak_live_"):
        actor = await lookup_api_key(x_api_key)   # scopes attached in TenantContext
        if actor: return actor
    if authorization and authorization.lower().startswith("bearer "):
        tok = authorization.split(" ", 1)[1]
        if tok.startswith("run_"): return await verify_run_token(tok)   # sandbox caller
        return await verify_session_token(tok)                          # user caller
    if request.cookies.get("better-auth.session_token"):
        return await better_auth_session(request.cookies)
    raise HTTPException(401, "no credential matched precedence chain")

async def current_tenant(actor: Annotated[Actor, Depends(current_actor)],
                         request: Request) -> TenantContext:
    # resolveContext(): explicit x-active-org wins, else earliest membership,
    # else personal workspace. Fails closed on a stale org id.
    ctx = await resolve_context(actor, request.headers.get("x-active-org"))
    if ctx is None:
        raise HTTPException(403, "no active organization; call POST /v1/context first")
    return ctx

ActorDep = Annotated[Actor, Depends(current_actor)]
TenantDep = Annotated[TenantContext, Depends(current_tenant)]

def require_scopes(*needed: str):
    async def _guard(ctx: TenantDep) -> TenantContext:
        missing = set(needed) - ctx.scopes
        if missing: raise HTTPException(403, f"missing scopes: {sorted(missing)}")
        return ctx
    return _guard

# ---- Idempotency -------------------------------------------------------------
def idem_key(header: Annotated[str | None, Header(alias="Idempotency-Key")] = None) -> str | None:
    return header
IdemDep = Annotated[str | None, Depends(idem_key)]

async def idempotent_replay(pool: PoolDep, tenant_id: str, key: str | None, table: str) -> str | None:
    if not key: return None
    async with pool.acquire() as c:
        row = await c.fetchrow(
            "SELECT resource_id FROM idempotency WHERE tenant_id=$1 AND key=$2 AND table_name=$3",
            tenant_id, key, table)
        return row["resource_id"] if row else None

async def claim_idempotency(pool: PoolDep, tenant_id: str, key: str | None, table: str, rid: str) -> None:
    if not key: return
    async with pool.acquire() as c:
        await c.execute(
            "INSERT INTO idempotency(tenant_id,key,table_name,resource_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            tenant_id, key, table, rid)

# ---- Secrets CRUD ------------------------------------------------------------
class CreateSecretIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    scope_type: Literal["org","team","repo","environment"]; scope_id: str
    encrypted_value: bytes; kms_key_id: str

@router.post("/secrets", response_model=Secret, status_code=201)
async def create_secret(body: CreateSecretIn,
                        ctx: Annotated[TenantContext, Depends(require_scopes("secrets:write"))],
                        pool: PoolDep, idem: IdemDep) -> Secret:
    if prior := await idempotent_replay(pool, ctx.tenant_id, idem, "secrets"):
        return await get_secret(pool, ctx.tenant_id, prior)
    sid, vid = f"sec_{ulid.new()}", f"secv_{ulid.new()}"
    async with pool.tx() as tx:
        await tx.execute(
            "INSERT INTO secrets(secret_id,tenant_id,name,scope_type,scope_id,"
            "current_version,kms_key_id,created_by) VALUES($1,$2,$3,$4,$5,1,$6,$7)",
            sid, ctx.tenant_id, body.name, body.scope_type, body.scope_id, body.kms_key_id, ctx.actor.id)
        await tx.execute(
            "INSERT INTO secret_versions(version_id,secret_id,version,encrypted_value,created_by) "
            "VALUES($1,$2,1,$3,$4)", vid, sid, body.encrypted_value, ctx.actor.id)
    await claim_idempotency(pool, ctx.tenant_id, idem, "secrets", sid)
    await emit_audit(ctx, "secret.create", "secret", sid, {"name": body.name})
    return await get_secret(pool, ctx.tenant_id, sid)

@router.get("/secrets", response_model=list[Secret])
async def list_secrets(ctx: Annotated[TenantContext, Depends(require_scopes("secrets:read"))],
                       pool: PoolDep, scope_type: str | None = None, limit: int = 50) -> list[Secret]:
    # NOTE: never SELECT encrypted_value here. Metadata only; JIT decrypt happens in sandbox.
    async with pool.acquire() as c:
        rows = await c.fetch(
            "SELECT secret_id,tenant_id,name,scope_type,scope_id,current_version,kms_key_id,"
            "created_by,created_at FROM secrets WHERE tenant_id=$1 AND deleted_at IS NULL "
            "AND ($2::text IS NULL OR scope_type=$2) ORDER BY created_at DESC LIMIT $3",
            ctx.tenant_id, scope_type, min(limit, 200))
    return [Secret(**dict(r)) for r in rows]

# ---- Environments CRUD -------------------------------------------------------
class CreateEnvironmentIn(BaseModel):
    name: str; scope_type: Literal["org","team","repo"]; scope_id: str
    profile_id: str | None = None; setup_instructions: str | None = None

@router.post("/environments", response_model=Environment, status_code=201)
async def create_environment(body: CreateEnvironmentIn, ctx: TenantDep,
                             pool: PoolDep, idem: IdemDep) -> Environment:
    if prior := await idempotent_replay(pool, ctx.tenant_id, idem, "environments"):
        return await get_environment(pool, ctx.tenant_id, prior)
    eid = f"env_{ulid.new()}"
    async with pool.tx() as tx:
        await tx.execute(
            "INSERT INTO environments(environment_id,tenant_id,name,scope_type,scope_id,"
            "setup_instructions,profile_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
            eid, ctx.tenant_id, body.name, body.scope_type, body.scope_id,
            body.setup_instructions, body.profile_id)
    await claim_idempotency(pool, ctx.tenant_id, idem, "environments", eid)
    return await get_environment(pool, ctx.tenant_id, eid)

# ---- Runs: enqueue (durable queue touched here; full FSM in ./10-durable-queues.md)
class EnqueueRunIn(BaseModel):
    repo_id: str; environment_id: str; task: str
    agent_mode: Literal["propose","act"] = "act"; base_branch: str; working_branch: str

@router.post("/agent-runs", response_model=AgentRun, status_code=202)
async def enqueue_run(body: EnqueueRunIn,
                      ctx: Annotated[TenantContext, Depends(require_scopes("runs:write"))],
                      pool: PoolDep, idem: IdemDep, response: Response) -> AgentRun:
    if prior := await idempotent_replay(pool, ctx.tenant_id, idem, "agent_runs"):
        response.headers["X-Idempotent-Replay"] = "true"
        return await get_run(pool, ctx.tenant_id, prior)
    run_id = f"run_{ulid.new()}"
    async with pool.tx() as tx:
        await tx.execute(
            "INSERT INTO agent_runs(run_id,tenant_id,repo_id,environment_id,"
            "created_by_user_id,created_by_api_key_id,task,status,agent_mode,base_branch,"
            "working_branch,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,'queued',$8,$9,$10,$11)",
            run_id, ctx.tenant_id, body.repo_id, body.environment_id,
            ctx.actor.id if ctx.actor.kind == "user" else None,
            ctx.actor.id if ctx.actor.kind == "api_key" else None,
            body.task, body.agent_mode, body.base_branch, body.working_branch, idem)
        await tx.execute("INSERT INTO run_queue(run_id,tenant_id,visible_after) VALUES($1,$2,now())",
                         run_id, ctx.tenant_id)
        await enqueue_alarm("exec_timeout", run_id, delay_seconds=300)   # alarm, NOT sleep
    await claim_idempotency(pool, ctx.tenant_id, idem, "agent_runs", run_id)
    await emit_audit(ctx, "run.enqueue", "agent_run", run_id, {"repo": body.repo_id})
    return await get_run(pool, ctx.tenant_id, run_id)

# ---- Events: append (sandbox -> control plane; ack required) -----------------
class AppendEventIn(BaseModel):
    sequence: int; event_type: str; payload: dict
    source: Literal["sandbox","control_plane","eval_runner","approver"]; trace_id: str
    redaction_status: Literal["clean","redacted","failed"] = "clean"

@router.post("/internal/agent-runs/{run_id}/events", status_code=202)
async def append_event(run_id: str, body: AppendEventIn,
                       ctx: Annotated[TenantContext, Depends(current_tenant)], pool: PoolDep) -> dict:
    if ctx.actor.kind != "sandbox":
        raise HTTPException(403, "only sandbox actors append events")
    ack_id = f"ack_{ulid.new()}"
    async with pool.tx() as tx:
        # UNIQUE(run_id, sequence) makes the insert idempotent: crash-replay is safe.
        try:
            await tx.execute(
                "INSERT INTO agent_run_events(tenant_id,run_id,sequence,event_type,payload,"
                "source,trace_id,redaction_status,ack_id) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)",
                ctx.tenant_id, run_id, body.sequence, body.event_type,
                json.dumps(body.payload), body.source, body.trace_id, body.redaction_status, ack_id)
        except asyncpg.UniqueViolationError:
            return {"ackId": None, "committed": body.sequence, "duplicate": True}
        await tx.execute(
            "UPDATE agent_runs SET last_event_sequence=$2 WHERE run_id=$1 AND tenant_id=$3",
            run_id, body.sequence, ctx.tenant_id)
    await register_ack(ack_id, run_id, body.sequence)   # retry until ACKed; see ./10-durable-queues.md
    return {"ackId": ack_id, "committed": body.sequence}

@router.post("/internal/agent-runs/{run_id}/events/{ack_id}/ack")
async def ack_event(run_id: str, ack_id: str, ctx: TenantDep, pool: PoolDep) -> dict:
    async with pool.tx() as tx:
        n = await tx.execute(
            "UPDATE agent_run_events SET acked_at=now() WHERE run_id=$1 AND ack_id=$2 "
            "AND tenant_id=$3 AND acked_at IS NULL", run_id, ack_id, ctx.tenant_id)
    await clear_ack(ack_id)                       # stop the retry alarm
    return {"acked": n.endswith("1")}
```

## 4. Durable-cue mechanics

This slice implements four load-bearing patterns from the shared contracts:

- **Idempotency keys.** Every write endpoint (`POST /secrets`, `/environments`, `/agent-runs`) accepts `Idempotency-Key` and consults the `idempotency(tenant_id, key, table_name, resource_id)` ledger before doing work. A retry within the key window returns the originally-committed resource; `X-Idempotent-Replay: true` signals the replay.
- **Ack-required events.** `append_event` commits the row, then registers `ack_id` with the durable queue. Critical event types (`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`) are retried until `POST .../events/{ack_id}/ack` lands. `idx_events_unacked` makes the "what needs resending?" query cheap.
- **Sequence cursors.** `agent_run_events` has `UNIQUE(run_id, sequence)`, so replay from `agent_runs.last_event_sequence` after a crash is idempotent. SQLite `event_cursors` holds per-subscriber `last_acked_sequence` so the SSE/WS layer (`./11-event-stream.md`) resumes a UI stream after a dropped socket without re-emitting old events.
- **Alarm-driven watchdogs.** `enqueue_run` calls `enqueue_alarm("exec_timeout", run_id, delay_seconds=300)` rather than sleeping. Alarms (exec_timeout 5m, heartbeat_stale 1m, connecting_timeout 30s, inactivity 30m) are the only wakeup mechanism — no `asyncio.sleep` polling loops. See `./10-durable-queues.md`.

## 5. Auth & tenant enforcement

Concrete enforcement on `POST /v1/secrets`:

```python
# Request: x-api-key: ak_live_...
#   -> current_actor  -> Actor(kind="api_key", id="key_01J...")
#   -> current_tenant -> TenantContext(tenant_id="tnt_acme", scopes={"secrets:write", ...})
#   -> require_scopes("secrets:write") short-circuits 403 if scope missing.
# Then every SQL binds tenant_id=$ctx.tenant_id. A cross-tenant read is structurally
# impossible: SELECT ... WHERE secrets.tenant_id=$1 (ctx.tenant_id), never WHERE secret_id=$1.
# Routers NEVER accept tenant_id from the request body — the tenant always comes from the
# resolved context. So cross-tenant access requires a literal bug in resolve_context(),
# not a missing WHERE clause. Audit logs are tenant-partitioned for compliance.
```

The `current_actor` -> `current_tenant` -> `require_scopes` chain is the only path into a handler. Auth precedence (`x-api-key` -> `Bearer run_*/session` -> cookie) is fixed inside `current_actor`; a stolen API key with the right scopes still cannot escape its tenant because the tenant is bound server-side, not client-supplied.

## 6. Failure modes & tests

```python
# tests/test_data_models.py — three edge cases covering idempotency, tenant isolation, durable replay.
import pytest, httpx
from .conftest import api_key_headers, sandbox_token_headers, seed_run

@pytest.mark.asyncio
async def test_idempotent_secret_create_returns_same_id(async_client: httpx.AsyncClient, pool):
    # A retried POST with the same Idempotency-Key must return the first resource, not create a second.
    body = {"name": "OPENAI_API_KEY", "scope_type": "org", "scope_id": "tnt_acme",
            "encrypted_value": b"\x01\x02", "kms_key_id": "kms_01"}
    h = {**api_key_headers(scopes={"secrets:write"}), "Idempotency-Key": "idem_77"}
    r1 = await async_client.post("/v1/secrets", json=body, headers=h)
    r2 = await async_client.post("/v1/secrets", json=body, headers=h)
    assert r1.status_code == 201 and r2.status_code == 201
    assert r1.json()["secret_id"] == r2.json()["secret_id"]
    assert r2.headers["X-Idempotent-Replay"] == "true"
    async with pool.acquire() as c:
        n = await c.fetchval("SELECT count(*) FROM secrets WHERE tenant_id=$1", "tnt_acme")
    assert n == 1                                    # exactly one row, not two

@pytest.mark.asyncio
async def test_cross_tenant_read_is_impossible(async_client: httpx.AsyncClient):
    # Tenant A creates; tenant B's key must 404 (not 403 — no name leak via error message).
    h_a = api_key_headers(scopes={"secrets:write","secrets:read"}, tenant="tnt_a")
    h_b = api_key_headers(scopes={"secrets:read"}, tenant="tnt_b")
    created = await async_client.post("/v1/secrets", json={
        "name": "STRIPE", "scope_type": "org", "scope_id": "tnt_a",
        "encrypted_value": b"\x09", "kms_key_id": "kms_01"}, headers=h_a)
    sid = created.json()["secret_id"]
    leak = await async_client.get(f"/v1/secrets/{sid}", headers=h_b)
    assert leak.status_code == 404                   # structurally cannot read another tenant's row

@pytest.mark.asyncio
async def test_event_append_is_idempotent_on_sequence(async_client, pool):
    # Sandbox crash-replay: re-sending sequence N must not duplicate the event row.
    run_id = await seed_run(pool, tenant="tnt_a")
    body = {"sequence": 1, "event_type": "run.started", "payload": {"v": 1},
            "source": "sandbox", "trace_id": "tr_1"}
    h = sandbox_token_headers(run_id=run_id)
    r1 = await async_client.post(f"/v1/internal/agent-runs/{run_id}/events", json=body, headers=h)
    r2 = await async_client.post(f"/v1/internal/agent-runs/{run_id}/events", json=body, headers=h)
    assert r1.status_code == 202 and r2.status_code == 202
    assert r2.json()["duplicate"] is True and r2.json()["ackId"] is None
    async with pool.acquire() as c:
        n = await c.fetchval("SELECT count(*) FROM agent_run_events WHERE run_id=$1", run_id)
    assert n == 1
```

Other failure modes hardened in siblings: missing-scope -> 403 and non-sandbox-actor-on-internal-channel -> 403 (both verified by the `require_scopes` / `current_actor.kind` guards above); orphaned `agent_run_events` after a force-destroy (`./10-durable-queues.md`); unacked critical events piling up under partition (`./11-event-stream.md`); KMS-key rotation invalidating `secret_versions.encrypted_value` (`./06-secrets-service.md`).

## 7. Cross-references

- **Shared contracts:** [`../../local/shared-contracts.md`](../../local/shared-contracts.md) — `Actor`, `TenantContext`, `AgentRunContract`, `AgentEvent` imported, not redefined.
- **Siblings:** `./03-run-contract.md` (signed contract = `agent_runs` row + resolved secret refs + policy); `./04-auth-and-api-keys.md` (`api_keys`/`api_key_scopes` + Better Auth bridge behind `current_actor`); `./05-github-integration.md` (`github_installations`/`repositories`/`repository_permissions` + webhooks); `./06-secrets-service.md` (KMS envelopes, `secret_versions` rotation, JIT decrypt-at-spawn); `./07-environment-profiles.md` (`environment_profiles` + Detective/Builder/Verifier against `environment_setup_runs`); `./10-durable-queues.md` (`run_queue` + alarm dispatcher firing the §4 watchdogs); `./11-event-stream.md` (SSE/WS fan-out reading `event_cursors` + ack registry); `./13-storage-layer.md` (`agent_files`/`agent_file_versions` virtual FS for policies/memories/skills); `./14-api-routes.md` (full v1 router map mounting the §3 handlers).
- **Source design doc:** [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"Minimal data model" (L2563), §"Data model sketch" (L3667), §"Event Schema" (L22585), §"Storage Split" (L22623), §"Environment profiles data model" (L23293).
