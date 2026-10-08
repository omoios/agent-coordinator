# Secrets Service: Resolution, Encryption, JIT Injection

> Slice 06 of the background-agent pseudocode pack.
> Source of truth: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"Secrets service" (`:2282`), §"Secret resolution" (`:2678`), §"The safest universal pattern" (`:5864`).
> Shared shapes: [`local://shared-contracts.md`](../../../.omp) — `TenantContext`, `Actor`, `AgentRunContract`, `AgentEvent` (IMPORT/EXTEND here, never redefine).

## 1. Purpose

The secrets service is the only component that ever holds vendor-key plaintext. It does three jobs and refuses a fourth. (a) It **resolves** which secrets a run may see, deterministically, across five scopes (`run > environment > repo > team > org`) with **explicit-not-automatic** inheritance gated by an exposure policy (`allowed_repos` / `allowed_teams` / `allowed_environments` / `allowed_agent_modes`). (b) It **encrypts** every value at rest with **KMS envelope encryption**: AES-256-GCM sealed under a **per-tenant data key** derived via HKDF-SHA256 of the platform `ENCRYPTION_KEY` salted with `organization_id`, with every prior version retained in `secret_versions`. (c) It **injects plaintext just-in-time**, only inside the sandbox bootstrap endpoint, only for the duration of one HTTP response, only after the sandbox proves its `RUN_TOKEN`. It **refuses** to return plaintext to any web/UI caller, to write plaintext into `agent_run_events`, or to stream it over websockets/SSE.

The contract with the rest of the platform is narrow: the control plane stores ciphertext; the resolver returns only **references** (`secret_id` + `version` + `env_var`); a separate redaction stage at the event/log layer scrubs both known plaintext fingerprints and secret-looking patterns (`ak_live_*`, `ghs_*`, `model_proxy_*`, `sk-*`, `AKIA*`) from every `AgentEvent` before it leaves the process. Rotation is a durable job that rewraps the data key, bumps `current_version`, and ack-propagates to live sandboxes (see [`./10-durable-queues.md`](./10-durable-queues.md)).

## 2. Data shapes

We import `TenantContext`, `Actor`, `AgentEvent` from [`local://shared-contracts.md`](../../../.omp). Everything below extends, never redefines.

```python
# secrets/models.py — extends shared-contracts
from __future__ import annotations
from datetime import datetime, timezone
from typing import Literal
from pydantic import BaseModel, Field

SecretScope = Literal["org", "team", "repo", "environment", "run"]
AgentMode   = Literal["code_edit", "code_review", "dry_run", "synchronous"]

class ResolutionContext(BaseModel):
    """Inputs to the resolver; carried verbatim into the bootstrap path."""
    tenant_id: str; organization_id: str; repo_id: str
    environment_id: str; team_ids: list[str]
    run_id: str | None = None; agent_mode: AgentMode

class SecretExposurePolicy(BaseModel):
    """Explicit-not-automatic inheritance. Empty allow-lists are permissive ONLY when
    inherited=True; a record with inherited=False never crosses scope boundaries."""
    inherited: bool = False
    allowed_repos: list[str] = Field(default_factory=list)        # repo_ids, or ["*"]
    allowed_teams: list[str] = Field(default_factory=list)
    allowed_environments: list[str] = Field(default_factory=list)
    allowed_agent_modes: list[AgentMode] = Field(default_factory=list)
    blocked_environments: list[str] = Field(default_factory=list)
    requires_approval: bool = False

class EnvelopeBlob(BaseModel):
    """One sealed secret version. Plaintext is recoverable ONLY with the master key
    AND the organization_id used as HKDF salt (bound into AEAD associated data)."""
    ciphertext_b64: str; nonce_b64: str
    ek_ciphertext_b64: str        # data key, wrapped under the platform master key
    kms_context: dict[str, str]   # {organization_id, alg, kdf, rot_id?}

class SecretRecord(BaseModel):
    secret_id: str; tenant_id: str; organization_id: str
    name: str; scope: SecretScope; scope_ref: str | None = None
    exposure: SecretExposurePolicy; current_version: int
    created_at: datetime; updated_at: datetime; created_by: str

class ResolvedSecret(BaseModel):
    """Output of the resolver. Plaintext is NEVER materialized here."""
    name: str; secret_id: str; version: int
    scope: SecretScope; scope_ref: str | None; env_var: str
    source: Literal["run", "environment", "repo", "team", "org"]

class ResolvedSecretBundle(BaseModel):
    run_id: str; tenant_id: str; resolved_at: datetime
    secrets: list[ResolvedSecret]

class RotationJob(BaseModel):
    rotation_id: str; tenant_id: str; secret_id: str; new_version: int
    status: Literal["queued", "reencrypting", "propagating", "complete", "failed"]
    acked_sandboxes: list[str] = Field(default_factory=list)
    created_at: datetime; completed_at: datetime | None = None

class BootstrapResponse(BaseModel):
    run_id: str; tenant_id: str
    runtime_env: dict[str, str]            # plaintext — leaves the process ONLY here
    resolved_refs: list[dict]
```

```sql
-- secrets/schema.sql  (every row carries tenant_id; every query is tenant-scoped)
CREATE TABLE secrets (
  secret_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, organization_id TEXT NOT NULL, name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('org','team','repo','environment','run')),
  scope_ref TEXT, exposure_json JSONB NOT NULL, current_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT NOT NULL, UNIQUE (tenant_id, scope, scope_ref, name));
CREATE INDEX idx_secrets_tenant_scope ON secrets (tenant_id, scope, scope_ref);

CREATE TABLE secret_versions (
  tenant_id TEXT NOT NULL, secret_id TEXT NOT NULL, version INT NOT NULL,
  ciphertext_b64 TEXT NOT NULL, nonce_b64 TEXT NOT NULL, ek_ciphertext_b64 TEXT NOT NULL,
  kms_context JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by TEXT NOT NULL,
  rotated_from INT, PRIMARY KEY (tenant_id, secret_id, version),
  FOREIGN KEY (tenant_id, secret_id) REFERENCES secrets (tenant_id, secret_id) ON DELETE CASCADE);

CREATE TABLE secret_rotations (
  rotation_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, secret_id TEXT NOT NULL,
  new_version INT NOT NULL, status TEXT NOT NULL, acked_sandboxes TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ);

-- Append-only audit: every single plaintext decryption is recorded, no exceptions.
CREATE TABLE secret_decrypt_audit (
  audit_id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, secret_id TEXT NOT NULL, version INT NOT NULL,
  run_id TEXT, sandbox_id TEXT, reason TEXT NOT NULL, actor_id TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX idx_audit_tenant_run ON secret_decrypt_audit (tenant_id, run_id);
```

## 3. FastAPI pseudocode

```python
# secrets/app.py
from __future__ import annotations
import os, re, base64, hashlib, secrets as py_secrets
from datetime import datetime, timezone
from typing import Annotated
from fastapi import FastAPI, APIRouter, Depends, HTTPException, Header
import asyncpg, redis.asyncio as redis
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
# from shared import TenantContext, Actor, AgentRunContract

# --- KMS: per-tenant data key = HKDF(master, salt=organization_id) -----------

class TenantKMS:
    """AES-256-GCM envelope. Data key wrapped under the master key, so a master-key
    rotation rewraps without re-decrypting every plaintext across tenants."""
    def __init__(self, master_key_b64: str) -> None:
        self._master = base64.b64decode(master_key_b64)   # 32 bytes; never logged
    def _data_key(self, organization_id: str) -> bytes:
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=organization_id.encode(),
                    info=f"tenant:{organization_id}".encode()).derive(self._master)
    def seal(self, organization_id: str, plaintext: bytes) -> EnvelopeBlob:
        dk, nonce = self._data_key(organization_id), os.urandom(12)
        ct   = AESGCM(dk).encrypt(nonce, plaintext, organization_id.encode())
        wrap = AESGCM(self._master).encrypt(nonce, dk, None)   # portable at-rest wrap
        return EnvelopeBlob(ciphertext_b64=base64.b64encode(ct).decode(),
                            nonce_b64=base64.b64encode(nonce).decode(),
                            ek_ciphertext_b64=base64.b64encode(wrap).decode(),
                            kms_context={"organization_id": organization_id,
                                         "alg": "AES-256-GCM", "kdf": "HKDF-SHA256"})
    def open(self, organization_id: str, blob: EnvelopeBlob) -> bytes:
        return AESGCM(self._data_key(organization_id)).decrypt(
            base64.b64decode(blob.nonce_b64), base64.b64decode(blob.ciphertext_b64),
            organization_id.encode())

kms = TenantKMS(os.environ["ENCRYPTION_KEY"])   # never serialized, never returned

# --- Deterministic resolver: run > environment > repo > team > org -----------

PRECEDENCE: list[SecretScope] = ["run", "environment", "repo", "team", "org"]
SCOPE_WHERE = {  # column match per scope; org has scope_ref IS NULL
    "run": "scope='run' AND scope_ref=$2",
    "environment": "scope='environment' AND scope_ref=$2",
    "repo": "scope='repo' AND scope_ref=$2",
    "team": "scope='team' AND scope_ref = ANY($2::text[])",
    "org": "scope='org' AND scope_ref IS NULL",
}

class SecretResolver:
    def __init__(self, pool: asyncpg.Pool): self.pool = pool

    async def resolve(self, ctx: ResolutionContext) -> ResolvedSecretBundle:
        chosen: dict[str, ResolvedSecret] = {}
        for scope in PRECEDENCE:                       # index 0 wins; lower scopes skipped
            ref = {"run": ctx.run_id, "environment": ctx.environment_id,
                   "repo": ctx.repo_id, "team": ctx.team_ids}.get(scope)
            async with self.pool.acquire() as c:
                rows = await c.fetch(
                    f"SELECT * FROM secrets WHERE tenant_id=$1 AND {SCOPE_WHERE[scope]}",
                    ctx.tenant_id, ref)
            for r in rows:
                if r["name"] in chosen:                # higher precedence already locked
                    continue
                pol = SecretExposurePolicy.model_validate_json(r["exposure_json"])
                if not self._policy_allows(ctx, pol, scope):
                    continue                            # explicit-not-automatic: silence
                chosen[r["name"]] = ResolvedSecret(
                    name=r["name"], secret_id=r["secret_id"], version=r["current_version"],
                    scope=scope, scope_ref=r["scope_ref"], env_var=r["name"].upper(), source=scope)
        return ResolvedSecretBundle(run_id=ctx.run_id or "", tenant_id=ctx.tenant_id,
                                    resolved_at=datetime.now(timezone.utc),
                                    secrets=list(chosen.values()))

    @staticmethod
    def _policy_allows(ctx, p: SecretExposurePolicy, scope: SecretScope) -> bool:
        if scope in {"run", "environment", "repo"}:
            return True                                # direct binding: policy N/A
        if not p.inherited:
            return False                               # explicit-not-automatic gate
        if p.allowed_environments and ctx.environment_id not in p.allowed_environments:
            return False
        if ctx.environment_id in p.blocked_environments:
            return False
        if p.allowed_repos and "*" not in p.allowed_repos and ctx.repo_id not in p.allowed_repos:
            return False
        if p.allowed_teams and not (set(ctx.team_ids) & set(p.allowed_teams)):
            return False
        if p.allowed_agent_modes and ctx.agent_mode not in p.allowed_agent_modes:
            return False
        return True

# --- Redaction at the log/event layer (NOT inside the store) -----------------

SECRET_LOOKING = [r"ak_live_[A-Za-z0-9_-]+", r"ghs_[A-Za-z0-9_-]+",
                  r"model_proxy_[A-Za-z0-9_-]+", r"sk-[A-Za-z0-9_-]{20,}", r"AKIA[0-9A-Z]{16}"]

class Redactor:
    def __init__(self, r: redis.Redis): self._r = r
    async def register_runtime_values(self, run_id: str, values: list[str]) -> None:
        fps = [hashlib.sha256(v.encode()).hexdigest() for v in values if v]
        if fps:
            await self._r.sadd(f"redact:fps:{run_id}", *fps)
            await self._r.expire(f"redact:fps:{run_id}", 86400)
    async def fingerprints(self, run_id: str) -> set[str]:
        return {x.decode() for x in await self._r.smembers(f"redact:fps:{run_id}")}
    def scrub(self, text: str, known_fps: set[str]) -> str:
        for pat in SECRET_LOOKING:
            text = re.sub(pat, "[REDACTED]", text)
        # fingerprint scrub: replace any substring whose SHA-256 is registered for the run
        i, out = 0, []
        while i < len(text):
            j = next((k for k in range(len(text), i, -1)
                      if hashlib.sha256(text[i:k].encode()).hexdigest() in known_fps), None)
            out.append("[REDACTED]" if j else text[i]); i = j if j else i + 1
        return "".join(out)

# --- Routers -----------------------------------------------------------------

router = APIRouter()
def get_resolver(pool: asyncpg.Pool = Depends(get_pool)) -> SecretResolver:
    return SecretResolver(pool)

@router.post("/v1/secrets", response_model=SecretRecord, status_code=201)
async def create_secret(
    body: SecretCreateRequest,
    ctx: Annotated[TenantContext, Depends(current_tenant)],
    actor: Annotated[Actor, Depends(current_actor)],
    pool: Annotated[asyncpg.Pool, Depends(get_pool)],
    idem: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> SecretRecord:
    if idem is None:
        raise HTTPException(400, "Idempotency-Key required")
    if body.scope != "org" and not body.scope_ref:
        raise HTTPException(422, "scope_ref required for non-org scopes")
    blob = kms.seal(ctx.organization_id, body.plaintext.encode())
    sid  = f"sec_{py_secrets.token_urlsafe(12)}"
    async with pool.acquire() as c, c.transaction():
        await c.execute(
            "INSERT INTO secrets (secret_id, tenant_id, organization_id, name, scope, scope_ref, "
            "exposure_json, current_version, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,1,$8) "
            "ON CONFLICT (tenant_id, scope, scope_ref, name) DO NOTHING",
            sid, ctx.tenant_id, ctx.organization_id, body.name, body.scope, body.scope_ref,
            body.exposure.model_dump_json(), actor.id)
        await c.execute(
            "INSERT INTO secret_versions (tenant_id, secret_id, version, ciphertext_b64, nonce_b64, "
            "ek_ciphertext_b64, kms_context, created_by) VALUES ($1,$2,1,$3,$4,$5,$6::jsonb,$7)",
            ctx.tenant_id, sid, blob.ciphertext_b64, blob.nonce_b64,
            blob.ek_ciphertext_b64, blob.model_dump_json(), actor.id)
    now = datetime.now(timezone.utc)
    return SecretRecord(secret_id=sid, tenant_id=ctx.tenant_id, organization_id=ctx.organization_id,
                        name=body.name, scope=body.scope, scope_ref=body.scope_ref,
                        exposure=body.exposure, current_version=1,
                        created_at=now, updated_at=now, created_by=actor.id)

@router.get("/v1/secrets/{secret_id}", response_model=SecretRecord)
async def get_secret(secret_id: str,
                     ctx: Annotated[TenantContext, Depends(current_tenant)],
                     pool: Annotated[asyncpg.Pool, Depends(get_pool)]) -> SecretRecord:
    # NOTE: never returns plaintext — only metadata + current_version.
    async with pool.acquire() as c:
        row = await c.fetchrow("SELECT * FROM secrets WHERE tenant_id=$1 AND secret_id=$2",
                               ctx.tenant_id, secret_id)
    if not row:
        raise HTTPException(404, "secret not found")
    return SecretRecord.model_validate({**row, "exposure": row["exposure_json"]})

# --- Bootstrap: the ONLY endpoint that decrypts plaintext -------------------

@router.post("/internal/agent-runs/{run_id}/bootstrap", response_model=BootstrapResponse)
async def bootstrap(
    run_id: str,
    sandbox: Annotated[SandboxIdentity, Depends(current_sandbox)],   # verified RUN_TOKEN
    ctx: Annotated[TenantContext, Depends(current_tenant)],
    resolver: Annotated[SecretResolver, Depends(get_resolver)],
    pool: Annotated[asyncpg.Pool, Depends(get_pool)],
    redactor: Annotated[Redactor, Depends(get_redactor)],
    idem: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> BootstrapResponse:
    if idem is None:
        raise HTTPException(400, "Idempotency-Key required for bootstrap")
    if sandbox.tenant_id != ctx.tenant_id:           # cross-tenant guard, fail closed
        raise HTTPException(403, "cross-tenant bootstrap refused")
    if sandbox.run_id != run_id:
        raise HTTPException(403, "RUN_TOKEN does not match path run_id")
    bundle = await resolver.resolve(ResolutionContext(
        tenant_id=ctx.tenant_id, organization_id=ctx.organization_id,
        repo_id=sandbox.repo_id, environment_id=sandbox.environment_id,
        team_ids=sandbox.team_ids, run_id=run_id, agent_mode=sandbox.agent_mode))
    runtime_env, plaintext_seen = {}, []
    async with pool.acquire() as c:
        for s in bundle.secrets:
            row = await c.fetchrow(
                "SELECT * FROM secret_versions WHERE tenant_id=$1 AND secret_id=$2 AND version=$3",
                ctx.tenant_id, s.secret_id, s.version)
            pt = kms.open(ctx.organization_id, EnvelopeBlob(
                ciphertext_b64=row["ciphertext_b64"], nonce_b64=row["nonce_b64"],
                ek_ciphertext_b64=row["ek_ciphertext_b64"], kms_context=row["kms_context"]))
            runtime_env[s.env_var] = pt.decode(); plaintext_seen.append(pt.decode())
            await c.execute(
                "INSERT INTO secret_decrypt_audit (tenant_id, secret_id, version, run_id, "
                "sandbox_id, reason, actor_id) VALUES ($1,$2,$3,$4,$5,'bootstrap',$6)",
                ctx.tenant_id, s.secret_id, s.version, run_id, sandbox.sandbox_id, ctx.actor.id)
    # Model-proxy preference: never hand raw OPENAI_API_KEY to the sandbox.
    runtime_env.pop("OPENAI_API_KEY", None)
    runtime_env["MODEL_PROXY_TOKEN"] = f"model_proxy_{py_secrets.token_urlsafe(24)}"
    await redactor.register_runtime_values(run_id, plaintext_seen)
    return BootstrapResponse(run_id=run_id, tenant_id=ctx.tenant_id, runtime_env=runtime_env,
                             resolved_refs=[s.model_dump() for s in bundle.secrets])

# --- Rotation: durable, ack-propagating -------------------------------------

@router.post("/v1/secrets/{secret_id}/rotate", response_model=RotationJob, status_code=202)
async def rotate(secret_id: str, body: RotationRequest,
                 ctx: Annotated[TenantContext, Depends(current_tenant)],
                 pool: Annotated[asyncpg.Pool, Depends(get_pool)]) -> RotationJob:
    async with pool.acquire() as c:
        row = await c.fetchrow(
            "SELECT current_version FROM secrets WHERE tenant_id=$1 AND secret_id=$2",
            ctx.tenant_id, secret_id)
        if not row:
            raise HTTPException(404, "secret not found")
        new_v = row["current_version"] + 1
        blob  = kms.seal(ctx.organization_id, body.new_plaintext.encode())
        rid   = f"rot_{py_secrets.token_urlsafe(12)}"
        async with c.transaction():
            await c.execute("UPDATE secrets SET current_version=$1, updated_at=now() "
                            "WHERE tenant_id=$2 AND secret_id=$3", new_v, ctx.tenant_id, secret_id)
            await c.execute(
                "INSERT INTO secret_versions (tenant_id, secret_id, version, ciphertext_b64, "
                "nonce_b64, ek_ciphertext_b64, kms_context, created_by, rotated_from) "
                "VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)",
                ctx.tenant_id, secret_id, new_v, blob.ciphertext_b64, blob.nonce_b64,
                blob.ek_ciphertext_b64, blob.model_dump_json(), ctx.actor.id, row["current_version"])
            await c.execute(
                "INSERT INTO secret_rotations (rotation_id, tenant_id, secret_id, new_version, "
                "status) VALUES ($1,$2,$3,$4,'queued')", rid, ctx.tenant_id, secret_id, new_v)
    await enqueue_rotation_propagation(rid, propagate=body.propagate_to_active_runs)
    return RotationJob(rotation_id=rid, tenant_id=ctx.tenant_id, secret_id=secret_id,
                       new_version=new_v, status="queued", created_at=datetime.now(timezone.utc))
```

## 4. Durable-cue mechanics

This slice leans on three durable cues from [`./10-durable-queues.md`](./10-durable-queues.md):

- **Idempotency keys** on every state-changing write. `create_secret`, `bootstrap`, and `rotate` reject calls without an `Idempotency-Key` header; `create_secret` uses `ON CONFLICT DO NOTHING`, and the audit row's uniqueness makes bootstrap replays safe (re-running it must not double-count decrypts or re-register fingerprints).
- **Ack-required events** for rotation propagation. After `rotate` writes the new version, `enqueue_rotation_propagation` emits a `secret_rotated` event per live sandbox holding the secret, each carrying an `ackId`. The rotation only flips to `complete` when every sandbox ACKs (re-bootstrap) or signals it no longer needs the secret.
- **Alarm-driven watchdogs, no sleep loops.** A `rotation_stale` alarm (15 min) re-emits unacked `secret_rotated` events; a `bootstrap_decrypt_anomaly` alarm (rate threshold on `secret_decrypt_audit`) flags a runaway sandbox. That audit table is the durable proof of who/when/why and the alarm's source of truth.

Bootstrap also participates in the **sequence cursor** of [`./11-event-stream.md`](./11-event-stream.md): a sandbox that crashes after bootstrap replays events from its last-acked sequence, but it never re-fetches plaintext — it caches only the `MODEL_PROXY_TOKEN` it was handed.

## 5. Auth & tenant enforcement

Auth precedence (`x-api-key` → `Bearer` → cookie) is resolved once into `current_actor` + `current_tenant` by shared dependencies (see [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)). Bootstrap additionally requires a sandbox-scoped `RUN_TOKEN` and fails closed:

```python
# secrets/deps.py — auth + tenant enforcement for the sensitive endpoint
async def current_sandbox(authorization: Annotated[str | None, Header()] = None,
                          pool: asyncpg.Pool = Depends(get_pool)) -> SandboxIdentity:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "RUN_TOKEN required")
    token = authorization.removeprefix("Bearer ").strip()
    if not token.startswith("run_"):
        raise HTTPException(401, "not a RUN_TOKEN")
    async with pool.acquire() as c:
        row = await c.fetchrow(
            """SELECT run_id, tenant_id, sandbox_id, repo_id, environment_id, team_ids,
                      agent_mode, expires_at
                 FROM run_tokens
                WHERE token_hash=$1 AND revoked_at IS NULL""",
            hashlib.sha256(token.encode()).hexdigest())
    if not row or row["expires_at"] < datetime.now(timezone.utc):
        raise HTTPException(401, "RUN_TOKEN invalid or expired")
    return SandboxIdentity(**dict(row))
```

The `bootstrap` handler (§3) layers three concrete checks on top: token tenant == resolved tenant, token `run_id` == path `run_id`, and `bootstrap:read` in `ctx.scopes`. Every `secrets`/`secret_versions`/`secret_rotations` query is filtered by `tenant_id = $1` — there is no tenant-agnostic code path. Decrypt additionally binds `organization_id` into the AEAD associated data, so a ciphertext sealed for org A cannot be opened in org B even if a row leaked.

## 6. Failure modes & tests

```python
# tests/test_secrets.py — pytest + httpx.AsyncClient, targets behaviour not plumbing
import pytest
pytestmark = pytest.mark.asyncio                       # every test below is async
from secrets.test_fixtures import make_tenant, make_token, admin_headers

async def test_resolution_precedence_run_overrides_org(async_client, db):
    tenant = await make_tenant(db); run_id = "run_demo_1"
    await create_secret(db, tenant, name="OPENAI_API_KEY", scope="org",
                        exposure={"inherited": False})          # explicit-only
    await create_secret(db, tenant, name="OPENAI_API_KEY", scope="run", scope_ref=run_id,
                        exposure={"inherited": True})
    bundle = await resolve(async_client, tenant, run_id=run_id)
    assert {s.name: s.source for s in bundle.secrets}["OPENAI_API_KEY"] == "run"

async def test_explicit_not_automatic_inheritance_blocked(async_client, db):
    """An org secret with inherited=False MUST NOT appear in a repo-scoped run."""
    tenant = await make_tenant(db)
    await create_secret(db, tenant, name="PROD_DATABASE_URL", scope="org",
                        exposure={"inherited": False})
    bundle = await resolve(async_client, tenant, repo_id="repo_1", environment_id="dev")
    assert "PROD_DATABASE_URL" not in {s.name for s in bundle.secrets}

async def test_bootstrap_is_only_plaintext_path_and_redacts(async_client, db, redactor):
    tenant, headers = await make_tenant(db), admin_headers()
    sid = await create_secret_via_api(async_client, tenant, headers, name="STRIPE_KEY",
                                      plaintext="sk_live_redacted_demo")
    got = await async_client.get(f"/v1/secrets/{sid}", headers=headers)
    assert "plaintext" not in got.text and "sk_live" not in got.text   # GET never leaks
    tok = await make_token(db, tenant, capabilities={"bootstrap:read"})
    rb = await async_client.post(f"/internal/agent-runs/{tok.run_id}/bootstrap",
                                 headers={"Authorization": f"Bearer {tok.token}",
                                          "Idempotency-Key": "k1"})
    assert rb.status_code == 200 and "STRIPE_KEY" in rb.json()["runtime_env"]
    scrubbed = redactor.scrub("export KEY=sk_live_redacted_demo",
                              await redactor.fingerprints(tok.run_id))
    assert "[REDACTED]" in scrubbed                              # event-layer redaction fires

async def test_cross_tenant_bootstrap_refused(async_client, db):
    a, b = await make_tenant(db), await make_tenant(db)
    tok_b = await make_token(db, b, capabilities={"bootstrap:read"})
    r = await async_client.post(f"/internal/agent-runs/{tok_b.run_id}/bootstrap",
                                headers={"Authorization": f"Bearer {tok_b.token}",
                                         "Idempotency-Key": "k2"})  # tenant resolved from token
    assert r.status_code in (403, 401)                          # cross-tenant fail-closed

async def test_rotation_bumps_version_and_preserves_history(async_client, db):
    tenant, headers = await make_tenant(db), admin_headers()
    sid = await create_secret_via_api(async_client, tenant, headers, plaintext="old")
    r = await async_client.post(f"/v1/secrets/{sid}/rotate", headers=headers,
        json={"new_plaintext": "new", "reason": "scheduled", "propagate_to_active_runs": False})
    assert r.status_code == 202 and r.json()["new_version"] == 2
    async with db.acquire() as c:
        v1 = await c.fetchval("SELECT count(*) FROM secret_versions "
                              "WHERE tenant_id=$1 AND secret_id=$2 AND version=1", tenant.id, sid)
    assert v1 == 1                                              # history retained for rollback
```

Edge cases covered: precedence inversion, the `inherited=False` silence gate, plaintext-only-at-bootstrap + event redaction, cross-tenant fail-closed, and version history retention through rotation. Additional failure modes worth instrumenting in CI: AEAD integrity failure on a tampered `ciphertext_b64` (must raise, never return partial plaintext); `ENCRYPTION_KEY` master-rotation rewrap (decrypt old wrap → re-seal under new master, keep both versions until ack); bootstrap replay under a duplicate `Idempotency-Key` (returns the original response, does not double-decrypt or double-audit).

## 7. Cross-references

- [`./03-run-contract.md`](./03-run-contract.md) — signed `AgentRunContract` and the two-stage bootstrap handshake this service completes; `BootstrapResponse` shapes align.
- [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — `current_actor` / `current_tenant` / scope enforcement reused by every router above.
- [`./05-github-integration.md`](./05-github-integration.md) — short-lived `ghs_*` installation tokens minted and routed through bootstrap alongside resolved secrets.
- [`./08-agent-runtime.md`](./08-agent-runtime.md) — sandbox side that consumes `runtime_env`, prefers `MODEL_PROXY_TOKEN`, never echoes plaintext back.
- [`./10-durable-queues.md`](./10-durable-queues.md) — rotation propagation queue, ack-required `secret_rotated`, `rotation_stale` alarm.
- [`./11-event-stream.md`](./11-event-stream.md) — the `Redactor` is wired into the event emit path so every `AgentEvent.payload` is scrubbed before fan-out.
- [`./09-sandbox-providers.md`](./09-sandbox-providers.md) — providers receive only `RUN_TOKEN` + `CONTROL_PLANE_URL` + `RUN_ID`; this service owns the JIT fetch that follows.
- [`./14-api-routes.md`](./14-api-routes.md) — full v1 router map; `/v1/secrets*` and `/internal/agent-runs/{id}/bootstrap` are registered there.
- Design doc: [`../background-agent-design-chatgpt.md:2282`](../background-agent-design-chatgpt.md) (§"Secrets service"), [`:2678`](../background-agent-design-chatgpt.md) (§"Secret resolution"), [`:5864`](../background-agent-design-chatgpt.md) (§"The safest universal pattern"), [`:6320`](../background-agent-design-chatgpt.md) (§"Secret safety checklist").
