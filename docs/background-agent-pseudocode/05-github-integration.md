# GitHub OAuth, App Installations & Webhooks

> Slice `05` of the background-agent pseudocode pack. Imports canonical shapes from
> [`../../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"GitHub integration layer",
> §"Multi-tenancy boundaries → GitHub isolation", and §"GitHub token model".
> IMPORT/EXTENDS the shared Pydantic contracts in `local://shared-contracts.md`.

## 1. Purpose

This slice owns the **GitHub identity surface** of the platform: OAuth login, GitHub App
installation onboarding, per-tenant installation records, repository sync, installation-token
minting, and inbound webhook ingest. The non-negotiable rule — repeated throughout the design
doc — is that **agent runs NEVER use user OAuth tokens for clone/push**. User OAuth exists only
to establish identity and create the installation link; every privileged repo operation
(clone, branch, push, open PR, checks) is performed with a short-lived `ghs_*` installation
access token minted from the App's private key and scoped to that installation.

Each tenant gets its own installation — there is no shared installation across tenants. Token
minting is JIT with a TTL cache that refreshes 5 minutes before expiry; tokens are not persisted
in raw form. Webhooks are the system of record for "what changed": installation added/removed,
repositories added/removed, PR/issue triggers. Every webhook delivery is idempotent on
`X-GitHub-Delivery` and signature-verified with `X-Hub-Signature-256` before any state change.

## 2. Data shapes

Extends the shared contracts; does **not** redefine `Actor`, `TenantContext`, or
`AgentRunContract`. The four tables below are the persistent spine of this slice.

```python
# --- github_integration/models.py -------------------------------------------
from pydantic import BaseModel, Field
from datetime import datetime
from typing import Literal

# Imported from shared contracts (see ./02-data-models.md for full catalog):
#   Actor, TenantContext, AgentRunContract  -- DO NOT redefine here.

class TenantGitHubLink(BaseModel):
    """Maps a platform tenant (Better Auth org) to exactly one GitHub installation."""
    id: str
    tenant_id: str
    better_auth_org_id: str
    installation_id: str           # GitHub App installation node_id / numeric id
    github_account_login: str      # e.g. "acme" or "octocat"
    github_account_type: Literal["User", "Organization"]
    created_at: datetime
    revoked_at: datetime | None = None

class GitHubRepository(BaseModel):
    tenant_id: str
    installation_id: str
    github_repo_id: int
    owner: str
    name: str
    full_name: str                 # "acme/web-app"
    private: bool
    default_branch: str
    clone_url: str                 # https://github.com/acme/web-app.git (token injected at clone)
    archived: bool
    disabled: bool
    permissions: dict[str, bool]   # {"pull": True, "push": True}
    last_synced_at: datetime

class WebhookDelivery(BaseModel):
    """Idempotency ledger for inbound GitHub webhooks."""
    delivery_id: str               # X-GitHub-Delivery (natural idempotency key)
    tenant_id: str | None          # resolved AFTER signature check (None if unknown install)
    event_type: str                # installation, pull_request, issue_comment, push ...
    received_at: datetime
    signature_valid: bool
    processed: bool
    processed_at: datetime | None = None
```

```sql
-- github_integration/schema.sql
CREATE TABLE tenant_github_links (
    id                    TEXT PRIMARY KEY,
    tenant_id             TEXT NOT NULL,
    better_auth_org_id    TEXT NOT NULL,
    installation_id       TEXT NOT NULL UNIQUE,   -- one installation per tenant
    github_account_login  TEXT NOT NULL,
    github_account_type   TEXT NOT NULL CHECK (github_account_type IN ('User','Organization')),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at            TIMESTAMPTZ,
    UNIQUE (tenant_id, installation_id)
);
CREATE INDEX idx_tgl_tenant ON tenant_github_links(tenant_id) WHERE revoked_at IS NULL;

CREATE TABLE github_repositories (
    tenant_id        TEXT NOT NULL,
    installation_id  TEXT NOT NULL,
    github_repo_id   BIGINT NOT NULL,
    owner            TEXT NOT NULL,
    name             TEXT NOT NULL,
    full_name        TEXT NOT NULL,
    private          BOOLEAN NOT NULL,
    default_branch   TEXT NOT NULL,
    clone_url        TEXT NOT NULL,
    archived         BOOLEAN NOT NULL,
    disabled         BOOLEAN NOT NULL,
    permissions      JSONB NOT NULL,
    last_synced_at   TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_id, github_repo_id)
);
CREATE INDEX idx_repo_installation ON github_repositories(installation_id);

-- github_installation_tokens is INTENTIONALLY a metadata table, not a token store.
-- Raw ghs_* tokens never hit disk; they live only in the TTL cache (Redis) and
-- in the sandbox env for the run's lifetime.
CREATE TABLE github_installation_tokens (
    installation_id  TEXT PRIMARY KEY,
    expires_at       TIMESTAMPTZ NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at     TIMESTAMPTZ
);

CREATE TABLE github_webhook_deliveries (
    delivery_id      TEXT PRIMARY KEY,           -- X-GitHub-Delivery
    tenant_id        TEXT,
    event_type       TEXT NOT NULL,
    received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    signature_valid  BOOLEAN NOT NULL,
    processed        BOOLEAN NOT NULL DEFAULT false,
    processed_at     TIMESTAMPTZ
);
CREATE INDEX idx_whd_unprocessed ON github_webhook_deliveries(processed, received_at);
```

## 3. FastAPI pseudocode

Substantial: routers, typed dependencies, JWT minting, TTL cache, webhook signature
verification, idempotent dispatch. ~210 lines.

```python
# --- github_integration/router.py -------------------------------------------
import asyncio, time, hmac, hashlib, jwt, httpx
from datetime import datetime, timedelta, timezone
from fastapi import (APIRouter, Depends, HTTPException, Request, Response,
                     Header, Query, status)
from pydantic import BaseModel
from typing import Annotated
from shared import (Actor, TenantContext, require_actor, require_tenant,
                    require_scope, IdempotencyKey, Now)

router = APIRouter(prefix="/v1", tags=["github"])

GITHUB_APP_ID     = "github-app-id-from-env"   # never secret-adjacent
GITHUB_CLIENT_ID  = "github-oauth-client-id"
# GITHUB_APP_PRIVATE_KEY, GITHUB_CLIENT_SECRET, GITHUB_WEBHOOK_SECRET
# are held ONLY in the platform secret store (see ./06-secrets-service.md).

INSTALLATION_TOKEN_TTL_SEC = 60 * 55   # GitHub mints 60m tokens; we refresh at 55m (5min margin)
TOKEN_CACHE_MARGIN_SEC     = 60 * 5    # never serve a token with < 5 min left

# --- App JWT + installation token minting -----------------------------------

async def _app_jwt() -> str:
    """GitHub App JWT (10m lifetime). Private key from secret store only."""
    now = int(time.time())
    payload = {"iat": now - 60, "exp": now + 9 * 60, "iss": GITHUB_APP_ID}
    key = await secrets.get("github_app_private_key")     # KMS envelope (./06)
    return jwt.encode(payload, key, algorithm="RS256")

async def _mint_installation_token_raw(installation_id: str) -> tuple[str, datetime]:
    """Calls GitHub. Returns (ghs_*, expires_at). No disk, no cache here."""
    app_jwt = await _app_jwt()
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.post(
            f"https://api.github.com/app/installations/{installation_id}/access_tokens",
            headers={"Authorization": f"Bearer {app_jwt}",
                     "Accept": "application/vnd.github+json"})
        r.raise_for_status()
        body = r.json()
    return body["token"], datetime.fromisoformat(body["expires_at"].replace("Z","+00:00"))

async def installation_token(installation_id: str) -> tuple[str, datetime]:
    """TTL-cached installation token. Cache key = installation_id.
    Returns a token with at least TOKEN_CACHE_MARGIN_SEC of remaining life."""
    key = f"ghtok:{installation_id}"
    cached = await redis.get(key)
    if cached:
        token, exp_iso = cached.split("|")
        exp = datetime.fromisoformat(exp_iso)
        if (exp - Now.get()).total_seconds() > TOKEN_CACHE_MARGIN_SEC:
            await redis.hset("ghtok:meta", installation_id, "last_used", Now.iso())
            return token, exp
    token, exp = await _mint_installation_token_raw(installation_id)
    ttl = int((exp - Now.get()).total_seconds()) - TOKEN_CACHE_MARGIN_SEC
    await redis.setex(key, max(ttl, 30), f"{token}|{exp.isoformat()}")
    # Metadata-only DB row (no raw token) for audit/last_used_at.
    await db.execute("""
        INSERT INTO github_installation_tokens(installation_id, expires_at, last_used_at)
        VALUES ($1, $2, now())
        ON CONFLICT (installation_id) DO UPDATE SET expires_at=$2, last_used_at=now()
    """, installation_id, exp)
    return token, exp

# --- OAuth login (identity only; NOT used for repo ops) ----------------------

@router.get("/auth/github/login")
async def github_login(
    request: Request,
    state: str = Query(..., min_length=16),         # CSRF + tenant hint, signed server-side
    redirect_to: str | None = None,
):
    """Step 1 of OAuth. Returns a 302 to GitHub authorize. The user OAuth token
    will be used ONLY to read the user's profile and (optionally) to drive the
    install decision. It is NEVER handed to a sandbox."""
    url = ("https://github.com/login/oauth/authorize"
           f"?client_id={GITHUB_CLIENT_ID}"
           "&scope=read:user user:email"
           f"&state={state}&allow_signup=true")
    return Response(status_code=status.HTTP_302_FOUND, headers={"Location": url})

@router.get("/auth/github/callback")
async def github_callback(
    code: str = Query(...),
    state: str = Query(...),
):
    """Exchange code for user OAuth token; create/update the Better Auth session.
    User OAuth is stored by ./04-auth-and-api-keys.md (Better Auth bridge) only.
    Returns a short-lived cookie; no repo-scope token leaves this process."""
    if not await verify_signed_state(state):
        raise HTTPException(400, "invalid state")
    secret = await secrets.get("github_client_secret")
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.post("https://github.com/login/oauth/access_token",
                         json={"client_id": GITHUB_CLIENT_ID,
                               "client_secret": secret, "code": code},
                         headers={"Accept": "application/json"})
        r.raise_for_status()
        access_token = r.json()["access_token"]            # user OAuth, profile-only
        gh_user = (await c.get("https://api.github.com/user",
                               headers={"Authorization": f"Bearer {access_token}"})).json()
    session_cookie = await better_auth.create_or_link_session(
        github_user_id=str(gh_user["id"]), login=gh_user["login"])
    response = Response(status_code=200, content='{"ok":true}')
    response.set_cookie("better-auth.session_token", session_cookie,
                        httponly=True, secure=True, samesite="lax")
    return response

# --- GitHub App install onboarding ------------------------------------------

@router.get("/github/install")
async def begin_install(
    tenant: Annotated[TenantContext, Depends(require_tenant)],
    actor:  Annotated[Actor,         Depends(require_actor)],
):
    """Redirect the (authenticated) tenant admin to install the GitHub App.
    State carries tenant_id + actor.id + nonce, signed (HMAC) so the callback
    cannot be tricked into linking an install to a different tenant."""
    require_scope(tenant, "github:install")
    state = await sign_state({"t": tenant.tenant_id, "a": actor.id, "n": nonce()})
    url = (f"https://github.com/apps/{GITHUB_APP_SLUG}/installations/new"
           f"?state={state}")
    return Response(status_code=302, headers={"Location": url})

@router.get("/github/install/callback")
async def install_callback(
    installation_id: str = Query(...),
    setup_action: str = Query("install"),    # install | update
    state: str = Query(...),
):
    """User finished the install flow on GitHub. Look the installation up,
    record the tenant link. install_action 'delete' arrives via webhook, not here."""
    claims = await verify_signed_state(state)
    async with httpx.AsyncClient(timeout=10) as c:
        app_jwt = await _app_jwt()
        inst = (await c.get(
            f"https://api.github.com/app/installations/{installation_id}",
            headers={"Authorization": f"Bearer {app_jwt}"})).json()
    link = TenantGitHubLink(
        id=f"tgl_{installation_id}",
        tenant_id=claims["t"],
        better_auth_org_id=claims["o"],
        installation_id=installation_id,
        github_account_login=inst["account"]["login"],
        github_account_type=inst["account"]["type"],
        created_at=Now.get(),
    )
    await db.execute("""
        INSERT INTO tenant_github_links
          (id, tenant_id, better_auth_org_id, installation_id,
           github_account_login, github_account_type, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (installation_id) DO UPDATE
          SET revoked_at = NULL,
              github_account_login = EXCLUDED.github_account_login
    """, link.id, link.tenant_id, link.better_auth_org_id, link.installation_id,
        link.github_account_login, link.github_account_type, link.created_at)
    # Ack-required event: downstream repos view subscribes to this.
    await events.emit("github.install.linked", {"installation_id": installation_id},
                      tenant_id=link.tenant_id, ack=True)
    await enqueue_sync(installation_id, link.tenant_id)
    return {"linked": True, "installation_id": installation_id}

# --- Repo sync (idempotent, cursor-resumable) -------------------------------

async def sync_repositories(tenant_id: str, installation_id: str):
    """Page through /installation/repositories, upsert rows. Resumable via cursor."""
    token, _ = await installation_token(installation_id)
    cursor: int | None = None
    pages = 0
    while True:
        async with httpx.AsyncClient(timeout=15) as c:
            url = "https://api.github.com/installation/repositories?per_page=100"
            if cursor:
                url += f"&page={cursor}"
            r = await c.get(url, headers={"Authorization": f"Bearer {token}",
                                          "Accept": "application/vnd.github+json"})
            if r.status_code != 200:
                raise HTTPException(502, f"github sync failed: {r.status_code}")
            data = r.json()
        rows = [(tenant_id, installation_id, repo["id"], repo["owner"]["login"],
                 repo["name"], repo["full_name"], repo["private"],
                 repo["default_branch"], repo["clone_url"], repo["archived"],
                 repo["disabled"], repo["permissions"], Now.get())
                for repo in data["repositories"]]
        await db.executemany("""
            INSERT INTO github_repositories
              (tenant_id, installation_id, github_repo_id, owner, name, full_name,
               private, default_branch, clone_url, archived, disabled,
               permissions, last_synced_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
            ON CONFLICT (tenant_id, github_repo_id) DO UPDATE SET
              owner=EXCLUDED.owner, name=EXCLUDED.name, full_name=EXCLUDED.full_name,
              private=EXCLUDED.private, default_branch=EXCLUDED.default_branch,
              clone_url=EXCLUDED.clone_url, archived=EXCLUDED.archived,
              disabled=EXCLUDED.disabled, permissions=EXCLUDED.permissions,
              last_synced_at=EXCLUDED.last_synced_at
        """, rows)
        pages += 1
        if not data.get("repositories") or pages >= 20:
            break
        cursor = data.get("next_page")
        if not cursor:
            break
    await events.emit("github.sync.complete",
                      {"installation_id": installation_id, "pages": pages},
                      tenant_id=tenant_id, ack=True)

# --- Webhook ingest (idempotent, signature-verified, tenant-resolved) --------

@router.post("/webhooks/github")
async def github_webhook(
    request: Request,
    x_github_event:        Annotated[str,  Header()],
    x_github_delivery:     Annotated[str,  Header()],
    x_hub_signature_256:   Annotated[str,  Header()],
    x_github_hook_installation_target_id: Annotated[str | None, Header()] = None,
):
    raw = await request.body()
    secret = await secrets.get("github_webhook_secret")
    expected = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    sig_ok = hmac.compare_digest(expected, x_hub_signature_256)

    # ALWAYS persist the delivery ledger first, regardless of signature result.
    inserted = await db.execute("""
        INSERT INTO github_webhook_deliveries
          (delivery_id, event_type, signature_valid, processed)
        VALUES ($1,$2,$3,false)
        ON CONFLICT (delivery_id) DO NOTHING RETURNING delivery_id
    """, x_github_delivery, x_github_event, sig_ok)
    if not inserted:
        return {"ok": True, "deduplicated": True}     # idempotent ack; no reprocess

    if not sig_ok:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "bad signature")

    payload = await request.json()
    installation_id = str(payload.get("installation", {}).get("id", ""))

    # Resolve tenant from installation. Unknown install -> 202 (logged, ignored).
    link = await db.fetchrow(
        "SELECT tenant_id FROM tenant_github_links WHERE installation_id=$1 AND revoked_at IS NULL",
        installation_id)
    await db.execute(
        "UPDATE github_webhook_deliveries SET tenant_id=$2, processed=true, processed_at=now() WHERE delivery_id=$1",
        x_github_delivery, link["tenant_id"] if link else None)

    if not link:
        return {"ok": True, "ignored": "unknown_installation"}

    tenant_id = link["tenant_id"]
    if x_github_event == "installation" and payload.get("action") == "deleted":
        await revoke_link(tenant_id, installation_id)
        await durable.cancel_runs_for_installation(tenant_id, installation_id)  # ./10
    elif x_github_event in ("installation_repositories", "repository"):
        await enqueue_sync(installation_id, tenant_id)
    elif x_github_event == "pull_request" and payload["action"] in ("opened","reopened","labeled"):
        await triggers.maybe_queue_run_from_pr(tenant_id, installation_id, payload)  # ./14
    elif x_github_event in ("issues", "issue_comment"):
        await triggers.maybe_queue_run_from_issue(tenant_id, installation_id, payload)

    await events.emit(f"github.webhook.{x_github_event}",
                      {"delivery_id": x_github_delivery, "action": payload.get("action")},
                      tenant_id=tenant_id, ack=True)
    return {"ok": True}

# --- Typed dependencies used above ------------------------------------------

async def revoke_link(tenant_id: str, installation_id: str):
    await db.execute("""
        UPDATE tenant_github_links SET revoked_at=now()
        WHERE tenant_id=$1 AND installation_id=$2
    """, tenant_id, installation_id)
    # TTL cache must die immediately so no run can pick up a revoked install's token.
    await redis.delete(f"ghtok:{installation_id}")
```

## 4. Durable-cue mechanics

| Cue | Where used | Why it's load-bearing |
|-----|------------|-----------------------|
| **Idempotency key** = `X-GitHub-Delivery` | webhook ingest, `github_webhook_deliveries` PK | GitHub redelivers; processing the same delivery twice would double-trigger runs. Ledger row INSERT … ON CONFLICT DO NOTHING makes redelivery an O(1) ack. |
| **Ack-required event** `github.install.linked`, `github.sync.complete`, `github.webhook.*` | `events.emit(..., ack=True)` | The repos view and the run-trigger fan-out subscribe to these. A crash before ACK → re-emit; after ACK → exactly-once downstream effect. |
| **Sequence cursor** (pagination `page`) | `sync_repositories()` loop | Resumable repo sync; an alarm-driven retry (see `./10-durable-queues.md`) replays from the last committed page, not from page 1. |
| **Alarm watchdog** `token_refresh` (no sleep loop) | `installation_token()` TTL set 5 min short; an alarm fires when a token is checked out with `< margin` left, or proactively at `expires_at - 2 min` for in-flight runs | A run that outlives its token would see 401s mid-push; the watchdog refreshes before that. There is no `await asyncio.sleep(3600)` anywhere in this slice. |
| **Two-stage secret delivery** | `installation_token()` is fetched by the sandbox via `/internal/agent-runs/{id}/bootstrap` (see `./03-run-contract.md`, `./06-secrets-service.md`); the spawn path passes only `RUN_TOKEN` | `ghs_*` never rides on the spawn request; it is JIT-fetched inside the sandbox over mTLS. |

## 5. Auth & tenant enforcement

Webhooks are the one endpoint here that does **not** depend on `current_actor`/`current_tenant` —
they authenticate via HMAC and resolve the tenant from the installation. Every other router
enforces both dependencies plus the relevant scope. Concretely, the install callback chain:

```python
@router.get("/github/install")
async def begin_install(
    tenant: Annotated[TenantContext, Depends(require_tenant)],   # fail-closed org resolver
    actor:  Annotated[Actor,         Depends(require_actor)],    # x-api-key -> Bearer -> cookie
):
    require_scope(tenant, "github:install")                      # scope check on resolved tenant
    # tenant.tenant_id is now the SINGLE source of truth for the install link; the signed
    # `state` in the redirect prevents the user from swapping it on the way back.
    state = await sign_state({"t": tenant.tenant_id, "o": tenant.organization_id,
                              "a": actor.id, "n": nonce()})
    ...
```

`require_tenant` implements the platform-wide `resolveContext()` rule from
`./04-auth-and-api-keys.md`: a valid `activeOrganizationId` header, else the earliest
membership, else fail-closed. The token-mint helper is **never** callable without an
installation that the caller's tenant owns:

```python
async def installation_token_for_run(tenant_id: str, installation_id: str, repo_full: str):
    link = await db.fetchrow("""
        SELECT 1 FROM tenant_github_links
        WHERE tenant_id=$1 AND installation_id=$2 AND revoked_at IS NULL
    """, tenant_id, installation_id)
    if not link:
        raise HTTPException(403, "installation not linked to this tenant")
    # Also confirm the repo belongs to this installation in this tenant.
    owns = await db.fetchval("""
        SELECT 1 FROM github_repositories
        WHERE tenant_id=$1 AND installation_id=$2 AND full_name=$3
          AND disabled=false AND archived=false
    """, tenant_id, installation_id, repo_full)
    if not owns:
        raise HTTPException(403, "repo not accessible from this installation")
    return await installation_token(installation_id)   # returns (ghs_*, expires_at)
```

This is the boundary that lets `./09-sandbox-providers.md` clone with `ghs_*` but makes it
**impossible** for tenant A to mint a token against tenant B's installation, even with a stolen
`ak_live_*` — the row-level tenant scope fails first.

## 6. Failure modes & tests

```python
# --- tests/test_github_integration.py --------------------------------------
import pytest, hmac, hashlib, httpx
from unittest.mock import patch

@pytest.mark.asyncio
async def test_webhook_rejects_bad_signature(client, db):
    body = b'{"action":"created","installation":{"id":"inst_1"}}'
    r = await client.post("/v1/webhooks/github", content=body, headers={
        "X-GitHub-Event": "installation",
        "X-GitHub-Delivery": "del_bad_sig",
        "X-Hub-Signature-256": "sha256=deadbeef",
    })
    assert r.status_code == 401
    # The delivery is still recorded (with signature_valid=false) for forensics.
    row = await db.fetchrow("SELECT signature_valid, processed FROM github_webhook_deliveries "
                            "WHERE delivery_id='del_bad_sig'")
    assert row["signature_valid"] is False and row["processed"] is False


@pytest.mark.asyncio
async def test_webhook_delivery_is_idempotent(client, db, webhook_secret):
    body = b'{"action":"created","installation":{"id":"inst_2"}}'
    sig = "sha256=" + hmac.new(webhook_secret, body, hashlib.sha256).hexdigest()
    hdr = {"X-GitHub-Event": "installation", "X-GitHub-Delivery": "del_dup",
           "X-Hub-Signature-256": sig}
    r1 = await client.post("/v1/webhooks/github", content=body, headers=hdr)
    r2 = await client.post("/v1/webhooks/github", content=body, headers=hdr)
    assert r1.json()["ok"] and r2.json().get("deduplicated") is True
    # ensure downstream trigger was invoked exactly once
    assert enqueue_sync.await_count == 1


@pytest.mark.asyncio
async def test_install_deleted_revokes_link_and_cancels_runs(client, db, webhook_secret,
                                                              fake_run_for_installation):
    run_id = await fake_run_for_installation("inst_3", tenant_id="tnt_A")
    body = b'{"action":"deleted","installation":{"id":"inst_3"}}'
    sig = "sha256=" + hmac.new(webhook_secret, body, hashlib.sha256).hexdigest()
    r = await client.post("/v1/webhooks/github", content=body, headers={
        "X-GitHub-Event": "installation", "X-GitHub-Delivery": "del_delete",
        "X-Hub-Signature-256": sig,
    })
    assert r.status_code == 200
    link = await db.fetchrow("SELECT revoked_at FROM tenant_github_links "
                             "WHERE installation_id='inst_3'")
    assert link["revoked_at"] is not None
    assert (await durable.run_state(run_id))["status"] == "cancelling"


@pytest.mark.asyncio
async def test_installation_token_cache_respects_margin(monkeypatch, redis):
    calls = {"n": 0}
    async def fake_raw(installation_id):
        calls["n"] += 1
        return "ghs_cache_test", Now.get_shifted(minutes=60)
    monkeypatch.setattr("github_integration.router._mint_installation_token_raw", fake_raw)

    await installation_token("inst_4")           # miss -> 1st mint
    await installation_token("inst_4")           # hit  -> no second mint
    assert calls["n"] == 1
    # If we tamper with the cached expiry to be inside the 5min margin, it re-mints.
    await redis.set("ghtok:inst_4", "ghs_stale|" + Now.get_shifted(minutes=2).isoformat())
    await installation_token("inst_4")
    assert calls["n"] == 2


@pytest.mark.asyncio
async def test_tenant_cannot_mint_token_for_foreign_installation(db, tenant_A, tenant_B):
    # tenant_B owns inst_B; tenant_A must NOT be able to mint against it.
    await db.execute("INSERT INTO tenant_github_links(...) VALUES (..., tenant_B, inst_B, ...)")
    with pytest.raises(HTTPException) as e:
        await installation_token_for_run(tenant_A, "inst_B", "acme/web-app")
    assert e.value.status_code == 403


@pytest.mark.asyncio
async def test_user_oauth_token_never_passed_to_spawn(monkeypatch):
    """Regression: a sandbox spawn request body must contain only RUN_TOKEN-style refs."""
    spawn_body = await build_spawn_request(run_id="run_xyz")
    assert "github" not in spawn_body["env"]
    assert b"ghs_" not in repr(spawn_body).encode()
    assert spawn_body["env"]["CONTROL_PLANE_URL"]   # JIT bootstrap fetch path
```

Edge cases covered: (1) bad signature → 401 with forensic ledger; (2) duplicate delivery →
idempotent ack; (3) install-delete → revocation + cascade cancel; (4) TTL-cache margin
enforcement; (5) cross-tenant token-mint fence; (6) no privileged token in the spawn body.

## 7. Cross-references

- **Siblings in this pack**
  - [`./02-data-models.md`](./02-data-models.md) — full Pydantic + SQL catalog (this slice
    adds four tables to it).
  - [`./03-run-contract.md`](./03-run-contract.md) — the `git` / `GitHubPermissions` block of
    `AgentRunContract` is populated here via `installation_token_for_run`.
  - [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — Better Auth bridge, the OAuth
    callback session cookie, `require_actor` / `require_tenant` / `require_scope`.
  - [`./06-secrets-service.md`](./06-secrets-service.md) — `secrets.get("github_app_private_key")`,
    `github_webhook_secret`, and the JIT bootstrap that delivers `ghs_*` to the sandbox.
  - [`./09-sandbox-providers.md`](./09-sandbox-providers.md) — clone/push consume the
    `ghs_*` token; nothing in this slice touches git directly.
  - [`./10-durable-queues.md`](./10-durable-queues.md) — `enqueue_sync`, `cancel_runs_for_installation`,
    and the alarm-driven token-refresh watchdog.
  - [`./11-event-stream.md`](./11-event-stream.md) — `events.emit(..., ack=True)` semantics
    for `github.install.linked`, `github.sync.complete`, `github.webhook.*`.
  - [`./14-api-routes.md`](./14-api-routes.md) — full v1 router map; these endpoints appear there.

- **Source design-doc sections drawn from**
  - §"GitHub integration layer" (`design-chatgpt.md` ≈ L2255–2278) — per-tenant installations,
    JIT token mint, six-step run-start sequence.
  - §"GitHub token model" (≈ L13175–13270) — three-token model; installation tokens never
    persisted raw; run-contract `github` block.
  - §"github_repositories / github_installation_tokens / tenant_github_links" (≈ L12898–12955)
    — table designs this slice implements as DDL.
  - §"Multi-tenancy boundaries → GitHub isolation" (≈ L2726) — "per-tenant GitHub App
    installation" as the isolation primitive.
  - §"github-webhook-ingestion" (≈ L15251) — signature verification, idempotency, replay
    protection — all reflected in the webhook ledger above.
