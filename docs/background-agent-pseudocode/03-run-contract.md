# The Signed AgentRunContract

> Slice 03 of the background-agent pseudocode pack.
> Source of truth: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"Agent run flow", §"Run token", §"The safest universal pattern".
> Shared shapes: [`local://shared-contracts.md`](../../../.omp) — `AgentRunContract`, `TenantContext`, `Actor` (IMPORT/EXTEND here, never redefine).

## 1. Purpose

The **signed `AgentRunContract`** is the central durable cue of the platform: it is the single append-only artifact that a sandbox trusts to answer *"what am I allowed to do, for whom, for how long?"* The control plane decides every authorization answer — tenant, repo, branch, allowed paths, model, GitHub installation — *before* the sandbox boots. The sandbox never asks the control plane for permissions at runtime; it only verifies the contract signature, honours its expiry, and reports events keyed by `run_id`.

Signing matters because the bootstrap endpoint hands the sandbox a short-lived GitHub installation token and a model-proxy token; forgery or replay across runs would be cross-tenant blast. The contract is therefore **HMAC-SHA256 signed** by a platform signing key, re-verified inside the sandbox on every read, and **revoked as a cascade** on cancel / timeout / token rotation. Delivery is **two-stage**: spawn injects only `RUN_TOKEN` + `CONTROL_PLANE_URL` + `RUN_ID`; the sandbox JIT-fetches the full contract plus `ghs_*` and `model_proxy_*` tokens over `/internal/agent-runs/{id}/bootstrap`.

## 2. Data shapes

The canonical `AgentRunContract` lives in [`local://shared-contracts.md`](../../../.omp) and is the sole source of that shape. This slice extends it with the signed envelope, the run token claims, and the bootstrap response. We do **not** redefine `AgentRunContract` — we wrap it.

```python
# run_contract/models.py  — EXTENDS shared-contracts (does NOT redefine AgentRunContract)
from __future__ import annotations
from datetime import datetime, timezone
from typing import Literal, Any
from pydantic import BaseModel, Field
# Imported verbatim from shared contracts:
# from shared import AgentRunContract, TenantContext, Actor, ModelConfig

SUPPORTED_SIG_ALG: Literal["HS256"] = "HS256"  # HMAC-SHA256

class SignedContract(BaseModel):
    """HMAC-signed envelope around an AgentRunContract."""
    contract: AgentRunContract           # the canonical shape, byte-identical to what's stored
    sig_alg: Literal["HS256"] = SUPPORTED_SIG_ALG
    signature: str = Field(..., description="hex-encoded HMAC-SHA256 over canonical JSON")
    signed_at: datetime
    signing_key_id: str = Field(..., description="kid for key rotation; verify picks the matching key")
    model_config = {"frozen": True}       # contracts are immutable once signed

class RunTokenClaims(BaseModel):
    """The narrow JWT-like token minted at spawn; never tenant-wide."""
    sub: str = Field(..., pattern=r"^sandbox_run_")           # e.g. sandbox_run_abc
    tenant_id: str
    run_id: str
    sandbox_id: str
    capabilities: set[Literal["events:write", "commands:read", "artifacts:write", "bootstrap:read"]]
    exp: int                                                  # unix seconds, short TTL

class BootstrapResponse(BaseModel):
    """Two-stage secret delivery payload returned to the sandbox."""
    run_id: str
    tenant_id: str
    contract: SignedContract
    github_token: str = Field(..., pattern=r"^ghs_")          # short-lived installation token
    github_token_expires_at: datetime
    model_proxy_token: str = Field(..., pattern=r"^model_proxy_")
    model_proxy_base_url: str
    runtime_files: dict[str, str]                             # path -> contents the sandbox must materialize

class ContractRevocation(BaseModel):
    run_id: str
    tenant_id: str
    reason: Literal["cancelled", "timed_out", "failed", "rotated", "expired"]
    revoked_at: datetime
    revoked_by: str                                           # actor id or "system:watchdog"
    propagated_to: list[str] = Field(default_factory=list)    # sandbox_ids that ACKed the revoke
```

```sql
-- run_contract/sql/contract.sql  (DDL; app layer enforces HMAC on read)
CREATE TABLE IF NOT EXISTS signed_contracts (
    run_id          TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL,
    contract_json   JSONB NOT NULL,                 -- canonical JSON, the HMAC input
    signature       TEXT NOT NULL,
    sig_alg         TEXT NOT NULL DEFAULT 'HS256',
    signing_key_id  TEXT NOT NULL,
    signed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ,
    revoke_reason   TEXT,
    UNIQUE (tenant_id, run_id)
);
CREATE INDEX IF NOT EXISTS sc_tenant_expires_idx ON signed_contracts (tenant_id, expires_at);
CREATE INDEX IF NOT EXISTS sc_revoked_idx        ON signed_contracts (revoked_at) WHERE revoked_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS bootstrap_deliveries (
    delivery_id     BIGSERIAL PRIMARY KEY,
    tenant_id       TEXT NOT NULL,
    run_id          TEXT NOT NULL REFERENCES signed_contracts(run_id),
    sandbox_id      TEXT NOT NULL,
    github_token_ref TEXT NOT NULL,                 -- opaque ref; the secret itself is in the secrets service (06)
    delivered_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    ack_id          TEXT NOT NULL                   -- ack-required event id (see §4)
);
```

## 3. FastAPI pseudocode

Two surfaces: a **control-plane router** that signs and serves contracts (called by the run queue — see [`./10-durable-queues.md`](./10-durable-queues.md)) and an **internal bootstrap router** that the sandbox calls once at startup. Signing and verification are isolated helpers so tests can pin them.

```python
# run_contract/router.py
from __future__ import annotations
import hashlib, hmac, json, secrets
from datetime import datetime, timezone
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, HTTPException, Header, Body, status
import asyncpg

from shared import Actor, TenantContext, AgentRunContract
from run_contract.models import SignedContract, RunTokenClaims, BootstrapResponse, SUPPORTED_SIG_ALG
from auth.deps import current_actor, current_tenant            # see ./04-auth-and-api-keys.md
from secrets_service import resolve_secret_ref                 # see ./06-secrets-service.md

router = APIRouter(prefix="/v1/agent-runs", tags=["run-contract"])
internal = APIRouter(prefix="/internal/agent-runs", tags=["internal"])

# --- platform signing keys (kid-indexed, rotatable; stored in KMS, never in env files) ---
SIGNING_KEYS: dict[str, bytes] = {"kid_v1": b"<platform-signing-key-1>"}  # pseudocode; real impl reads from KMS
ACTIVE_KID = "kid_v1"
CONTRACT_TTL_SECONDS = 60 * 60        # 1h; bootstrap token TTL is shorter (see §4)

def _canonical_json(contract: AgentRunContract) -> bytes:
    # Deterministic encoding: sorted keys, no whitespace, UTC RFC3339.
    return json.dumps(
        contract.model_dump(mode="json"),
        sort_keys=True, separators=(",", ":"), ensure_ascii=False,
    ).encode("utf-8")

def sign_contract(contract: AgentRunContract, kid: str = ACTIVE_KID) -> SignedContract:
    key = SIGNING_KEYS[kid]
    mac = hmac.new(key, _canonical_json(contract), hashlib.sha256).hexdigest()
    return SignedContract(
        contract=contract, signature=mac, sig_alg=SUPPORTED_SIG_ALG,
        signed_at=datetime.now(timezone.utc), signing_key_id=kid,
    )

def verify_signature(env: SignedContract, *, allow_expired: bool = False) -> None:
    key = SIGNING_KEYS.get(env.signing_key_id)
    if key is None:
        raise ValueError(f"unknown signing_key_id={env.signing_key_id}")
    if not allow_expired and env.contract.expires_at < datetime.now(timezone.utc):
        raise ValueError("contract expired")
    expected = hmac.new(key, _canonical_json(env.contract), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, env.signature):   # constant-time
        raise ValueError("signature mismatch")

# ---- control-plane endpoint: mint a signed contract (called by run queue) ----
@router.post(
    "/{run_id}/contract",
    response_model=SignedContract,
    status_code=status.HTTP_201_CREATED,
)
async def mint_contract(
    run_id: str,
    body: AgentRunContract,
    actor: Annotated[Actor, Depends(current_actor)],
    tenant: Annotated[TenantContext, Depends(current_tenant)],
    pool: Annotated[asyncpg.Pool, Depends(...)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> SignedContract:
    # Tenant match: the contract must name the *resolved* tenant.
    if body.tenant_id != tenant.tenant_id:
        raise HTTPException(403, "contract tenant_id does not match resolved tenant")
    if body.run_id != run_id:
        raise HTTPException(400, "run_id path/body mismatch")
    # Idempotent insert: same Idempotency-Key on retry returns the stored envelope.
    if idempotency_key:
        existing = await pool.fetchrow(
            "SELECT contract_json, signature, sig_alg, signing_key_id, signed_at "
            "FROM signed_contracts WHERE run_id=$1 AND tenant_id=$2",
            run_id, tenant.tenant_id,
        )
        if existing:
            return SignedContract(
                contract=AgentRunContract(**existing["contract_json"]),
                signature=existing["signature"], sig_alg=existing["sig_alg"],
                signing_key_id=existing["signing_key_id"], signed_at=existing["signed_at"],
            )
    env = sign_contract(body)
    await pool.execute(
        "INSERT INTO signed_contracts "
        "(run_id, tenant_id, contract_json, signature, sig_alg, signing_key_id, signed_at, expires_at) "
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (run_id) DO NOTHING",
        run_id, tenant.tenant_id, body.model_dump(mode="json"),
        env.signature, env.sig_alg, env.signing_key_id, env.signed_at, body.expires_at,
    )
    return env

# ---- internal bootstrap: the ONLY endpoint the RUN_TOKEN can call ----
@internal.post("/{run_id}/bootstrap", response_model=BootstrapResponse)
async def bootstrap(
    run_id: str,
    request: Request,
    authorization: Annotated[str, Header()],
    pool: Annotated[asyncpg.Pool, Depends(...)],
) -> BootstrapResponse:
    claims = _verify_run_token(authorization)            # HS256/EdDSA JWT; RUN_TOKEN = run_*
    if claims.run_id != run_id:
        raise HTTPException(403, "run_token does not match path run_id")
    row = await pool.fetchrow(
        "SELECT contract_json, signature, sig_alg, signing_key_id, signed_at, "
        "revoked_at FROM signed_contracts WHERE run_id=$1 AND tenant_id=$2",
        run_id, claims.tenant_id,
    )
    if row is None:
        raise HTTPException(404, "no such signed contract")
    if row["revoked_at"] is not None:
        raise HTTPException(410, "contract revoked")     # cascade hit (see §4)
    env = SignedContract(
        contract=AgentRunContract(**row["contract_json"]),
        signature=row["signature"], sig_alg=row["sig_alg"],
        signing_key_id=row["signing_key_id"], signed_at=row["signed_at"],
    )
    verify_signature(env)                                 # re-verify on read; never trust the DB row blindly

    # Two-stage delivery: short-lived GitHub installation token + model proxy token.
    gh_token, gh_exp = await _mint_github_installation_token(env.contract.github_installation_id)
    model_proxy = await resolve_secret_ref(              # see ./06-secrets-service.md
        f"tenant/{claims.tenant_id}/runs/{run_id}/model_proxy",
        capabilities={"inference:proxy"},
        ttl_seconds=15 * 60,
    )
    ack_id = f"ack_boot_{secrets.token_urlsafe(8)}"
    await pool.execute(
        "INSERT INTO bootstrap_deliveries "
        "(tenant_id, run_id, sandbox_id, github_token_ref, ack_id) VALUES ($1,$2,$3,$4,$5)",
        claims.tenant_id, run_id, claims.sandbox_id, f"vault:gh:{run_id}", ack_id,
    )
    await _emit_ack_event(ack_id, run_id, claims.tenant_id, event_type="bootstrap_delivered")
    return BootstrapResponse(
        run_id=run_id, tenant_id=claims.tenant_id, contract=env,
        github_token=gh_token, github_token_expires_at=gh_exp,
        model_proxy_token=model_proxy.token, model_proxy_base_url="https://api.yourapp.com/model-proxy",
        runtime_files={
            "/runtime/run-contract.json": env.model_dump_json(indent=2),
            "/runtime/policies.md": _render_policy_md(env.contract.policy),
        },
    )

def _verify_run_token(authorization: str) -> RunTokenClaims:
    # Full chain (token sig + capability scope + tenant/run binding) shown in §5.
    raise HTTPException(501, "see bootstrap_auth_chain in §5")

# ---- revocation cascade: called by the durable queue on cancel/timeout/fail ----
@router.post("/{run_id}/contract/revoke", status_code=status.HTTP_202_ACCEPTED)
async def revoke_contract(
    run_id: str,
    reason: Annotated[Literal["cancelled", "timed_out", "failed", "rotated"], Body(embed=True)],
    actor: Annotated[Actor, Depends(current_actor)],
    tenant: Annotated[TenantContext, Depends(current_tenant)],
    pool: Annotated[asyncpg.Pool, Depends(...)],
) -> dict:
    now = datetime.now(timezone.utc)
    res = await pool.execute(
        "UPDATE signed_contracts SET revoked_at=$1, revoke_reason=$2 "
        "WHERE run_id=$3 AND tenant_id=$4 AND revoked_at IS NULL",
        now, reason, run_id, tenant.tenant_id,
    )
    if res.endswith(" 0"):   # no rows: either missing, wrong tenant, or already revoked
        raise HTTPException(409, "nothing to revoke (missing or already revoked)")
    # Cascade: enqueue an ack-required revoke event to every live sandbox for this run.
    await _emit_ack_event(
        ack_id=f"ack_revoke_{run_id}", run_id=run_id, tenant_id=tenant.tenant_id,
        event_type="contract_revoked", payload={"reason": reason, "revoked_by": actor.id},
    )
    return {"run_id": run_id, "revoked_at": now.isoformat()}
```
The sandbox-side consumer of `verify_signature()` and the `policy`-honouring tool loop live in [`./08-agent-runtime.md`](./08-agent-runtime.md); this slice only defines the contract surface.

## 4. Durable-cue mechanics

| Cue | Where this slice uses it |
|---|---|
| **Idempotency key** | `mint_contract` honours `Idempotency-Key`: a retry with the same key re-reads the stored envelope instead of re-signing. The `ON CONFLICT (run_id) DO NOTHING` makes the DB the idempotency arbiter. |
| **Ack-required event** | Both `bootstrap_delivered` and `contract_revoked` carry an `ack_id` (`ack_boot_*` / `ack_revoke_*`). The event sink re-delivers until the sandbox ACKs; see [`./11-event-stream.md`](./11-event-stream.md) for the sink and [`./10-durable-queues.md`](./10-durable-queues.md) for the retry policy. |
| **Sequence cursor** | Bootstrap delivery is itself sequenced under the run's event cursor: `bootstrap_delivered` is sequence 0 for `source="control_plane"`; the sandbox's first `running` event is sequence 1. |
| **Alarm-driven watchdogs (no sleep loops)** | Contract expiry is enforced by a Cron Alarm, not a `time.sleep`: at `expires_at - 60s` the alarm fires `revoke_contract(reason="expiring")`. The run queue also has a `bootstrapping_timeout` alarm (30s) — if no `bootstrap_delivered` ACK arrives, the run is marked `failed`. |
| **Two-stage secret delivery** | Spawn injects only `RUN_TOKEN` + `CONTROL_PLANE_URL` + `RUN_ID` (Stage 1). The sandbox calls `/internal/agent-runs/{id}/bootstrap` once to JIT-fetch contract + `ghs_*` GitHub token + `model_proxy_*` token (Stage 2). Provider-agnostic — works for Docker, Modal, Daytona, K8s. |

```mermaid
sequenceDiagram
    participant CP as Control plane
    participant Q as Run queue
    participant SB as Sandbox (Docker/Modal/Daytona)
    participant CPi as /internal/agent-runs
    Q->>CP: POST /v1/agent-runs/{id}/contract (Idempotency-Key)
    CP-->>CP: sign_contract() -> HMAC-SHA256
    CP->>SB: spawn(RUN_TOKEN, CONTROL_PLANE_URL, RUN_ID)  %% Stage 1
    SB->>CPi: POST /internal/agent-runs/{id}/bootstrap (Bearer run_*)
    CPi-->>SB: 200 {SignedContract, ghs_*, model_proxy_*}  %% Stage 2
    SB->>SB: verify_signature() + check expires_at + tenant_id
    SB->>CPi: ACK bootstrap_delivered (ack_id)
```

## 5. Auth & tenant enforcement

The bootstrap endpoint is the security pivot: it is reachable only with a valid `RUN_TOKEN` (Bearer precedence falls through `x-api-key` → `Bearer` → cookie per [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md), but the run token is the only credential that satisfies the `run_*` prefix check). Three checks compound:

```python
# Auth chain for /internal/agent-runs/{id}/bootstrap — all three MUST pass.
async def bootstrap_auth_chain(
    run_id: str, authorization: Annotated[str, Header()],
    pool: Annotated[asyncpg.Pool, Depends(...)],
) -> RunTokenClaims:
    # (1) Token shape + signature.
    if not authorization.startswith("Bearer run_"):
        raise HTTPException(401, "RUN_TOKEN required")
    claims = verify_run_token_jwt(authorization.removeprefix("Bearer ").strip())  # raises on bad sig/exp
    # (2) Narrow scope: capabilities must include bootstrap:read, nothing tenant-wide.
    if "bootstrap:read" not in claims.capabilities or len(claims.capabilities) > 4:
        raise HTTPException(403, "capability overreach")
    # (3) Tenant + run binding: the token names exactly one run in one tenant.
    if claims.run_id != run_id:
        raise HTTPException(403, "run_token bound to a different run_id")
    bound_tenant = await pool.fetchval(
        "SELECT tenant_id FROM signed_contracts WHERE run_id=$1", run_id,
    )
    if bound_tenant is None or bound_tenant != claims.tenant_id:
        raise HTTPException(403, "tenant mismatch")
    return claims
```

In the sandbox (consumer side), the same `verify_signature()` + `expires_at` check runs on **every** read of the contract, so a stale or tampered `/runtime/run-contract.json` cannot authorise a tool call. The GitHub installation token and model-proxy token are **never** written to disk beyond their TTL — they live in the sandbox process env and are re-fetched on expiry, which is the only path to a fresh `ghs_*`.

## 6. Failure modes & tests

```python
# tests/test_run_contract.py
import asyncio, httpx, pytest
from datetime import datetime, timedelta, timezone
from run_contract import sign_contract, verify_signature
from run_contract.models import SignedContract

@pytest.mark.asyncio
async def test_bootstrap_rejects_token_bound_to_other_run(app, seeded_contract):
    # forge a run token whose run_id differs from the path
    wrong_token = "run_" + "x" * 32
    async with httpx.AsyncClient(app=app, base_url="http://t") as c:
        r = await c.post(
            f"/internal/agent-runs/{seeded_contract.run_id}/bootstrap",
            headers={"Authorization": f"Bearer {wrong_token}"}, json={},
        )
    assert r.status_code == 403 and "different run_id" in r.json()["detail"]

@pytest.mark.asyncio
async def test_revoked_contract_returns_410_and_blocks_bootstrap(app, seeded_contract, admin_headers):
    async with httpx.AsyncClient(app=app, base_url="http://t") as c:
        rev = await c.post(
            f"/v1/agent-runs/{seeded_contract.run_id}/contract/revoke",
            headers=admin_headers, json={"reason": "cancelled"},
        )
        assert rev.status_code == 202
        # second bootstrap attempt must now fail closed
        boot = await c.post(
            f"/internal/agent-runs/{seeded_contract.run_id}/bootstrap",
            headers={"Authorization": f"Bearer run_{seeded_contract.run_token_suffix}"}, json={},
        )
    assert boot.status_code == 410 and boot.json()["detail"] == "contract revoked"

@pytest.mark.asyncio
async def test_tampered_signature_fails_verification(real_contract):
    env = sign_contract(real_contract)
    bad = env.model_copy(update={"signature": "0" * 64})        # same length, wrong bits
    with pytest.raises(ValueError, match="signature mismatch"):
        verify_signature(bad)

@pytest.mark.asyncio
async def test_expired_contract_fails_verification(real_contract):
    expired = real_contract.model_copy(update={
        "expires_at": datetime.now(timezone.utc) - timedelta(seconds=1),
    })
    env = sign_contract(expired)
    with pytest.raises(ValueError, match="expired"):
        verify_signature(env)

@pytest.mark.asyncio
async def test_cross_tenant_revoke_is_409(app, seeded_contract, other_tenant_headers):
    # admin of tenant B cannot revoke tenant A's contract
    async with httpx.AsyncClient(app=app, base_url="http://t") as c:
        r = await c.post(f"/v1/agent-runs/{seeded_contract.run_id}/contract/revoke",
                         headers=other_tenant_headers, json={"reason": "cancelled"})
    assert r.status_code == 409
```

Edge cases covered: token/run mismatch, revoke-then-bootstrap (410), tampered HMAC, expired contract, cross-tenant revoke. (Idempotent re-mint is asserted in [`./16-test-harness.md`](./16-test-harness.md).) The mid-bootstrap revoke race (`reason="rotated"`) is resolved by the `ON CONFLICT` guard plus re-verify-on-read: bootstrap either lands before the revoke, or the next sandbox read fails closed.

## 7. Cross-references

**Sibling files in this pack:**
- [`./02-data-models.md`](./02-data-models.md) — full SQL DDL; this slice adds only `signed_contracts` + `bootstrap_deliveries`.
- [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — `current_actor` / `current_tenant` deps, `ak_live_*` keys, scope enforcement.
- [`./05-github-integration.md`](./05-github-integration.md) — `_mint_github_installation_token`; the `ghs_*` token is installation-scoped to this run.
- [`./06-secrets-service.md`](./06-secrets-service.md) — `resolve_secret_ref` and the `model_proxy_*` envelope encryption.
- [`./07-environment-profiles.md`](./07-environment-profiles.md) — `environment_id` resolved via the Detective/Builder/Verifier flow.
- [`./08-agent-runtime.md`](./08-agent-runtime.md) — sandbox-side `verify_signature()` consumer and the `policy`-honouring tool loop.
- [`./09-sandbox-providers.md`](./09-sandbox-providers.md) — Stage-1 spawn env for Docker/Modal/Daytona/K8s.
- [`./10-durable-queues.md`](./10-durable-queues.md) — lifecycle FSM, the watchdog alarms that fire `revoke_contract`, the cancellation cascade.
- [`./11-event-stream.md`](./11-event-stream.md) — ack-required delivery for `bootstrap_delivered` / `contract_revoked`.

**Source design doc anchors:**
- [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"The run contract" (L2512, canonical shape), §"Run token" (L4872, narrow/short-TTL/revokable), §"The safest universal pattern" (L6126, two-stage delivery).
