# Durable Queues, Alarms & Run Lifecycle

> Slice 10 of the background-agent pseudocode pack. Source of truth: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §14 Run Lifecycle, §19 Things Not to Forget, run-flow sequence at L2482.

## 1. Purpose

This slice is the **control-plane spine**: it takes a validated `AgentRunContract` and turns it into a running, observable, cancellable background run. Three failures must never occur — a run claimed by two dispatchers, a hung sandbox the platform forgets about, or a crash that loses in-flight work. We prevent all three with one Postgres table set: an idempotent **run queue** claimed via `SELECT FOR UPDATE SKIP LOCKED`, an **alarm table** that replaces every `asyncio.sleep` poll loop, and an **ack-required event outbox** with a per-run **sequence cursor** that is the resume point after a controller crash. Everything extends the shared contracts (`AgentRunContract`, `AgentEvent`, `Actor`, `TenantContext`) and feeds the dispatcher (here), the sandbox providers ([`./09-sandbox-providers.md`](./09-sandbox-providers.md)), and the event stream ([`./11-event-stream.md`](./11-event-stream.md)).

## 2. Data shapes

Pydantic v2 extends the shared contracts; SQL is DDL for Postgres 15+ (same engine as [`./02-data-models.md`](./02-data-models.md)). `tenant_id` is mandatory on every row.

```python
# Extends shared-contracts.md (AgentRunContract, AgentEvent, TenantContext, Actor).
from datetime import datetime, timedelta, timezone
from typing import Literal
from pydantic import BaseModel, Field

RunState = Literal[
    "queued", "allocating", "booting", "bootstrapping", "running",
    "awaiting_approval", "cancelling",
    "completed", "failed", "timed_out", "destroyed",
]                                              # FSM: queued -> allocating -> booting -> ... -> destroyed
TERMINAL = frozenset({"completed", "failed", "timed_out", "destroyed"})
AlarmKind = Literal["exec_timeout", "heartbeat_stale", "connecting_timeout", "inactivity"]
ALARM_DELTAS: dict[AlarmKind, timedelta] = {   # charter tunables
    "exec_timeout": timedelta(minutes=5), "heartbeat_stale": timedelta(minutes=1),
    "connecting_timeout": timedelta(seconds=30), "inactivity": timedelta(minutes=30),
}
AckEventType = Literal["execution_complete", "error", "snapshot_ready",
                       "push_complete", "push_error"]   # carry ack_id; resent until ACKed

class QueueItem(BaseModel):
    run_id: str; tenant_id: str; state: RunState = "queued"
    priority: int = 100                          # lower = sooner
    attempts: int = 0; max_attempts: int = 5
    lease_owner: str | None = None               # dispatcher id holding the lease
    lease_generation: int = 0                    # bumped each (re)claim; guards stale acks
    leased_until: datetime | None = None; last_error: str | None = None

class Alarm(BaseModel):
    alarm_id: int; tenant_id: str; run_id: str; kind: AlarmKind
    fire_at: datetime; fired: bool = False; acked: bool = False; payload: dict

class AckRequiredEvent(BaseModel):
    tenant_id: str; run_id: str; sequence: int   # per-run monotonic (AgentEvent.sequence)
    event_type: AckEventType; ack_id: str; payload: dict
    attempts: int = 0; next_retry_at: datetime; acked: bool = False

class RunCursor(BaseModel):
    run_id: str; tenant_id: str
    last_acked_seq: int = 0                      # resume point after controller crash
    last_event_seq: int = 0                      # highest sequence emitted
```

One engine, no dual-write: queue, alarms, outbox, and cursor all live in Postgres so a crash can never leave a queue item leased with no matching event history.

```sql
CREATE TABLE run_queue (                         -- source of truth for pending/leased runs
    run_id text NOT NULL, tenant_id text NOT NULL, state text NOT NULL, -- RunState
    priority int NOT NULL DEFAULT 100, enqueued_at timestamptz NOT NULL DEFAULT now(),
    attempts int NOT NULL DEFAULT 0, max_attempts int NOT NULL DEFAULT 5,
    lease_owner text, lease_generation int NOT NULL DEFAULT 0,
    leased_until timestamptz, last_error text,
    PRIMARY KEY (tenant_id, run_id)
);
-- Partial index: only 'queued' rows are claimable. SKIP LOCKED makes this safe
-- under N concurrent dispatchers without a separate lock service.
CREATE INDEX run_queue_claim_idx ON run_queue (priority, enqueued_at) WHERE state = 'queued';

CREATE TABLE alarms (                            -- replaces every sleep loop; 1Hz tick fires due rows
    alarm_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id text NOT NULL, run_id text NOT NULL, kind text NOT NULL, -- AlarmKind
    fire_at timestamptz NOT NULL, fired boolean NOT NULL DEFAULT false,
    acked boolean NOT NULL DEFAULT false, payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    UNIQUE (run_id, kind, fire_at)
);
CREATE INDEX alarms_due_idx ON alarms (fire_at) WHERE fired = false;

CREATE TABLE event_outbox (                      -- ack-required events; resent on backoff until ACKed
    outbox_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id text NOT NULL, run_id text NOT NULL, sequence int NOT NULL,
    event_type text NOT NULL, ack_id text NOT NULL, payload jsonb NOT NULL,
    attempts int NOT NULL DEFAULT 0, next_retry_at timestamptz NOT NULL DEFAULT now(),
    acked boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (run_id, ack_id)
);
CREATE INDEX outbox_due_idx ON event_outbox (next_retry_at) WHERE acked = false;
CREATE TABLE run_cursors (                       -- per-run sequence cursor; last_acked_seq is resume point
    run_id text PRIMARY KEY, tenant_id text NOT NULL,
    last_acked_seq int NOT NULL DEFAULT 0, last_event_seq int NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE idempotency_keys (   -- shared with ./14-api-routes.md; key_hash=sha256(tenant:key), request_hash=sha256(body)
    key_hash text PRIMARY KEY, tenant_id text NOT NULL, request_hash text NOT NULL,
    response_body jsonb, status_code int, created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL);
```

## 3. FastAPI pseudocode

Four load-bearing pieces: (a) idempotent **enqueue**, (b) a **dispatcher** claiming via `FOR UPDATE SKIP LOCKED`, (c) an **alarm tick** replacing sleep loops, (d) the **cancellation cascade**. Auth deps come from [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md).

```python
import asyncio, hashlib, secrets, json, os
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
import asyncpg

router = APIRouter(prefix="/v1", tags=["durable-queue"])
LEASE_TTL = timedelta(seconds=30)               # must be renewed or the row is reclaimable
def _now() -> datetime: return datetime.now(timezone.utc)

async def enforce_idempotency(conn, tenant_id, key, body) -> dict | None:
    """Cached response if the same Idempotency-Key+body was seen, else None."""
    if not key: return None
    kh = hashlib.sha256(f"{tenant_id}:{key}".encode()).hexdigest()
    rh = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    row = await conn.fetchrow(
        "SELECT response_body, status_code, request_hash FROM idempotency_keys "
        "WHERE key_hash=$1 AND expires_at > now()", kh)
    if row:
        if row["request_hash"] != rh:
            raise HTTPException(409, "Idempotency-Key reuse with different body")
        return {"body": json.loads(row["response_body"]), "status": row["status_code"]}
    await conn.execute(
        "INSERT INTO idempotency_keys(key_hash, tenant_id, request_hash, expires_at) "
        "VALUES ($1,$2,$3, now()+ interval '24 hours') ON CONFLICT DO NOTHING", kh, tenant_id, rh)
    return None

@router.post("/agent-runs/{run_id}/enqueue", status_code=202)
async def enqueue_run(run_id: str, contract: AgentRunContract, request: Request,
                      actor: Actor = Depends(current_actor),
                      tenant: TenantContext = Depends(current_tenant),
                      idempotency_key: str | None = Header(None, alias="Idempotency-Key"),
                      conn=Depends(db_conn)) -> dict:
    if contract.tenant_id != tenant.tenant_id or contract.run_id != run_id:
        raise HTTPException(403, "tenant/run mismatch")
    if "runs:enqueue" not in tenant.scopes:
        raise HTTPException(403, "missing runs:enqueue scope")
    cached = await enforce_idempotency(conn, tenant.tenant_id, idempotency_key,
                                       contract.model_dump())
    if cached:                                                    # replay -> same response
        return cached["body"]
    async with conn.transaction():
        existing = await conn.fetchval(
            "SELECT state FROM run_queue WHERE tenant_id=$1 AND run_id=$2",
            tenant.tenant_id, run_id)
        if existing in TERMINAL:
            raise HTTPException(409, f"run already terminal: {existing}")
        await conn.execute(
            "INSERT INTO run_queue(tenant_id, run_id, state) VALUES ($1,$2,'queued') "
            "ON CONFLICT (tenant_id, run_id) DO UPDATE SET state='queued', "
            "leased_until=NULL, lease_owner=NULL", tenant.tenant_id, run_id)
        await conn.execute(
            "INSERT INTO run_cursors(run_id, tenant_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
            run_id, tenant.tenant_id)
        for kind, delta in ALARM_DELTAS.items():                 # seed the 4 charter alarms
            await conn.execute(
                "INSERT INTO alarms(tenant_id, run_id, kind, fire_at, payload) "
                "VALUES ($1,$2,$3, now()+ $4::interval, $5) ON CONFLICT DO NOTHING",
                tenant.tenant_id, run_id, kind, f"{int(delta.total_seconds())} seconds",
                json.dumps({"contract_expires_at": contract.expires_at.isoformat()}))
    return {"run_id": run_id, "state": "queued", "accepted_at": _now().isoformat()}

async def claim_next_run(conn, dispatcher_id: str) -> dict | None:
    """One round trip = claim + lease + bump generation. SKIP LOCKED => N dispatchers
    drain the queue concurrently with zero double-claims and no external lock service."""
    now = _now()
    rows = await conn.fetch(
        """WITH picked AS (
              SELECT run_id, tenant_id FROM run_queue
              WHERE state='queued' AND (leased_until IS NULL OR leased_until < $1)
              ORDER BY priority, enqueued_at
              FOR UPDATE OF run_queue SKIP LOCKED LIMIT 1
           )
           UPDATE run_queue SET state='allocating', lease_owner=$2,
                  lease_generation=lease_generation+1, leased_until=$3, attempts=attempts+1
             FROM picked
             WHERE run_queue.run_id=picked.run_id AND run_queue.tenant_id=picked.tenant_id
             RETURNING run_queue.run_id, run_queue.tenant_id, run_queue.lease_generation""",
        now, dispatcher_id, now + LEASE_TTL)
    return dict(rows[0]) if rows else None

async def dispatcher_loop(pool, stop: asyncio.Event) -> None:
    """One per dispatcher process; horizontally scalable."""
    while not stop.is_set():
        async with pool.acquire() as conn:
            claimed = await claim_next_run(conn, f"disp-{os.getpid()}")
        if not claimed:
            await asyncio.sleep(0.1)                              # empty-queue backoff only
            continue
        asyncio.create_task(supervise_run(pool, claimed))         # -> ./09-sandbox-providers.md

ALARM_ACTIONS = {  # kind -> (target_state, trigger_cascade, requeueable, pre_event)
    "exec_timeout":       ("timed_out",  True,  False, None),
    "heartbeat_stale":    ("cancelling", True,  False, ("error", {"code": "heartbeat_stale"})),
    "connecting_timeout": ("failed",     True,  True,  None),
    "inactivity":         ("cancelling", True,  False, ("snapshot_ready", {"reason": "inactivity"})),
}
async def alarm_tick(pool) -> None:
    """Single 1Hz tick. Claims ALL due alarms in one round; fires handlers.
    If the controller restarts, the alarms are still rows and fire on the next tick."""
    async with pool.acquire() as conn, conn.transaction():
        due = await conn.fetch(
            "UPDATE alarms SET fired=true WHERE fired=false AND fire_at<=now() "
            "RETURNING alarm_id, tenant_id, run_id, kind, payload")
    for a in due:
        to_state, cascade, requeue, pre = ALARM_ACTIONS[a["kind"]]
        if pre:                                                    # inactivity snapshots first
            if a["kind"] == "inactivity": await snapshot_workspace(a["tenant_id"], a["run_id"])
            await send_ack_event(pool, a["tenant_id"], a["run_id"], pre[0], {**pre[1], "run_id": a["run_id"]})
        await transition_run(pool, a["tenant_id"], a["run_id"], to_state,
                             reason=a["kind"], trigger_cascade=cascade, requeueable=requeue)

async def transition_run(pool, tenant_id, run_id, to_state: RunState, *,
                         reason: str, trigger_cascade=False, requeueable=False) -> None:
    async with pool.acquire() as conn, conn.transaction():
        cur = await conn.fetchval(
            "SELECT state FROM run_queue WHERE tenant_id=$1 AND run_id=$2 FOR UPDATE",
            tenant_id, run_id)
        if cur in TERMINAL and to_state != "destroyed":
            return                                                # idempotent: already done
        await conn.execute(
            "UPDATE run_queue SET state=$3, last_error=$4, leased_until=NULL "
            "WHERE tenant_id=$1 AND run_id=$2", tenant_id, run_id, to_state, reason)
        if to_state == "failed" and requeueable:
            await conn.execute(
                "UPDATE run_queue SET state='queued' WHERE tenant_id=$1 AND run_id=$2 "
                "AND attempts < max_attempts", tenant_id, run_id)
    if trigger_cascade and to_state in {"cancelling", "timed_out", "failed"}:
        await cancellation_cascade(pool, tenant_id, run_id, reason)

async def cancellation_cascade(pool, tenant_id, run_id, reason: str) -> None:
    """Charter order, each step best-effort + audited; a failure never skips later steps."""
    steps = [
        ("stop_sandbox",        lambda: stop_sandbox(tenant_id, run_id)),       # ./09
        ("revoke_run_token",    lambda: revoke_run_token(run_id)),              # ./03
        ("expire_github_token", lambda: expire_github_token(run_id)),           # ./05
        ("revoke_model_proxy",  lambda: revoke_model_proxy(run_id)),            # ./06
        ("mark_cancelled",      lambda: mark_cancelled(pool, tenant_id, run_id)),
        ("audit_event",         lambda: audit_cancel(tenant_id, run_id, reason)),
        ("close_stream",        lambda: close_stream(tenant_id, run_id)),       # ./11
    ]
    for name, fn in steps:
        try: await fn()
        except Exception as exc: await audit_cancel(tenant_id, run_id, f"{name}: {exc}")

async def send_ack_event(pool, tenant_id, run_id, event_type: AckEventType, payload: dict) -> str:
    async with pool.acquire() as conn, conn.transaction():
        seq = await conn.fetchval(                              # monotonic per-run sequence
            "UPDATE run_cursors SET last_event_seq=last_event_seq+1, updated_at=now() "
            "WHERE run_id=$1 RETURNING last_event_seq", run_id)
        ack_id = f"ack_{secrets.token_urlsafe(12)}"
        await conn.execute(
            "INSERT INTO event_outbox(tenant_id, run_id, sequence, event_type, ack_id, "
            "payload, next_retry_at) VALUES ($1,$2,$3,$4,$5,$6, now())",
            tenant_id, run_id, seq, event_type, ack_id, json.dumps(payload))
    return ack_id

@router.post("/agent-runs/{run_id}/events/{ack_id}/ack")
async def ack_event(run_id: str, ack_id: str,
                    tenant: TenantContext = Depends(current_tenant),
                    conn=Depends(db_conn)) -> dict:
    res = await conn.execute(                                     # advance the resume cursor
        """WITH marked AS (UPDATE event_outbox SET acked=true
               WHERE tenant_id=$1 AND run_id=$2 AND ack_id=$3 AND acked=false RETURNING sequence)
           UPDATE run_cursors SET last_acked_seq=GREATEST(last_acked_seq,
               (SELECT max(sequence) FROM marked)), updated_at=now()
               WHERE run_id=$2 RETURNING last_acked_seq""",
        tenant.tenant_id, run_id, ack_id)
    if res.endswith("0"): raise HTTPException(404, "unknown ack_id")
    return {"acked": ack_id}

async def outbox_pump(pool) -> None:
    """1Hz tick: resend unacked ack-required events on exponential backoff."""
    async with pool.acquire() as conn:
        due = await conn.fetch(
            "SELECT outbox_id, attempts FROM event_outbox "
            "WHERE acked=false AND next_retry_at<=now() LIMIT 256")
    for e in due:
        await deliver_to_stream(e)                                # ./11-event-stream.md
        backoff = min(2 ** e["attempts"], 300)                    # cap 5 min
        async with pool.acquire() as conn:
            await conn.execute(
                "UPDATE event_outbox SET attempts=attempts+1, next_retry_at=now()+ "
                "($1::text||' seconds')::interval WHERE outbox_id=$2", str(backoff), e["outbox_id"])

@router.get("/agent-runs/{run_id}/resume")
async def resume_after_crash(run_id: str,
                             tenant: TenantContext = Depends(current_tenant),
                             conn=Depends(db_conn)) -> dict:
    """Sequence-cursor resume. Client reconnects at last_acked_seq + 1 — no gaps,
    no duplicates after dedup by ack_id."""
    row = await conn.fetchrow(
        "SELECT last_acked_seq FROM run_cursors WHERE run_id=$1 AND tenant_id=$2",
        run_id, tenant.tenant_id)
    if not row: raise HTTPException(404, "unknown run")
    replay = await conn.fetch(
        "SELECT sequence, event_type, payload, ack_id FROM event_outbox "
        "WHERE run_id=$1 AND tenant_id=$2 AND sequence>$3 ORDER BY sequence",
        run_id, tenant.tenant_id, row["last_acked_seq"])
    return {"resume_from": row["last_acked_seq"] + 1, "events": [dict(r) for r in replay]}
```

## 4. Durable-cue mechanics

| Cue | Where used | How it survives a crash |
|---|---|---|
| **Run queue** | `enqueue_run`, `claim_next_run` | Rows are Postgres rows. A dispatcher crash leaves `leased_until` in the past; the next tick re-queues it (`WHERE leased_until < now()`). No orphaned work. |
| **`SELECT FOR UPDATE SKIP LOCKED`** | `claim_next_run` | Postgres-native atomic claim: row locks taken but conflicting rows skipped, so N dispatchers drain concurrently with zero double-claims and no external lock service. One round trip = claim + lease + bump generation. |
| **Alarm table (not sleep loops)** | `alarm_tick` | Every charter timeout (`exec_timeout` 5m, `heartbeat_stale` 1m, `connecting_timeout` 30s, `inactivity` 30m) is a **row with `fire_at`**, not an `asyncio.sleep`. A 1Hz tick claims all due alarms; a controller restart still finds them as rows. |
| **Idempotency keys** | `enforce_idempotency` | `Idempotency-Key` + sha256(body) → cached 202 for 24h. Replays return the original response without re-enqueueing or re-seeding alarms. |
| **Ack-required events** | `send_ack_event`, `ack_event`, `outbox_pump` | The five critical event types carry `ack_id`; `outbox_pump` resends on exponential backoff until `POST /events/{ack_id}/ack` arrives. At-least-once, never at-most-once. |
| **Sequence cursor** | `send_ack_event`, `ack_event`, `resume_after_crash` | `last_acked_seq` is the durable resume point. After a crash the client calls `/resume` and gets every event with `sequence > last_acked_seq`. |
| **Lease generation** | `claim_next_run` | Bumped on every (re)claim. A late ack from a previous lease is rejected by the provider ([`./09-sandbox-providers.md`](./09-sandbox-providers.md)) — guards against zombie dispatchers. |

## 5. Auth & tenant enforcement

`enqueue_run` (§3) is the concrete example. Its four enforcement points: **(1)** the contract must name the caller's tenant (`contract.tenant_id != tenant.tenant_id` → 403); **(2)** `runs:enqueue` scope is required (`ak_live_*` keys are scope-bound per [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md)); **(3)** idempotency short-circuits before any write; **(4)** every subsequent query is scoped `WHERE tenant_id = tenant.tenant_id`. The dependencies `current_actor` / `current_tenant` resolve auth in the charter precedence `x-api-key` → `Bearer` → cookie.

The cascade threads `tenant_id` through every provider call — `stop_sandbox(tenant_id, run_id)`, the tenant-scoped `expire_github_token(run_id)` (minted under the tenant's installation per [`./05-github-integration.md`](./05-github-integration.md)), and the audit event — so a cross-tenant `run_id` can never be cancelled by the wrong tenant. The `/resume` and `/ack` endpoints additionally 404 (not 403) on unknown `run_id` to avoid leaking run existence across tenants.

## 6. Failure modes & tests

Each test exercises a durable-cue invariant end-to-end against mocks. Providers and token revokers are injected `Mock` callables; Postgres is real (test DB). Run with `pytest -q`.

```python
# tests/test_durable_queues.py
import asyncio, secrets, httpx, pytest, pytest_asyncio
pytestmark = pytest.mark.asyncio

@pytest_asyncio.fixture
async def client():
    async with httpx.AsyncClient(base_url="http://testserver/v1") as c: yield c

@pytest_asyncio.fixture
async def auth(api_key_factory):
    key = await api_key_factory(scopes={"runs:enqueue"})        # ak_live_* key, see ./16-test-harness.md
    return {"x-api-key": key, "Idempotency-Key": "enq-1"}

# 1. Idempotent enqueue: same key -> cached response, only one lease/one alarm set.
async def test_enqueue_is_idempotent(client, auth, db, contract_factory):
    c = contract_factory()
    r1 = await client.post(f"/agent-runs/{c.run_id}/enqueue", json=c.model_dump(), headers=auth)
    r2 = await client.post(f"/agent-runs/{c.run_id}/enqueue", json=c.model_dump(), headers=auth)
    assert r1.status_code == r2.status_code == 202
    assert r1.json()["accepted_at"] == r2.json()["accepted_at"]   # cached, not re-stamped
    assert await db.fetchval("SELECT count(*) FROM alarms WHERE run_id=$1", c.run_id) == 4
# 2. SKIP LOCKED never double-claims under N concurrent dispatchers.
async def test_no_double_claim_under_concurrency(db, enqueue_run):
    run_ids = await enqueue_run.batch(50); claimed = []
    async def worker():
        async with db.acquire() as conn:
            while True:
                c = await claim_next_run(conn, f"disp-{secrets.token_hex(4)}")
                if not c: return
                claimed.append(c["run_id"])
    await asyncio.gather(*(worker() for _ in range(8)))
    assert sorted(claimed) == sorted(run_ids) and len(claimed) == len(set(claimed))
# 3. exec_timeout fires -> timed_out -> full cascade in charter order.
async def test_exec_timeout_triggers_cascade(client, db, monkeypatch, auth):
    c = await enqueue_contract(client, auth); order = []
    for n in ["stop_sandbox", "revoke_run_token", "expire_github_token",
              "revoke_model_proxy", "close_stream"]:
        monkeypatch.setattr(services, n, lambda *a, _n=n: order.append(_n) or _ok())
    await db.execute("UPDATE alarms SET fire_at=now() WHERE run_id=$1 AND kind='exec_timeout'", c.run_id)
    await alarm_tick(db_pool)
    assert await db.fetchval("SELECT state FROM run_queue WHERE run_id=$1", c.run_id) == "timed_out"
    assert order == ["stop_sandbox", "revoke_run_token", "expire_github_token",
                     "revoke_model_proxy", "close_stream"]
# 4. Sequence-cursor resume: crash after emit, before ack -> client replays the gap.
async def test_resume_after_crash_replays_unacked(client, auth):
    c = await enqueue_contract(client, auth)
    ack_id = await send_ack_event(db_pool, c.tenant_id, c.run_id, "execution_complete", {"exit_code": 0})
    body = (await client.get(f"/agent-runs/{c.run_id}/resume", headers=auth)).json()
    assert body["resume_from"] == 1 and len(body["events"]) == 1 and body["events"][0]["ack_id"] == ack_id
    await client.post(f"/agent-runs/{c.run_id}/events/{ack_id}/ack", headers=auth)
    assert (await client.get(f"/agent-runs/{c.run_id}/resume", headers=auth)).json()["events"] == []
# 5. Ack-required event is resent on backoff until ACKed.
async def test_outbox_resends_until_acked(db, monkeypatch):
    delivered = []
    monkeypatch.setattr(services, "deliver_to_stream", lambda e: delivered.append(e["ack_id"]) or _ok())
    ack_id = await send_ack_event(db_pool, "t1", "run_1", "push_error", {"why": "rate_limited"})
    await outbox_pump(db_pool); await outbox_pump(db_pool)        # two pump ticks -> resent
    assert delivered.count(ack_id) == 2
    await db.execute("UPDATE event_outbox SET acked=true WHERE ack_id=$1", ack_id)
    await outbox_pump(db_pool)
    assert delivered.count(ack_id) == 2                          # acked -> stop resending
```

Further edge cases the pack must cover (named scenarios in [`./16-test-harness.md`](./16-test-harness.md)): lease-expiry reclaim after a dispatcher OOM, `connecting_timeout` requeueable failure respects `max_attempts`, `inactivity` snapshot failure does not block the cascade (snapshot is best-effort), and cross-tenant `run_id` cancellation returns 404 to avoid leaking run existence.

## 7. Cross-references

**Pack siblings:** [`./02-data-models.md`](./02-data-models.md) (canonical DDL this file extends), [`./03-run-contract.md`](./03-run-contract.md) (signed contract; `revoke_run_token` revokes the `run_*` token), [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) (`current_actor`/`current_tenant`, `ak_live_*` scopes, auth precedence), [`./05-github-integration.md`](./05-github-integration.md) (`expire_github_token` revokes `ghs_*`), [`./06-secrets-service.md`](./06-secrets-service.md) (`revoke_model_proxy` revokes `model_proxy_*`), [`./08-agent-runtime.md`](./08-agent-runtime.md) (in-sandbox runtime emitting heartbeats + ack-required events), [`./09-sandbox-providers.md`](./09-sandbox-providers.md) (`stop_sandbox` + `lease_generation` zombie guard), [`./11-event-stream.md`](./11-event-stream.md) (`deliver_to_stream`/`close_stream`), [`./13-storage-layer.md`](./13-storage-layer.md) (`snapshot_workspace` for `inactivity`), [`./14-api-routes.md`](./14-api-routes.md) (v1 router map), [`./16-test-harness.md`](./16-test-harness.md) (`api_key_factory`/`contract_factory`/`db` fixtures used in §6).

**Source design doc:** run-flow sequence (L2482-2510) — the `POST /agent-runs → enqueue → dispatch → sandbox` path this slice implements; §14 Run Lifecycle (L22558-22584) — the FSM states and seven-step cancellation cascade order; §19 Things Not to Forget (L22777-22812) — `sandbox loses heartbeat`, `controller crashes`, `event sequence gaps`, `user clicks stop`, each mapping to an alarm or the cascade above.
