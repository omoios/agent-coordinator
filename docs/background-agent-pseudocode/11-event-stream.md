# Event Stream: Schema, WebSocket Hub, SSE, Webhooks

> Slice 11 of the Background Agent Platform pseudocode pack.
> Source of truth: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §15 "Event Schema", §6 "Agent spawning API", §10 "Approval model".
> Shared contracts: [`local://shared-contracts.md`](../../../.omp) — `AgentEvent` is canonical; we **extend** it, never redefine it.

## 1. Purpose

The event stream is the single nervous system of a run. Every observable thing a background agent does — a token of assistant output, a tool call, a shell command's stdout, a diff applied to disk, an approval requested, an eval verdict, a PR opened — is normalized into one `AgentEvent` shape, written once to an append-only store, and then fanned out to whoever cares: the browser watching the run, an SSE consumer, an external system via signed webhook, and the eval/approval subsystems.

This file specifies that pipeline end-to-end: the unified schema (extending the shared `AgentEvent`), the full event-type catalog, the WebSocket hub that ingests from sandboxes and fans out to browsers, the SSE endpoint, the HMAC-SHA256 webhook signer, the redaction pipeline that scrubs payloads before any persist or emit, and the sequence-cursor replay that lets a consumer resume after a disconnect without loss. The same record written by the sandbox is the record replayed by the browser; there is no second representation.

## 2. Data shapes

We extend the canonical `AgentEvent` (from `shared-contracts.md`) rather than redefining it. The base carries `tenant_id, run_id, workspace_id, sequence, event_type, payload, source, timestamp, trace_id, redaction_status`. We add `span_id` (per design §15), an `ack_id` for ack-required events, and a typed event catalog per family.

```python
from pydantic import BaseModel, Field
from typing import Literal, Any
from datetime import datetime

# AgentEvent, Actor, TenantContext are IMPORTED from shared-contracts.md — do NOT redefine.

EventType = Literal[
    # run.* — lifecycle FSM mirrors ./10-durable-queues.md
    "run.queued", "run.started", "run.heartbeat", "run.snapshot_ready",
    "run.completed", "run.failed", "run.timed_out", "run.cancelled",
    # agent.* — model output stream
    "agent.message.delta", "agent.message.final", "agent.thinking.delta",
    # tool.* — tool-loop instrumentation (./08-agent-runtime.md)
    "tool.started", "tool.completed", "tool.error",
    # command.* — shell execution
    "command.started", "command.output", "command.completed",
    # diff.* — virtual FS mutations (./13-storage-layer.md)
    "diff.preview_created", "diff.applied", "diff.reverted",
    # approval.* — human-in-the-loop (./14-api-routes.md)
    "approval.required", "approval.approved", "approval.rejected",
    # eval.* — grader loop (./12-evals.md)
    "eval.started", "eval.feedback_injected", "eval.completed",
    # pr.* — GitHub side-effects (./05-github-integration.md)
    "pr.opened", "pr.updated", "pr.merged",
    # environment.* — sandbox lifecycle (./09-sandbox-providers.md)
    "environment.allocating", "environment.booting",
    "environment.bootstrapping", "environment.destroyed",
]

# Events whose loss would corrupt the FSM — carry ack_id, re-sent until ACKed.
ACK_REQUIRED: set[EventType] = {
    "run.snapshot_ready", "run.completed", "run.failed",
    "run.cancelled", "approval.required", "pr.opened",
}

class Envelope(BaseModel):
    """Wire shape for sandbox -> control-plane ingest."""
    event: AgentEvent
    ack_id: str | None = None  # present iff event.event_type in ACK_REQUIRED

class SubscribeRequest(BaseModel):
    run_id: str
    cursor: int = 0  # replay from this sequence (inclusive) before going live
    event_types: list[EventType] | None = None  # None = all

class WebhookConfig(BaseModel):
    url: str; event_types: list[EventType]
    max_retries: int = 5; backoff_seconds: list[int] = [10, 30, 120, 600, 3600]
```

```sql
-- Append-only event store. INSERT only; no UPDATE/DELETE on live rows.
-- Per-run sequence is monotonic; the (tenant_id, run_id, sequence) triple is unique.
CREATE TABLE agent_events (
    tenant_id TEXT NOT NULL, run_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
    sequence BIGINT NOT NULL, event_type TEXT NOT NULL, source TEXT NOT NULL,
    payload JSONB NOT NULL, trace_id TEXT NOT NULL, span_id TEXT,
    redaction_status TEXT NOT NULL DEFAULT 'clean',  -- clean | redacted | failed
    ack_id TEXT, acked_at TIMESTAMPTZ,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, run_id, sequence)  -- monotonic per-run; (t,r,seq) unique
);
CREATE INDEX ix_events_replay ON agent_events (tenant_id, run_id, sequence);

-- Ack ledger for exactly-once consumer side-effects.
CREATE TABLE event_acks (
    tenant_id  TEXT   NOT NULL, run_id TEXT NOT NULL,
    ack_id     TEXT   NOT NULL, sequence BIGINT NOT NULL,
    consumer   TEXT   NOT NULL,  -- "browser:ws" | "webhook:<id>" | "eval"
    acked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer, ack_id)
);

CREATE TABLE webhooks (
    tenant_id   TEXT NOT NULL, webhook_id TEXT NOT NULL,
    url         TEXT NOT NULL, secret_ref TEXT NOT NULL,  -- KMS ref; plaintext never persisted
    event_types TEXT[] NOT NULL, active BOOLEAN NOT NULL DEFAULT true,
    PRIMARY KEY (tenant_id, webhook_id)
);

CREATE TABLE webhook_deliveries (
    tenant_id TEXT NOT NULL, webhook_id TEXT NOT NULL, ack_id TEXT NOT NULL,
    attempt INT NOT NULL, status_code INT,
    delivered_at TIMESTAMPTZ, next_retry_at TIMESTAMPTZ,
    PRIMARY KEY (webhook_id, ack_id, attempt)
);
```

## 3. FastAPI pseudocode

Three routers share one `EventStore` and one `RedactionPipeline`: (a) the **ingest** router used by sandboxes over WebSocket, (b) the **stream** router used by browsers over WebSocket or SSE, (c) the **webhook** router for outbound delivery. A single `EventStore.append()` is the only writer to the store and the only fan-out point — this is what guarantees "one record, many consumers."

```python
from fastapi import FastAPI, APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
import asyncio, hmac, hashlib, json
from typing import AsyncIterator

app = FastAPI()

# --- dependencies (see ./04-auth-and-api-keys.md) ---
async def current_actor(request: Request) -> Actor: ...           # x-api-key -> Bearer -> cookie
async def current_tenant(actor: Actor = Depends(current_actor)) -> TenantContext: ...

# --- redaction pipeline (delegates canonical patterns to ./06-secrets-service.md) ---
REDACT_PATTERNS = [
    (r"ghs_[A-Za-z0-9]{36}", "ghs_REDACTED"),
    (r"ak_live_[A-Za-z0-9]{40}", "ak_live_REDACTED"),
    (r"sk-[A-Za-z0-9]{48}", "sk-REDACTED"),
    (r"model_proxy_[A-Za-z0-9]{32}", "model_proxy_REDACTED"),
]

class RedactionPipeline:
    async def scrub(self, payload: dict) -> tuple[dict, str]:
        import re
        text, cleaned = json.dumps(payload), json.dumps(payload)
        for pat, repl in REDACT_PATTERNS:
            cleaned = re.sub(pat, repl, cleaned)
        return (payload, "clean") if cleaned == text else (json.loads(cleaned), "redacted")

# --- the single fan-out point ---
class EventStore:
    def __init__(self, redis: asyncio.Redis):
        self.redis = redis
        self.redactor = RedactionPipeline()

    async def append(self, ev: AgentEvent) -> AgentEvent:
        # 1. scrub BEFORE persist (the stored row is the source of truth for replay)
        ev.payload, ev.redaction_status = await self.redactor.scrub(ev.payload)
        # 2. assign sequence atomically (INCR guarantees monotonic per-run)
        ev.sequence = await self.redis.incr(f"seq:{ev.tenant_id}:{ev.run_id}")
        # 3. persist append-only (PG) + publish to live subscribers (Redis pubsub)
        await self._pg_insert(ev)
        await self.redis.publish(f"events:{ev.tenant_id}:{ev.run_id}", ev.model_dump_json())
        return ev

    async def replay(self, tenant_id: str, run_id: str, after_seq: int) -> AsyncIterator[AgentEvent]:
        async for row in self._pg_scan(tenant_id, run_id, after_seq):
            yield AgentEvent(**row)

    async def ack(self, consumer: str, ack_id: str, sequence: int, tenant_id: str, run_id: str):
        await self._pg_upsert_ack(consumer, ack_id, sequence, tenant_id, run_id)

# --- (a) INGEST: sandbox -> control plane, over WebSocket ---
ingest_router = APIRouter()

@ingest_router.websocket("/v1/internal/agent-runs/{run_id}/events")
async def ingest_ws(ws: WebSocket, run_id: str):
    # auth via sec-websocket-protocol carrying "Bearer run_*"
    token = ws.headers.get("sec-websocket-protocol", "")
    try:
        tok_run_id, tenant_id = verify_run_token(token.removeprefix("Bearer run_"))
    except Exception:
        await ws.close(code=4401); return
    if tok_run_id != run_id:
        await ws.close(code=4403); return          # token bound to a different run
    await ws.accept()
    store: EventStore = ws.app.state.events
    try:
        while True:
            env = Envelope(**(await ws.receive_json()))
            ev = env.event
            if ev.run_id != run_id or ev.tenant_id != tenant_id:  # immutable on the wire
                await ws.send_json({"error": "tenant/run mismatch"}); continue
            persisted = await store.append(ev)
            if env.ack_id:  # ack so the sandbox can retire its outbound queue
                await ws.send_json({"ack_id": env.ack_id, "sequence": persisted.sequence})
    except WebSocketDisconnect:
        pass  # sandbox reconnects, replays its own outbound queue from last ack

# --- (b) STREAM: control plane -> browser, WebSocket + SSE ---
stream_router = APIRouter(prefix="/v1/runs/{run_id}/events")

async def _ensure_access(tctx: TenantContext, run_id: str):
    if not await run_belongs_to_tenant(run_id, tctx.tenant_id):
        raise HTTPException(404)                    # 404, not 403 — hide existence

@stream_router.get("", dependencies=[Depends(current_tenant)])
async def sse_stream(run_id: str, request: Request, cursor: int = 0,
                     tctx: TenantContext = Depends(current_tenant)):
    await _ensure_access(tctx, run_id)
    store: EventStore = request.app.state.events
    channel = f"events:{tctx.tenant_id}:{run_id}"

    async def gen() -> AsyncIterator[bytes]:
        async for ev in store.replay(tctx.tenant_id, run_id, cursor):       # catch-up
            yield f"data: {ev.model_dump_json()}\n\n".encode()
        async with request.app.state.redis.pubsub() as ps:                  # live tail
            await ps.subscribe(channel)
            async for msg in ps.listen():
                if request.is_disconnected(): break
                if msg["type"] == "message":
                    yield f"data: {msg['data'].decode()}\n\n".encode()

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

@stream_router.websocket("")
async def stream_ws(ws: WebSocket, run_id: str):
    # browser auth via Better Auth cookie (./04-auth-and-api-keys.md)
    tctx = await resolve_tenant_from_cookie(ws)
    if tctx is None:
        await ws.close(code=4401); return
    await _ensure_access(tctx, run_id)
    await ws.accept(); await ws.send_json({"subscribed": run_id})
    store: EventStore = ws.app.state.events
    async for ev in store.replay(tctx.tenant_id, run_id, 0):   # replay backlog
        await ws.send_text(ev.model_dump_json())
    # then live tail (same pattern as sse_stream)
    async with ws.app.state.redis.pubsub() as ps:
        await ps.subscribe(f"events:{tctx.tenant_id}:{run_id}")
        async for msg in ps.listen():
            try: await ws.send_text(msg["data"].decode())
            except WebSocketDisconnect: break

# --- (c) WEBHOOKS: outbound, HMAC-signed, retry with backoff ---
webhook_router = APIRouter(prefix="/v1/webhooks", dependencies=[Depends(current_tenant)])

def sign(secret: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()

async def deliver_one(wh: dict, ev: AgentEvent) -> bool:
    import httpx
    secret = await kms_decrypt(wh["secret_ref"])          # ./06-secrets-service.md
    body = ev.model_dump_json().encode()
    headers = {"X-AC-Signature": sign(secret, body),
               "X-AC-Event-Type": ev.event_type, "X-AC-Run-Id": ev.run_id}
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(wh["url"], content=body, headers=headers)
        return 200 <= r.status_code < 300

@webhook_router.post("", status_code=201)
async def create_webhook(url: str, event_types: list[EventType],
                         tctx: TenantContext = Depends(current_tenant)):
    # tenant-scoped insert; secret generated server-side, returned ONCE
    import secrets
    secret = f"whsec_{secrets.token_urlsafe(32)}"
    secret_ref = await kms_encrypt(tctx.tenant_id, secret)
    wh_id = f"wh_{secrets.token_hex(8)}"
    await db.execute("INSERT INTO webhooks (tenant_id,webhook_id,url,secret_ref,event_types) "
                     "VALUES ($1,$2,$3,$4,$5)", tctx.tenant_id, wh_id, url, secret_ref, event_types)
    return {"webhook_id": wh_id, "secret": secret}        # caller stores; never re-revealed

# --- delivery worker: alarm-driven (no sleep loops) per ./10-durable-queues.md ---
@app.post("/v1/internal/event-dispatch-tick")
async def dispatch_tick(request: Request):
    """Cron-alarm entry. Drains one batch of pending webhook deliveries."""
    store: EventStore = request.app.state.events
    pending = await db.fetch(
        "SELECT * FROM webhook_deliveries WHERE next_retry_at <= now() "
        "AND delivered_at IS NULL LIMIT 50 FOR UPDATE SKIP LOCKED")
    for row in pending:
        wh = await db.fetchrow("SELECT * FROM webhooks WHERE webhook_id=$1", row["webhook_id"])
        ev = await store.fetch_by_ack(row["ack_id"])
        if ev.event_type not in wh["event_types"]:
            await mark_delivered(row); continue
        if await deliver_one(dict(wh), ev):
            await mark_delivered(row)
        elif row["attempt"] >= 5:
            await mark_dead_letter(row)
        else:
            await schedule_retry(row)   # next_retry_at = now() + backoff[attempt]
    return {"processed": len(pending)}
```

## 4. Durable-cue mechanics

This slice leans on four durable cues, all defined in the shared contract:

- **Sequence cursor.** Every event gets `sequence = INCR seq:{tenant}:{run}` before persist. The SSE/WS `cursor` query param drives a replay scan (`WHERE sequence > cursor`) **before** the live pubsub tail begins — a reconnecting browser resumes with zero gap and zero duplicates because the cursor is the consumer's last-applied sequence.
- **Ack-required events.** Members of `ACK_REQUIRED` (`run.snapshot_ready`, `approval.required`, `pr.opened`, terminal run states) carry an `ack_id`. The sandbox keeps them in its outbound queue until the control plane echoes `{"ack_id", "sequence"}` back over the ingest socket. On sandbox reconnect, only un-acked events are replayed.
- **Webhook retry alarm.** `/v1/internal/event-dispatch-tick` is fired by a cron alarm (per `./10-durable-queues.md`), not a `while True: sleep`. Each delivery row carries `attempt`, `next_retry_at`, and the backoff ladder `[10,30,120,600,3600]`. `FOR UPDATE SKIP LOCKED` lets multiple workers drain concurrently without double-delivery; a row is only marked `delivered_at` on a 2xx.
- **Exactly-once consumer side-effects.** The `event_acks` table keyed by `(consumer, ack_id)` lets a downstream (eval runner, webhook, browser snapshot writer) record the highest sequence it has durably applied; a retried delivery is a no-op.

The append-only store plus monotonic sequence is the cue that survives any crash: the system's next action is always "replay from the last acked sequence."

## 5. Auth & tenant enforcement

Two distinct trust boundaries, each terminating in a tenant-scoped check — there is no unscoped read path into `agent_events`.

```python
# Boundary A — sandbox -> CP (ingest). Trusts a short-lived run token ONLY.
#   verify_run_token binds (run_id, tenant_id); the ingest loop then RE-CHECKS
#   ev.tenant_id/ev.run_id against the token on every frame, so a sandbox cannot
#   escalate by writing events into another tenant's stream. Mismatch -> drop frame.

# Boundary B — browser -> CP (stream). Full actor + tenant resolution.
@stream_router.get("", dependencies=[Depends(current_tenant)])
async def sse_stream(run_id: str, request: Request, cursor: int = 0,
                     tctx: TenantContext = Depends(current_tenant)):
    # current_actor walked x-api-key -> Bearer -> cookie; current_tenant ran
    # resolveContext() (valid activeOrganizationId or fail-closed).
    if not await run_belongs_to_tenant(run_id, tctx.tenant_id):
        raise HTTPException(404)                   # 404, not 403 — hide existence
    async for ev in store.replay(tctx.tenant_id, run_id, cursor):  # always scoped
        ...
```

The asymmetry is deliberate: the sandbox is granted exactly one run's stream by its token; the browser is granted every run its tenant owns by its session.

## 6. Failure modes & tests

```python
# test/event-stream.test.py
import pytest, httpx, asyncio, hmac, json
from .conftest import make_event, make_session_cookie

@pytest.mark.asyncio
async def test_sse_replays_from_cursor_then_goes_live(api_base, db, redis):
    run_id, tid = "run_test01", "tnt_acme"
    store = EventStore(redis)
    for et in ["run.started", "agent.message.delta", "tool.started"]:
        await store.append(make_event(tid, run_id, et))
    async with httpx.AsyncClient() as c:
        async with c.stream("GET", f"{api_base}/v1/runs/{run_id}/events?cursor=2",
                            cookies=make_session_cookie(tid)) as r:
            seen = []
            async for line in r.aiter_lines():
                if line.startswith("data: "):
                    seen.append(line[6:])
                    if len(seen) == 1:                      # produce a live event mid-stream
                        await store.append(make_event(tid, run_id, "diff.applied"))
                if len(seen) == 2: break
    assert json.loads(seen[0])["event_type"] == "tool.started"   # seq=3 replay
    assert json.loads(seen[1])["event_type"] == "diff.applied"   # live tail

@pytest.mark.asyncio
async def test_redaction_scrubs_payload_before_persist(api_base, db):
    ev = make_event("tnt_acme", "run_r", "command.output",
                    payload={"stream": "stdout",
                             "text": "export GITHUB_TOKEN=ghs_" + "a"*36})
    persisted = await store.append(ev)
    assert "ghs_" + "a"*36 not in json.dumps(persisted.payload)
    assert persisted.redaction_status == "redacted"
    row = await db.fetchrow("SELECT payload FROM agent_events WHERE run_id=$1 AND sequence=$2",
                            "run_r", persisted.sequence)
    assert "ghs_" + "a"*36 not in row["payload"]            # scrubbed at write, not read

@pytest.mark.asyncio
async def test_cross_tenant_event_is_404_not_403(api_base):
    async with httpx.AsyncClient() as c:
        r = await c.get(f"{api_base}/v1/runs/run_bob/events",
                        cookies=make_session_cookie("tnt_alice"))
    assert r.status_code == 404

@pytest.mark.asyncio
async def test_webhook_signature_is_hmac_sha256_and_retries(api_base, webhook_server):
    """webhook_server records bodies + signatures; fails first, succeeds second."""
    async with httpx.AsyncClient() as c:
        wh = await create_webhook(c, api_base, webhook_server.url, ["run.completed"])
    await store.append(make_event("tnt_acme", "run_x", "run.completed"))
    await run_one_dispatch_tick(api_base)                   # attempt 1 -> 500
    await asyncio.sleep(0.05); await run_one_dispatch_tick(api_base)  # attempt 2 -> 200
    received = webhook_server.received
    assert len(received) == 2
    sig = received[1]["headers"]["X-AC-Signature"]
    assert sig.startswith("sha256=")
    assert hmac.compare_digest(sig, expected_sig(wh["secret"], received[1]["body"]))
```

Edge cases covered: (1) cursor replay transitions cleanly into the live tail with no gap/dup; (2) redaction is **persist-time**, not read-time, so a buggy reader cannot leak; (3) cross-tenant access returns 404 to avoid existence disclosure; (4) webhook HMAC is verified end-to-end with retry. The ack-required replay path is specified in §4 and exercised by the `ack()` ledger + ingest handshake.

## 7. Cross-references

**Siblings in this pack:**
- [`./02-data-models.md`](./02-data-models.md) — the `AgentEvent` row lives in the data-models DDL; this file owns only the event-specific tables.
- [`./03-run-contract.md`](./03-run-contract.md) — `verify_run_token` and the run-token boundary used by the ingest socket.
- [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — `current_actor` / `current_tenant`, `resolveContext()`, cookie resolution for the browser WS/SSE path.
- [`./06-secrets-service.md`](./06-secrets-service.md) — KMS encrypt/decrypt for webhook secrets and the canonical redaction patterns.
- [`./08-agent-runtime.md`](./08-agent-runtime.md) — the in-sandbox producer of every event here; outbound queue + ack handling on the sender side.
- [`./09-sandbox-providers.md`](./09-sandbox-providers.md) — `environment.*` events originate from provider lifecycle hooks.
- [`./10-durable-queues.md`](./10-durable-queues.md) — alarm-driven watchdogs, the run FSM, and the cron-alarm pattern that fires `event-dispatch-tick`.
- [`./12-evals.md`](./12-evals.md) — consumes `eval.*` events and emits verdicts back through this same stream.
- [`./14-api-routes.md`](./14-api-routes.md) — `approval.*` mutations and the route map these routers hang off.
- [`./15-ui-contracts.md`](./15-ui-contracts.md) — the browser consumer of the SSE/WS stream and the cursor it persists across reconnects.

**Source design-doc sections drawn from:**
- §15 "Event Schema" (`../background-agent-design-chatgpt.md:22585-22620`) — the canonical metadata list this schema extends.
- §6 "Agent spawning API" (`:2785-2798`) — the original TypeScript `AgentEvent` union, now generalized into the typed catalog above.
- §10 "Deep Agents eval events" (`:4204-4224`) — the `eval.*` family.
- §"Event stream additions" (`:4826-4857`) — the append-only store + per-event metadata contract.
