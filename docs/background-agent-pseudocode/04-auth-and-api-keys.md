# 04 — Auth, Sessions & API Keys

> Source: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"API key model" (L2412–2477), §"Multi-tenancy boundaries" (L2709–2735), §"Agent run flow" (L2480–2510).
> Shared contracts: [`local://shared-contracts.md`](../../) — `Actor`, `TenantContext` are imported, NOT redefined.

## 1. Purpose

This slice owns the **single entry point through which every request acquires an `Actor` and a `TenantContext`**: the `require_auth` FastAPI dependency. It implements the platform's hard precedence chain — `x-api-key` → `Authorization: Bearer` → session cookie — and resolves the active organization through exactly one function (`resolve_context`) so there is no second org-resolver anywhere in the codebase to drift out of sync.

It also owns the **platform API key subsystem** (`ak_live_*`): a Better-Auth-style plugin that mints scoped, expiring, IP-pinned, rate-limited, revocable keys for customers who drive the control plane from CI or another backend. These keys are deliberately distinct from (a) BYOK provider keys like `ANTHROPIC_API_KEY`, which live in the secrets service ([`./06-secrets-service.md`](./06-secrets-service.md)), and (b) short-lived `run_*` tokens minted per-run for the sandbox bootstrap fast-path, which are scoped to a single `run_id` and never to an org.

## 2. Data shapes

```python
# auth/models.py
from pydantic import BaseModel, Field
from datetime import datetime
from typing import Literal

# Canonical scope set — stored as TEXT[] in Postgres, validated here.
API_KEY_SCOPES: frozenset[str] = frozenset({
    "agents:runs:create", "agents:runs:read", "agents:runs:cancel",
    "repos:read", "secrets:read-metadata", "environments:read",
})

class ApiKeyRecord(BaseModel):
    id: str                       # key id, e.g. "key_01HZ..."
    tenant_id: str                # owning org — present on EVERY row
    hashed_secret: str            # argon2id of "ak_live_<random>"; plaintext never stored
    prefix: str                   # "ak_live_ab12" shown in UI for matching
    scopes: set[str]              # subset of API_KEY_SCOPES
    allowed_repos: list[str]      # [] = all repos in tenant
    allowed_environments: list[str]
    allowed_agent_modes: list[str]
    ip_allowlist: list[str]       # CIDRs; [] = no pin
    rate_limit_per_min: int       # enforced by redis token bucket
    created_by: str               # actor id of the user who minted it
    created_at: datetime
    expires_at: datetime | None   # None = no expiry (discouraged)
    revoked_at: datetime | None   # set on revoke; not the same as deleted
    last_used_at: datetime | None

class ResolvedAuth(BaseModel):
    """Output of the require_auth chain — feeds current_actor / current_tenant deps."""
    actor_kind: Literal["user", "api_key", "sandbox"]
    actor_id: str
    tenant_id: str
    organization_id: str
    scopes: set[str] = set()
    auth_method: Literal["x-api-key", "bearer-run", "bearer-session", "cookie"]
    ip: str | None = None
```

```sql
-- 04_auth_schema.sql  (every row carries tenant_id — see §"Multi-tenancy boundaries")
CREATE TABLE api_keys (
    id                TEXT PRIMARY KEY,
    tenant_id         TEXT NOT NULL,                          -- MANDATORY
    hashed_secret     TEXT NOT NULL UNIQUE,
    prefix            TEXT NOT NULL,
    scopes            TEXT[] NOT NULL DEFAULT '{}',
    allowed_repos     TEXT[] NOT NULL DEFAULT '{}',
    allowed_environments TEXT[] NOT NULL DEFAULT '{}',
    allowed_agent_modes   TEXT[] NOT NULL DEFAULT '{}',
    ip_allowlist      TEXT[] NOT NULL DEFAULT '{}',
    rate_limit_per_min INT  NOT NULL DEFAULT 60,
    created_by        TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at        TIMESTAMPTZ,
    revoked_at        TIMESTAMPTZ,
    last_used_at      TIMESTAMPTZ
);
CREATE INDEX ix_api_keys_tenant_revoked  ON api_keys (tenant_id) WHERE revoked_at IS NULL;

-- Run-token fast-path table: short-lived bearer that maps directly to one run.
CREATE TABLE run_tokens (
    token_hash   TEXT PRIMARY KEY,
    run_id       TEXT NOT NULL,
    tenant_id    TEXT NOT NULL,                               -- MANDATORY
    issued_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    used_at      TIMESTAMPTZ
);
CREATE INDEX ix_run_tokens_run ON run_tokens (run_id);

-- Append-only audit row, one per auth decision. Drives the sequence-cursor
-- replay described in §4 (outcome ∈ ok|revoked|expired|bad_scope|ip_denied|rate_limited).
CREATE TABLE auth_audit (
    id BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, actor_id TEXT NOT NULL,
    auth_method TEXT NOT NULL, ip TEXT, outcome TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## 3. FastAPI pseudocode

```python
# auth/dependencies.py
import ipaddress, time
from datetime import datetime, timezone
from fastapi import FastAPI, APIRouter, Depends, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from redis.asyncio import Redis

from shared_contracts import Actor, TenantContext
from auth.models import ApiKeyRecord, ResolvedAuth, API_KEY_SCOPES
from auth.store import ApiKeyStore, RunTokenStore, AuditWriter
from auth.sidecar import BetterAuthSidecar          # thin HTTP client over BA sidecar
from auth.rate_limit import token_bucket_allow

app = FastAPI(title="control-plane")
router = APIRouter(prefix="/v1")

# 3a. resolve_context — the SINGLE org resolver. Contract: valid
#     activeOrganizationId or fail-closed; else earliest membership; no
#     memberships → personal workspace auto-created.
async def resolve_context(
    user_id: str,
    requested_org_id: str | None,
    sidecar: BetterAuthSidecar,
) -> TenantContext:
    session = await sidecar.get_session(user_id)
    memberships = session.memberships                # [{organization_id, role, active}]
    active = [m for m in memberships if m.get("active")]

    if requested_org_id:
        if not any(m["organization_id"] == requested_org_id for m in active):
            raise HTTPException(403, "activeOrganizationId not valid for user")
        org_id = requested_org_id
    elif active:
        org_id = active[0]["organization_id"]        # earliest membership
    elif memberships:
        raise HTTPException(403, "no active org membership; activate one")
    else:
        org_id = await sidecar.ensure_personal_workspace(user_id)  # auto-create

    return TenantContext(
        tenant_id=org_id, organization_id=org_id,
        actor=Actor(kind="user", id=user_id, display_name=session.display_name),
        scopes=session.scopes,
    )

# 3b. require_auth — the precedence chain x-api-key → Bearer → cookie.
#     A run_* bearer resolves against run_tokens only (never the BA sidecar),
#     so a hot sandbox poll loop can't DDoS Better Auth.
async def require_auth(
    request: Request,
    x_api_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    x_active_org: str | None = Header(default=None, alias="X-Active-Organization"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    keys: ApiKeyStore = Depends(),
    runs: RunTokenStore = Depends(),
    audit: AuditWriter = Depends(),
    sidecar: BetterAuthSidecar = Depends(),
    redis: Redis = Depends(),
) -> ResolvedAuth:
    ip = request.client.host if request.client else None
    now = datetime.now(timezone.utc)

    # 1️⃣  x-api-key  →  ak_live_* lookup
    if x_api_key and x_api_key.startswith("ak_live_"):
        rec = await keys.lookup_by_secret(x_api_key)         # constant-time hash compare
        if rec is None:
            await audit.write(None, "bad_key", ip); raise HTTPException(401, "bad api key")
        if rec.revoked_at or (rec.expires_at and rec.expires_at < now):
            await audit.write(rec, "revoked" if rec.revoked_at else "expired", ip)
            raise HTTPException(401, "api key revoked or expired")
        if rec.ip_allowlist and ip and not _ip_allowed(ip, rec.ip_allowlist):
            await audit.write(rec, "ip_denied", ip); raise HTTPException(403, "ip not allowed")
        # rate limit: per-key token bucket in redis (durable across restarts)
        allowed, remaining = await token_bucket_allow(
            redis, bucket=f"ak:{rec.id}", capacity=rec.rate_limit_per_min,
            refill_per_min=rec.rate_limit_per_min)
        if not allowed:
            await audit.write(rec, "rate_limited", ip); raise HTTPException(429, "rate limit")
        await keys.touch_last_used(rec.id)
        await audit.write(rec, "ok", ip)
        return ResolvedAuth(
            actor_kind="api_key", actor_id=rec.id, tenant_id=rec.tenant_id,
            organization_id=rec.tenant_id, scopes=rec.scopes,
            auth_method="x-api-key", ip=ip)

    # 2️⃣  Authorization: Bearer  →  run token OR session token
    if authorization and authorization.lower().startswith("bearer "):
        raw = authorization.split(" ", 1)[1].strip()
        if raw.startswith("run_"):
            rt = await runs.lookup_by_token(raw)
            if rt is None or rt.expires_at < now:
                raise HTTPException(401, "invalid or expired run token")
            await runs.touch_used(rt.token_hash)
            return ResolvedAuth(
                actor_kind="sandbox", actor_id=f"run:{rt.run_id}",
                tenant_id=rt.tenant_id, organization_id=rt.tenant_id,
                scopes={"agents:runs:read", "agents:runs:write"},
                auth_method="bearer-run", ip=ip)
        # session bearer (rare, machine-issued) → fall through to sidecar
        user_id = await sidecar.verify_bearer(raw)
        if not user_id:
            raise HTTPException(401, "bad bearer")
        ctx = await resolve_context(user_id, x_active_org, sidecar)
        return ResolvedAuth(
            actor_kind="user", actor_id=user_id, tenant_id=ctx.tenant_id,
            organization_id=ctx.organization_id, scopes=ctx.scopes,
            auth_method="bearer-session", ip=ip)

    # 3️⃣  Cookie → Better Auth session sidecar
    session_cookie = request.cookies.get("better-auth.session_token")
    if session_cookie:
        user_id = await sidecar.verify_cookie(session_cookie)
        if not user_id:
            raise HTTPException(401, "bad session cookie")
        ctx = await resolve_context(user_id, x_active_org, sidecar)
        return ResolvedAuth(
            actor_kind="user", actor_id=user_id, tenant_id=ctx.tenant_id,
            organization_id=ctx.organization_id, scopes=ctx.scopes,
            auth_method="cookie", ip=ip)

    raise HTTPException(401, "no credentials")

def _ip_allowed(ip: str, cidrs: list[str]) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
        return any(addr in ipaddress.ip_network(c, strict=False) for c in cidrs)
    except ValueError:
        return False

# 3c. Dependencies exposed to every router.
async def current_actor(auth: ResolvedAuth = Depends(require_auth)) -> Actor:
    return Actor(kind=auth.actor_kind, id=auth.actor_id)

async def current_tenant(auth: ResolvedAuth = Depends(require_auth)) -> TenantContext:
    return TenantContext(
        tenant_id=auth.tenant_id, organization_id=auth.organization_id,
        actor=Actor(kind=auth.actor_kind, id=auth.actor_id), scopes=auth.scopes)

def require_scope(*scopes: str):
    async def _dep(auth: ResolvedAuth = Depends(require_auth)) -> ResolvedAuth:
        missing = set(scopes) - auth.scopes
        if missing:
            raise HTTPException(403, f"missing scopes: {sorted(missing)}")
        return auth
    return _dep

# 3d. API key CRUD router — every route is tenant-scoped via current_tenant.
class CreateApiKeyRequest(BaseModel):
    scopes: set[str]
    allowed_repos: list[str] = []
    allowed_environments: list[str] = []
    allowed_agent_modes: list[str] = []
    ip_allowlist: list[str] = []
    rate_limit_per_min: int = Field(default=60, ge=1, le=10_000)
    expires_at: datetime | None = None

@router.post("/api-keys", response_model=dict, status_code=201)
async def create_api_key(
    body: CreateApiKeyRequest,
    auth: ResolvedAuth = Depends(require_scope("api_keys:write")),
    keys: ApiKeyStore = Depends(),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    # validate scopes are a subset of the canonical set
    bad = body.scopes - API_KEY_SCOPES - {"api_keys:write", "api_keys:read", "api_keys:revoke"}
    if bad:
        raise HTTPException(400, f"unknown scopes: {sorted(bad)}")
    plaintext, rec = await keys.issue(
        tenant_id=auth.tenant_id, scopes=body.scopes,
        allowed_repos=body.allowed_repos, allowed_environments=body.allowed_environments,
        allowed_agent_modes=body.allowed_agent_modes, ip_allowlist=body.ip_allowlist,
        rate_limit_per_min=body.rate_limit_per_min, expires_at=body.expires_at,
        created_by=auth.actor_id, idempotency_key=idempotency_key)
    # plaintext is returned EXACTLY ONCE; only hashed_secret persists.
    return {"id": rec.id, "secret": plaintext, "prefix": rec.prefix, "expires_at": rec.expires_at}

@router.get("/api-keys")
async def list_api_keys(
    auth: ResolvedAuth = Depends(require_scope("api_keys:read")),
    keys: ApiKeyStore = Depends(),
):
    rows = await keys.list_for_tenant(auth.tenant_id)   # WHERE tenant_id = $1
    return [{"id": r.id, "prefix": r.prefix, "scopes": sorted(r.scopes),
             "expires_at": r.expires_at, "revoked_at": r.revoked_at,
             "last_used_at": r.last_used_at} for r in rows]

@router.post("/api-keys/{key_id}/revoke", status_code=204)
async def revoke_api_key(
    key_id: str,
    auth: ResolvedAuth = Depends(require_scope("api_keys:revoke")),
    keys: ApiKeyStore = Depends(),
):
    ok = await keys.revoke(tenant_id=auth.tenant_id, key_id=key_id)  # tenant-scoped UPDATE
    if not ok:
        raise HTTPException(404, "no such key in this tenant")
    return Response(status_code=204)
```

## 4. Durable-cue mechanics

| Cue | How this slice uses it |
|---|---|
| **Idempotency keys** | `POST /api-keys` honors `Idempotency-Key`: the store keeps `api_keys(idempotency_key, tenant_id)` unique so a retry after a network blip returns the same `{id, secret}` instead of minting a second key. **The plaintext secret is only ever shown once** — a replay of the idempotency key returns the row metadata but never the secret again. |
| **Ack-required events** | API-key creation and revocation each publish an `api_key.created` / `api_key.revoked` event to the event stream ([`./11-event-stream.md`](./11-event-stream.md)) carrying an `ackId`; the audit writer will re-publish until the billing/metering consumer ACKs, so a revoked key is reflected in billing even if the consumer was down at revoke time. |
| **Sequence cursors** | Every `auth_audit` row is append-only and monotonic. After a control-plane crash, the run reconciler replays from each tenant's last-ACKed `sequence` (see [`./11-event-stream.md`](./11-event-stream.md)); audit rows give the forensics for any auth decision in that window. |
| **Alarm-driven watchdogs** | `expires_at` is **not** enforced by a sweep loop. A daily Cloudflare Cron/alarm fires `expire_api_keys_due` → revokes rows where `expires_at < now() AND revoked_at IS NULL`. Likewise `run_tokens` are cleaned by a 5-min alarm expiring any row past `expires_at` — never a `sleep` loop. See [`./10-durable-queues.md`](./10-durable-queues.md) for the alarm bus. |

## 5. Auth & tenant enforcement (concrete endpoint)

The concrete endpoint is §3d's `list_api_keys`: it depends on `require_scope("api_keys:read")` (chained through `require_auth` → `current_actor`) and runs `keys.list_for_tenant(auth.tenant_id)` — i.e. `SELECT * FROM api_keys WHERE tenant_id = $1 ORDER BY created_at DESC`, where `tenant_id` is taken **only** from the validated credential, never from the request body or query string. A caller cannot name another tenant's rows.

There is no code path in the platform that resolves an `Actor` or `TenantContext` outside `require_auth`; `resolve_context` is the only org resolver, so the `tenant_id` feeding every query is provably credential-derived.

## 6. Failure modes & tests

```python
# tests/test_auth_and_api_keys.py
import pytest, hashlib
from httpx import AsyncClient, ASGITransport
from auth.app import app

@pytest.fixture
def client():
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")

async def test_precedence_x_api_key_beats_cookie(client, make_session_cookie, make_api_key_header):
    # A request carries BOTH a valid session cookie AND a valid x-api-key.
    # The x-api-key must win, and the resolved actor_kind must be "api_key".
    headers = {"X-API-Key": "ak_live_test_abc123",
               "Cookie": f"better-auth.session_token={make_session_cookie()}"}
    r = await client.get("/v1/whoami", headers=headers)
    assert r.status_code == 200
    assert r.json()["auth_method"] == "x-api-key"
    assert r.json()["actor_kind"] == "api_key"

async def test_revoked_key_rejected_after_revoke(client, issue_key):
    plaintext, key_id = await issue_key(scopes={"agents:runs:create"})
    r1 = await client.post("/v1/agent-runs", headers={"X-API-Key": plaintext,
                                                       "Idempotency-Key": "k1"})
    assert r1.status_code in (201, 202)
    # revoke, then the same key must 401
    await client.post(f"/v1/api-keys/{key_id}/revoke",
                      headers={"Cookie": "better-auth.session_token=owner_session"})
    r2 = await client.post("/v1/agent-runs", headers={"X-API-Key": plaintext,
                                                       "Idempotency-Key": "k2"})
    assert r2.status_code == 401

async def test_ip_allowlist_denies_outside_cidr(client, issue_key, monkeypatch):
    plaintext, _ = await issue_key(scopes={"repos:read"}, ip_allowlist=["10.0.0.0/24"])
    # request arrives from 203.0.113.5 — outside the allowlist
    monkeypatch.setattr("auth.dependencies.get_client_ip", lambda req: "203.0.113.5")
    r = await client.get("/v1/repos", headers={"X-API-Key": plaintext})
    assert r.status_code == 403
    assert "ip" in r.json()["detail"].lower()

async def test_rate_limit_429_after_burst(client, issue_key, fast_clock):
    plaintext, _ = await issue_key(scopes={"repos:read"}, rate_limit_per_min=2)
    # 2 calls pass, the 3rd within the same minute returns 429
    assert (await client.get("/v1/repos", headers={"X-API-Key": plaintext})).status_code == 200
    assert (await client.get("/v1/repos", headers={"X-API-Key": plaintext})).status_code == 200
    r = await client.get("/v1/repos", headers={"X-API-Key": plaintext})
    assert r.status_code == 429

async def test_resolve_context_fails_closed_on_bogus_org(client, session_for_user):
    cookie = await session_for_user(memberships=[{"organization_id": "org_A", "active": True}])
    # caller asks for an org they're not a member of
    r = await client.get("/v1/repos",
                         headers={"X-Active-Organization": "org_NOT_MY_TENANT",
                                  "Cookie": f"better-auth.session_token={cookie}"})
    assert r.status_code == 403

async def test_idempotent_key_creation_returns_same_id(client, owner_session):
    headers = {"Cookie": f"better-auth.session_token={owner_session}",
               "Idempotency-Key": "idem-1", "X-API-Key": None}
    body = {"scopes": ["repos:read"]}
    r1 = await client.post("/v1/api-keys", json=body, headers=headers)
    r2 = await client.post("/v1/api-keys", json=body, headers=headers)
    assert r1.status_code == 201 and r2.status_code == 201
    assert r1.json()["id"] == r2.json()["id"]
    # the plaintext secret must NOT be returned on the replay
    assert "secret" not in r2.json()
```

**Edge cases covered:** precedence conflict (x-api-key beats cookie); revocation effective immediately; IP-allowlist CIDR match; token-bucket 429; `resolve_context` fail-closed on a bogus `X-Active-Organization`; idempotent creation with no secret replay. (Run-token confinement to its `run_id` and bare-401-on-no-creds are exercised in [`./16-test-harness.md`](./16-test-harness.md).)

## 7. Cross-references

**Sibling files in this pack:**
- [`./02-data-models.md`](./02-data-models.md) — canonical `Actor` / `TenantContext` and the `tenant_id`-on-every-row invariant.
- [`./03-run-contract.md`](./03-run-contract.md) — mints the `run_*` token used by the Bearer fast-path; the only non-API-key bearer this slice accepts.
- [`./05-github-integration.md`](./05-github-integration.md) — OAuth login populates the Better Auth session consumed by `resolve_context`.
- [`./06-secrets-service.md`](./06-secrets-service.md`) — stores the *BYOK provider key* (`ANTHROPIC_API_KEY` etc.); deliberately a different subsystem from `ak_live_*` keys.
- [`./10-durable-queues.md`](./10-durable-queues.md) — owns the alarm bus that fires `expire_api_keys_due` and `expire_run_tokens_due`.
- [`./11-event-stream.md`](./11-event-stream.md) — sink for the ack-required `api_key.created` / `api_key.revoked` events.
- [`./14-api-routes.md`](./14-api-routes.md) — the full v1 router map; every route depends on `require_auth` / `current_actor` / `current_tenant` defined here.
- [`./16-test-harness.md`](./16-test-harness.md) — auth fixtures (`make_session_cookie`, `issue_key`, `issue_run_token`) used by the tests above.

**Source design-doc sections:**
- `../background-agent-design-chatgpt.md` §"API key model" (L2412–2477): scope set, optional restrictions, distinction from BYOK keys.
- `../background-agent-design-chatgpt.md` §"Multi-tenancy boundaries" (L2709–2735): row-level `tenant_id`, application-level query scoping, per-tenant secret context.
- `../background-agent-design-chatgpt.md` §"Agent run flow" (L2480–2510): the policy-engine call `Verify tenant, repo, env, API key scopes` that this dependency implements.
