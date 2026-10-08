# Sandbox Provider Port & Adapters

## 1. Purpose

The control plane never speaks Docker, Modal, Daytona, or Kubernetes directly. It speaks to a single `SandboxProvider` port whose six operations — `create_run_sandbox`, `send_command`, `stream_events`, `heartbeat`, `stop`, and `destroy` — are the entire vocabulary of "launch and supervise an agent." Every adapter (Local Docker for dev, Modal and Daytona for hosted, Kubernetes for self-host) implements the same port against a different backend, so the run FSM, cancellation cascade, and event stream in [`./10-durable-queues.md`](./10-durable-queues.md) are backend-agnostic.

The port is strict about what crosses the spawn boundary: **only** `RUN_TOKEN`, `CONTROL_PLANE_URL`, and `RUN_ID`. No GitHub token, no OpenAI key, no tenant secret is ever passed to `create_run_sandbox`. The sandbox boots with that minimal identity and calls `/internal/agent-runs/{id}/bootstrap` (see [`./03-run-contract.md`](./03-run-contract.md)) to just-in-time fetch the signed `AgentRunContract`, model proxy token, and short-lived GitHub installation token. Images therefore never bake secrets, and providers never see tenant credentials.

## 2. Data shapes

Extends the shared contracts in `local://shared-contracts.md`; does **not** redefine `AgentRunContract`, `AgentEvent`, or `TenantContext`.

```python
# providers/types.py
from pydantic import BaseModel, Field
from typing import Literal, AsyncIterator
from datetime import datetime
from shared_contracts import AgentEvent

ProviderName = Literal["local_docker", "modal", "daytona", "kubernetes"]

class SandboxSpawnInput(BaseModel):
    """Everything the control plane hands a provider at spawn time."""
    run_id: str
    tenant_id: str
    environment_id: str
    image: str                              # "registry/agent-runtime:2026.06"
    provider: ProviderName
    cpu: int = 2
    memory_mb: int = 4096
    max_runtime_seconds: int = 1800
    network_policy: Literal["none", "allowlist", "open"] = "allowlist"
    # The ONLY secret material handed to a provider:
    run_token: str = Field(..., pattern=r"^run_")
    control_plane_url: str                  # https://api.example.com
    # Run contract is intentionally ABSENT — fetched JIT via /bootstrap.

class SandboxHandle(BaseModel):
    """Provider-agnostic identifier + state; persisted in `sandboxes`."""
    run_id: str
    tenant_id: str
    provider: ProviderName
    backend_id: str                         # container id / sandbox id / job name
    region: str | None = None
    image: str
    state: Literal["allocating", "booting", "running", "stopping", "destroyed"] = "allocating"
    created_at: datetime
    last_heartbeat_at: datetime | None = None

class AgentCommand(BaseModel):
    run_id: str
    kind: Literal["pause", "resume", "inject_message", "cancel"]
    payload: dict = Field(default_factory=dict)
    idempotency_key: str

class Heartbeat(BaseModel):
    run_id: str
    sequence: int                           # matches per-run event cursor
    state: str
    timestamp: datetime
```

```sql
-- One row per live or recently-destroyed sandbox. Tenant-scoped.
CREATE TABLE IF NOT EXISTS sandboxes (
    run_id            TEXT PRIMARY KEY,
    tenant_id         TEXT NOT NULL,
    provider          TEXT NOT NULL CHECK (provider IN ('local_docker','modal','daytona','kubernetes')),
    backend_id        TEXT NOT NULL,
    region            TEXT,
    state             TEXT NOT NULL DEFAULT 'allocating',
    image             TEXT NOT NULL,
    network_policy    TEXT NOT NULL DEFAULT 'allowlist',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    destroyed_at      TIMESTAMPTZ,
    last_heartbeat_at TIMESTAMPTZ,
    destroy_reason    TEXT,
    UNIQUE (tenant_id, run_id)
);
CREATE INDEX idx_sandboxes_tenant_state ON sandboxes (tenant_id, state);
CREATE INDEX idx_sandboxes_heartbeat_stale
    ON sandboxes (last_heartbeat_at) WHERE state IN ('booting','running');
```

## 3. FastAPI pseudocode

```python
# providers/port.py — the port every adapter implements.
from abc import ABC, abstractmethod
class SandboxProvider(ABC):
    name: str
    @abstractmethod
    async def create_run_sandbox(self, inp: SandboxSpawnInput) -> SandboxHandle: ...
    @abstractmethod
    async def send_command(self, h: SandboxHandle, cmd: AgentCommand) -> None: ...
    @abstractmethod
    def stream_events(self, h: SandboxHandle) -> AsyncIterator[AgentEvent]: ...
    @abstractmethod
    async def heartbeat(self, h: SandboxHandle) -> Heartbeat: ...
    @abstractmethod
    async def stop(self, h: SandboxHandle) -> None: ...
    @abstractmethod
    async def destroy(self, h: SandboxHandle, reason: str) -> None: ...
```

```python
# providers/local_docker.py — per-run --env-file, --rm, tight chmod, then shred.
import asyncio, os, tempfile
from pathlib import Path
class LocalDockerProvider(SandboxProvider):
    name = "local_docker"
    async def create_run_sandbox(self, inp: SandboxSpawnInput) -> SandboxHandle:
        env = {"RUN_TOKEN": inp.run_token,
               "CONTROL_PLANE_URL": inp.control_plane_url,
               "RUN_ID": inp.run_id, "TENANT_ID": inp.tenant_id}
        path = Path(tempfile.gettempdir()) / f"agent-run-{inp.run_id}.env"
        path.write_text("\n".join(f"{k}={v}" for k, v in env.items()))
        os.chmod(path, 0o600)
        net = "none" if inp.network_policy == "none" else "agent-bridge"
        cmd = ["docker", "run", "-d", "--rm", "--name", f"agent-{inp.run_id}",
               "--env-file", str(path), "--network", net,
               "--cpus", str(inp.cpu), "--memory", f"{inp.memory_mb}m", inp.image]
        proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE)
        backend_id = (await proc.stdout.readline()).decode().strip()  # container id
        asyncio.create_task(self._shred_after(path, delay=5.0))
        return SandboxHandle(run_id=inp.run_id, tenant_id=inp.tenant_id,
                             provider="local_docker", backend_id=backend_id,
                             image=inp.image, created_at=datetime.utcnow())
    async def _shred_after(self, path: Path, delay: float) -> None:
        await asyncio.sleep(delay); path.unlink(missing_ok=True)
    async def stream_events(self, h: SandboxHandle) -> AsyncIterator[AgentEvent]:
        proc = await asyncio.create_subprocess_exec(
            "docker", "logs", "-f", "--tail", "0", h.backend_id,
            stdout=asyncio.subprocess.PIPE)
        async for line in proc.stdout:
            yield AgentEvent.model_validate_json(line)
    async def heartbeat(self, h) -> Heartbeat: ...
    async def send_command(self, h, cmd) -> None: ...
    async def stop(self, h) -> None: await asyncio.create_subprocess_exec("docker", "stop", h.backend_id)
    async def destroy(self, h, reason) -> None: await asyncio.create_subprocess_exec("docker", "rm", "-f", h.backend_id)
```

```python
# providers/modal.py — modal.Sandbox + ONE stable bootstrap Secret.
import modal
class ModalProvider(SandboxProvider):
    name = "modal"
    BOOTSTRAP_SECRET = "agent-runtime-bootstrap"  # named Secret holds ONLY PLATFORM_AGENT_BOOTSTRAP_TOKEN; per-run vars go via env=
    async def create_run_sandbox(self, inp: SandboxSpawnInput) -> SandboxHandle:
        sb = modal.Sandbox.create(
            image=inp.image,
            secrets=[modal.Secret.from_name(self.BOOTSTRAP_SECRET, required_keys=[])],
            env={"RUN_TOKEN": inp.run_token,                # only 3 bootstrap vars
                 "CONTROL_PLANE_URL": inp.control_plane_url,
                 "RUN_ID": inp.run_id},
            cpu=inp.cpu, memory=inp.memory_mb, timeout=inp.max_runtime_seconds)
        return SandboxHandle(run_id=inp.run_id, tenant_id=inp.tenant_id,
                             provider="modal", backend_id=sb.id,
                             region="modal", image=inp.image, created_at=datetime.utcnow())
    def stream_events(self, h): ...   # sb.stdout streamed through the event bridge
    async def heartbeat(self, h) -> Heartbeat: ...
    async def send_command(self, h, cmd) -> None: ...
    async def stop(self, h) -> None: ...
    async def destroy(self, h, reason) -> None: await h.terminate()
```

```python
# providers/daytona.py — env + labels; snapshots carry DEPS ONLY.
from daytona import Daytona
class DaytonaProvider(SandboxProvider):
    name = "daytona"
    async def create_run_sandbox(self, inp: SandboxSpawnInput) -> SandboxHandle:
        sb = Daytona().create(params={
            "image": inp.image,                       # built from a deps-only snapshot
            "env": {"RUN_TOKEN": inp.run_token,
                    "CONTROL_PLANE_URL": inp.control_plane_url,
                    "RUN_ID": inp.run_id},
            "labels": {"tenant_id": inp.tenant_id, "run_id": inp.run_id}})
        return SandboxHandle(run_id=inp.run_id, tenant_id=inp.tenant_id,
                             provider="daytona", backend_id=sb.id,
                             region=sb.region, image=inp.image, created_at=datetime.utcnow())
    async def snapshot(self, h: SandboxHandle) -> str:
        if h.state != "allocating":                   # fail-closed, see §6
            raise ProviderError("cannot snapshot post-bootstrap: secrets present")
        return await self._client.snapshot(h.backend_id)
```

```python
# providers/kubernetes.py — one Job per run + a per-run NetworkPolicy.
class KubernetesProvider(SandboxProvider):
    name = "kubernetes"
    async def create_run_sandbox(self, inp: SandboxSpawnInput) -> SandboxHandle:
        ns = f"runs-{inp.tenant_id}"
        job = self._render_job_manifest(inp, ns)         # env: 3 vars only, ENTRYPOINT
        netpol = self._render_netpol(inp, ns)            # default-deny + allowlist
        await self.batch_api.create_namespaced_job(ns, job)
        await self.net_api.create_namespaced_network_policy(ns, netpol)
        return SandboxHandle(run_id=inp.run_id, tenant_id=inp.tenant_id,
                             provider="kubernetes", backend_id=job.metadata.name,
                             region=ns, image=inp.image, created_at=datetime.utcnow())
```

```python
# providers/registry.py — single source of truth for which backend a tenant uses.
_PROVIDERS: dict[str, SandboxProvider] = {}
def register_provider(p: SandboxProvider) -> None: _PROVIDERS[p.name] = p
def get_provider(name: str) -> SandboxProvider:
    if name not in _PROVIDERS: raise KeyError(f"unknown provider {name!r}")
    return _PROVIDERS[name]
```

```python
# routers/sandboxes.py — control-plane surface for sandbox lifecycle.
from fastapi import APIRouter, Depends, HTTPException, Header, status
router = APIRouter(prefix="/v1/sandboxes", tags=["sandboxes"])

async def provider_for_run(run_id: str,
                           tenant: TenantContext = Depends(current_tenant)
                           ) -> SandboxProvider:
    """Tenant-scoped provider lookup. 404 on missing OR cross-tenant (same shape)."""
    row = await db.fetchrow(
        "SELECT provider, tenant_id FROM sandboxes WHERE run_id=$1", run_id)
    if not row or row["tenant_id"] != tenant.tenant_id:
        raise HTTPException(404)
    if "sandbox.write" not in tenant.scopes:
        raise HTTPException(403, "missing scope: sandbox.write")
    return get_provider(row["provider"])

@router.post("/{run_id}/stop", status_code=status.HTTP_202_ACCEPTED)
async def stop_sandbox(run_id: str, reason: str = "user_requested",
                       provider: SandboxProvider = Depends(provider_for_run),
                       idem: str = Depends(require_idempotency_key),
                       queue = Depends(get_run_queue)):
    row = await db.fetchrow("SELECT state FROM sandboxes WHERE run_id=$1", run_id)
    if row["state"] not in ("booting", "running", "awaiting_approval"):
        raise HTTPException(409, f"cannot stop from state={row['state']}")
    # Ack-required cancellation job; provider.stop runs inside the worker.
    await queue.enqueue(name="cancel_run", run_id=run_id,
                        payload={"reason": reason}, idempotency_key=idem)
    return {"run_id": run_id, "queued": True}

@router.get("/{run_id}/heartbeat")
async def get_heartbeat(run_id: str,
                        tenant: TenantContext = Depends(current_tenant),
                        provider: SandboxProvider = Depends(provider_for_run)):
    h = await load_handle(run_id, tenant.tenant_id)
    hb = await provider.heartbeat(h)
    await db.execute(
        "UPDATE sandboxes SET last_heartbeat_at=$1, state=$2 WHERE run_id=$3",
        hb.timestamp, hb.state, run_id)
    return hb
```

```python
# routers/internal_heartbeat.py — INBOUND from the sandbox itself (no tenant cookie).
@router.post("/internal/sandboxes/{run_id}/heartbeat")
async def sandbox_heartbeat(run_id: str, hb: Heartbeat,
                            run_token: str = Header(..., alias="X-Run-Token")):
    # Auth: run_token only; precedence x-api-key -> Bearer -> cookie does NOT apply.
    # Tenant is taken from the run row, never trusted from the request.
    await assert_run_token_valid(run_id, run_token)   # constant-time compare
    await db.execute(
        "UPDATE sandboxes SET last_heartbeat_at=$1, state=$2 WHERE run_id=$3",
        hb.timestamp, hb.state, run_id)
    return {"ack": True, "sequence": hb.sequence}     # drives alarms in ./10
```

```mermaid
sequenceDiagram
    participant CP as Control Plane
    participant P as SandboxProvider
    participant SB as Sandbox
    participant Sec as /bootstrap
    CP->>P: create_run_sandbox(RUN_TOKEN, CONTROL_PLANE_URL, RUN_ID)
    P->>SB: spawn (3 env vars only)
    SB->>Sec: POST /internal/agent-runs/{id}/bootstrap (Bearer RUN_TOKEN)
    Sec-->>SB: AgentRunContract + model_proxy_* + ghs_*
    SB->>CP: events (sequence cursor), heartbeats
```

## 4. Durable-cue mechanics

This slice leans on four cues, all defined in [`./10-durable-queues.md`](./10-durable-queues.md):

- **Idempotency key** on every mutating endpoint (`POST /{run_id}/stop`, `POST /{run_id}/destroy`). A replayed `Idempotency-Key` returns the original `202` without re-enqueuing the cancellation job, so a flaky client retry cannot double-stop a run.
- **Ack-required `destroy_sandbox` job**: a `sandboxes` row moves to `state=destroyed` only after the provider's `destroy()` returns AND a `sandbox_destroyed` event carrying an `ackId` is ACKed by the event hub in [`./11-event-stream.md`](./11-event-stream.md). Until the ACK, the alarm sweeper retries every 30s.
- **Heartbeat alarm (`heartbeat_stale`, 60s)**: driven entirely by the `last_heartbeat_at` column on `sandboxes`, not a sleep loop. The sweeper scans `idx_sandboxes_heartbeat_stale` and enqueues `cancel_run` for any row whose heartbeat is older than 60s while `state IN ('booting','running')`.
- **Sequence cursor on `stream_events`**: when the control plane reconnects after a worker crash, it replays events from the last ACKed per-run `sequence`, not from time zero. The provider's stream is a *projection*; the event bus is the source of truth.

## 5. Auth & tenant enforcement

Every control-plane endpoint resolves `current_actor` and `current_tenant` first and filters `sandboxes` by `tenant_id` on every query — there is no unscoped lookup. The `provider_for_run` dependency in §3 is the canonical pattern: it 404s identically for a missing run and a cross-tenant run, so a caller cannot enumerate another tenant's run ids.

The inbound `/internal/sandboxes/{run_id}/heartbeat` endpoint is the one deliberate exception. The sandbox has no cookie or API key, so the normal precedence (`x-api-key` → `Bearer` → cookie, see [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)) does not apply. It authenticates with `X-Run-Token` only, resolves the tenant from the `runs` row (never the request body), and uses a constant-time compare against `run_token_hash`. Bad token → 401; good token, wrong `run_id` → 404. The `run_*` token is rotated per run and revoked by `destroy()`.

```python
# services/run_token.py — constant-time validation, tenant resolved server-side.
import hmac
async def assert_run_token_valid(run_id: str, presented: str) -> None:
    row = await db.fetchrow(
        "SELECT tenant_id, run_token_hash, state FROM agent_runs WHERE run_id=$1", run_id)
    if not row:
        raise HTTPException(404)                                 # do not leak existence
    if row["state"] in ("destroyed", "cancelled"):
        raise HTTPException(401, "run token revoked")
    if not hmac.compare_digest(row["run_token_hash"], hash(presented)):
        raise HTTPException(401, "bad run token")
    # tenant_id is now known server-side; never echoed back to the caller.
```

## 6. Failure modes & tests

```python
# tests/test_sandbox_providers.py
import pytest, httpx
from providers.testing import FakeProvider, make_app

@pytest.mark.asyncio
async def test_spawn_only_carries_bootstrap_vars(fake_provider: FakeProvider):
    """The provider adapter MUST NOT see GitHub/OpenAI/tenant secrets at spawn."""
    seen: dict = {}
    async def spy(inp: SandboxSpawnInput):
        seen.update(inp.model_dump())
        return SandboxHandle(run_id=inp.run_id, tenant_id=inp.tenant_id,
                             provider="local_docker", backend_id="c1",
                             image=inp.image, created_at=datetime.utcnow())
    fake_provider.create_run_sandbox = spy
    client = httpx.AsyncClient(app=make_app(fake_provider), base_url="http://t")
    await client.post("/v1/agent-runs",
        json={"repo_id": "acme/web", "task": "fix flaky test",
              "environment_id": "env_py312"},
        headers={"Idempotency-Key": "k1", "Authorization": "Bearer ak_live_test"})
    assert {"run_token", "control_plane_url", "run_id"} <= set(seen)
    assert "GITHUB_TOKEN" not in seen and "OPENAI_API_KEY" not in seen
    assert not any(k.startswith("secret_") for k in seen)

@pytest.mark.asyncio
async def test_stop_is_idempotent_and_fsm_gated(app, queue):
    """Replaying the same Idempotency-Key does not enqueue twice; bad state = 409."""
    client = httpx.AsyncClient(app=app, base_url="http://t")
    await db.execute("INSERT INTO sandboxes(run_id,tenant_id,provider,backend_id,"
                     "state,image) VALUES ('r1','t1','local_docker','c1','completed','i')")
    r1 = await client.post("/v1/sandboxes/r1/stop", headers={"Idempotency-Key": "k1"})
    assert r1.status_code == 409                               # can't stop from completed
    await db.execute("UPDATE sandboxes SET state='running' WHERE run_id='r1'")
    a = await client.post("/v1/sandboxes/r1/stop", headers={"Idempotency-Key": "k9"})
    b = await client.post("/v1/sandboxes/r1/stop", headers={"Idempotency-Key": "k9"})
    assert a.json() == b.json()
    assert await queue.count("cancel_run") == 1               # replay did not double-enqueue

@pytest.mark.asyncio
async def test_heartbeat_stale_triggers_exactly_one_cancel(app, queue, clock):
    """Stale heartbeat (>60s) enqueues one cancel_run via the alarm, not a sleep loop."""
    clock.freeze("2026-06-19T12:00:00Z")
    await db.execute("INSERT INTO sandboxes(run_id,tenant_id,provider,backend_id,state,"
                     "last_heartbeat_at,image) VALUES ('r3','t1','local_docker','c1',"
                     "'running','2026-06-19T11:58:00Z','i')")
    await run_alarm_sweep(clock.now())                        # see ./10-durable-queues.md
    queued = await queue.peek("cancel_run")
    assert [j["run_id"] for j in queued] == ["r3"]
    await run_alarm_sweep(clock.now())                        # second sweep is a no-op
    assert await queue.count("cancel_run") == 1

@pytest.mark.asyncio
async def test_cross_tenant_lookup_is_404_not_403(app):
    """Cross-tenant sandbox id returns the same 404 shape as a missing one."""
    client = httpx.AsyncClient(app=app, base_url="http://t")
    await db.execute("INSERT INTO sandboxes(run_id,tenant_id,provider,backend_id,"
                     "state,image) VALUES ('rx','other_tenant','local_docker','c1',"
                     "'running','i')")
    headers = {"Authorization": "Bearer ak_live_tenant_a"}
    missing = await client.get("/v1/sandboxes/nope/heartbeat", headers=headers)
    cross = await client.get("/v1/sandboxes/rx/heartbeat", headers=headers)
    assert missing.status_code == cross.status_code == 404
    assert missing.text == cross.text                          # identical body

@pytest.mark.asyncio
async def test_daytona_never_snapshots_after_secret_injection(daytona_provider):
    """Snapshotting post-bootstrap would freeze live tokens into the image: fail closed."""
    h = SandboxHandle(run_id="r4", tenant_id="t1", provider="daytona",
                      backend_id="d1", image="i", state="running",
                      created_at=datetime.utcnow())
    with pytest.raises(ProviderError, match="cannot snapshot post-bootstrap"):
        await daytona_provider.snapshot(h)
```

**Edge cases covered:** (1) secret material absent at spawn — only the three bootstrap vars cross the boundary; (2) idempotent stop + FSM gating (409 from `completed`, 404 cross-tenant, no double-enqueue); (3) heartbeat-stale alarm produces exactly one cancellation across two sweeps; (4) cross-tenant enumeration leak closed (same 404 body); (5) Daytona snapshot-after-bootstrap is fail-closed.

## 7. Cross-references

**Siblings:**
- [`./02-data-models.md`](./02-data-models.md) — `sandboxes` table lives alongside `agent_runs`; this file owns only the provider-specific columns.
- [`./03-run-contract.md`](./03-run-contract.md) — the `/bootstrap` endpoint the sandbox calls after spawn; the signed `AgentRunContract` is the JIT payload returned in stage 2.
- [`./06-secrets-service.md`](./06-secrets-service.md) — KMS envelope encryption; mints the `run_*` token and the short-lived `ghs_*` installation token consumed after bootstrap.
- [`./07-environment-profiles.md`](./07-environment-profiles.md) — Detective/Builder/Verifier produce the image tag in `SandboxSpawnInput.image`; [`./08-agent-runtime.md`](./08-agent-runtime.md) is the `ENTRYPOINT ["python","-m","agent_runtime"]` that consumes the bootstrap env vars.
- [`./10-durable-queues.md`](./10-durable-queues.md) — the alarm sweepers, ack-required `destroy_sandbox` job, and cancellation cascade referenced in §4.
- [`./11-event-stream.md`](./11-event-stream.md) — `stream_events` is a projection of the event bus, replayable by `sequence`.
- [`./14-api-routes.md`](./14-api-routes.md) — full router map; this file owns `/v1/sandboxes/*` and `/internal/sandboxes/*/heartbeat`.

**Design-doc source:** `docs/background-agent-design-chatgpt.md` — §"Running with different providers" (4491–4602), §"Dockerfile and runtime packaging" (4604–4714), §"The safest universal pattern / two-stage secret delivery" (5907–6184), and §"What I'd build first" (5010–5063).
