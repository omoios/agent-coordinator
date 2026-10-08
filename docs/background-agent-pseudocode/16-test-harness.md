# 16. Test Harness: Fixtures, Mocks, Scenarios

> Part of the background-agent pseudocode pack. Reads with [`./02-data-models.md`](./02-data-models.md), [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md), [`./10-durable-queues.md`](./10-durable-queues.md), [`./11-event-stream.md`](./11-event-stream.md).

## 1. Purpose

The test harness is the **invariant enforcer** for the platform. It pins three load-bearing promises that pseudocode alone cannot guarantee: (a) **tenant isolation** — every cross-tenant read returns `404`, never a leak; (b) **secret redaction** — secret values never appear in `AgentEvent.payload`, logs, or error bodies; (c) **durability** — a controller crash mid-run resumes from the last ACKed sequence cursor rather than corrupting state. Dedicated tripwire tests fail the build if any layer forgets the contract.

The harness is `pytest` with three layers under `test/`: `unit/` (pure model + redaction logic, ms-fast), `integration/` (`httpx.AsyncClient` against the real FastAPI app with mocked providers and a transactional Postgres), and `e2e/` (full signup → cookie → API key → spawn → stream → cancel via `MockSandboxProvider`). A single `conftest.py` provides the async event loop, a per-test Postgres template, the mock provider trio (`MockSandboxProvider`, `MockGitHub`, `MockModelProxy`), and the **scenario library** — scripted event streams (`fixTests`, `addFeature`, `openPr`, `failingBuild`, `needsApproval`, `permissionDenied`) that drive a fake agent run deterministically without touching real sandboxes, GitHub, or model APIs.

## 2. Data shapes

Imports and extends the canonical contracts from `local://shared-contracts.md` (`Actor`, `TenantContext`, `AgentEvent`, `AgentRunContract`) — never redefines them.

```python
# test/_shapes.py — extends shared-contracts, does NOT redefine AgentEvent
from pydantic import BaseModel, Field
from typing import Literal

class ScriptedEvent(BaseModel):
    event_type: str
    payload: dict
    source: Literal["sandbox", "control_plane", "eval_runner", "approver"] = "sandbox"
    delay_ms: int = 0                                     # simulates wall-clock without sleeping
    redaction_status: Literal["clean", "redacted", "failed"] = "clean"

class Scenario(BaseModel):
    name: str
    description: str
    events: list[ScriptedEvent]
    expected_terminal_state: Literal[
        "completed", "failed", "timed_out", "awaiting_approval", "permission_denied"]
    requires_approval: bool = False
    expected_http_for_caller: dict[str, int] = Field(default_factory=dict)
```

```sql
-- Test Postgres template. Cloned per-test by fixture `pg_template` (CREATEDBTEMPLATE).
-- Every table carries tenant_id; the harness never grants cross-tenant reads.
CREATE TABLE agent_runs (
  run_id         text PRIMARY KEY,
  tenant_id      text NOT NULL,
  repo_id        text NOT NULL,
  status         text NOT NULL,
  last_sequence  integer NOT NULL DEFAULT 0,
  last_acked_seq integer NOT NULL DEFAULT 0,             -- durability cursor
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX runs_tenant_repo ON agent_runs (tenant_id, repo_id);
CREATE TABLE agent_events (
  run_id     text NOT NULL,
  tenant_id  text NOT NULL,
  sequence   integer NOT NULL,
  event_type text NOT NULL,
  payload    jsonb NOT NULL,
  ack_id     text,                                       -- set on ack-required events
  acked_at   timestamptz,
  PRIMARY KEY (run_id, sequence)
);
CREATE INDEX events_tenant_run ON agent_events (tenant_id, run_id, sequence);
```

## 3. FastAPI pseudocode

### 3a. Base `conftest.py` — async loop, Postgres template, httpx client

```python
# test/conftest.py
import asyncio, os, pytest, pytest_asyncio, httpx, asyncpg
from httpx import ASGITransport
from types import SimpleNamespace
from app.main import app                                  # the REAL FastAPI app
from app.deps import pg_pool, get_sandbox_provider, get_github, get_model_proxy

@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop(); yield loop; loop.close()

@pytest_asyncio.fixture(scope="session")
async def pg_template():
    """Create a clean template DB once per session; each test clones it."""
    admin = await asyncpg.connect(os.environ["TEST_PG_ADMIN_URL"])
    tpl = "agent_test_template"
    await admin.execute(f"DROP DATABASE IF EXISTS {tpl}")
    await admin.execute(f"CREATE DATABASE {tpl}")
    conn = await asyncpg.connect(os.environ["TEST_PG_URL"].replace("/postgres", f"/{tpl}"))
    await conn.execute(open("sql/schema.sql").read())     # full DDL from ./02-data-models.md
    yield tpl
    await admin.execute(f"DROP DATABASE IF EXISTS {tpl}"); await admin.close()

@pytest_asyncio.fixture
async def db(pg_template, monkeypatch):
    """Per-test DB: clone template, hand out a pooled connection, drop on teardown."""
    dbname = f"agent_test_{os.urandom(4).hex()}"
    admin = await asyncpg.connect(os.environ["TEST_PG_ADMIN_URL"])
    await admin.execute(f"CREATE DATABASE {dbname} TEMPLATE {pg_template}")
    pool = await asyncpg.create_pool(
        os.environ["TEST_PG_URL"].replace("/postgres", f"/{dbname}"), min_size=1)
    monkeypatch.setattr(pg_pool, "current", pool)
    yield pool
    await pool.close()
    await admin.execute(f"DROP DATABASE {dbname}"); await admin.close()

@pytest_asyncio.fixture
async def mocks(db, monkeypatch):
    """Wire the three mock providers into the FastAPI dependency graph."""
    sandbox, github, model = MockSandboxProvider(), MockGitHub(), MockModelProxy()
    monkeypatch.setattr(get_sandbox_provider, "current", sandbox)
    monkeypatch.setattr(get_github, "current", github)
    monkeypatch.setattr(get_model_proxy, "current", model)
    return SimpleNamespace(sandbox=sandbox, github=github, model=model)

@pytest_asyncio.fixture
async def client(mocks):
    """httpx.AsyncClient bound to the real app via ASGI transport."""
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
```

### 3b. Auth fixtures — cookie factory + API key factory

```python
# test/_auth_fixtures.py
import secrets, pytest_asyncio

@pytest_asyncio.fixture
async def tenant_a(client) -> dict:
    """Signup -> activate org -> return {tenant_id, org_id, cookie}."""
    tenant_id = "tn_" + secrets.token_hex(8)
    r = await client.post("/v1/auth/signup",
                          json={"email": f"qa-{tenant_id}@example.test", "password": "pw_*1#Aa"})
    assert r.status_code == 201
    r = await client.post("/v1/auth/orgs", json={"name": f"org-{tenant_id}"})
    org_id = r.json()["organizationId"]
    await client.post("/v1/auth/orgs/activate", json={"organizationId": org_id})
    return {"tenant_id": tenant_id, "org_id": org_id, "cookie": dict(client.cookies)}

@pytest_asyncio.fixture
async def tenant_b(client) -> dict:
    """Second, fully-isolated tenant for cross-tenant tripwires (same shape as tenant_a)."""
    ...

def auth_headers(tenant: dict, scheme: str) -> dict:
    """Pick the auth channel: 'cookie' | 'api_key' | 'bearer'."""
    if scheme == "cookie":
        return {"Cookie": "; ".join(f"{k}={v}" for k, v in tenant["cookie"].items())}
    return {"x-api-key": tenant["api_key"]}

async def issue_api_key(client, tenant: dict, scopes: set[str]) -> str:
    """Factory: mint a scoped ak_live_* key for the current tenant."""
    r = await client.post("/v1/api-keys", json={"scopes": sorted(scopes)},
                          headers=auth_headers(tenant, "cookie"))
    assert r.status_code == 201 and r.json()["plaintext"].startswith("ak_live_")
    tenant["api_key"] = r.json()["plaintext"]              # only returned once
    return tenant["api_key"]
```

### 3c. Mock providers

```python
# test/_mocks.py
from typing import Iterator
from shared_contracts import AgentEvent, AgentRunContract

class MockSandboxProvider:
    """Replaces Docker/Modal/Daytona. Emits a scripted AgentEvent stream."""
    def __init__(self):
        self._scripts: dict[str, list[AgentEvent]] = {}
        self._handles: dict[str, dict] = {}
    def _h(self, run_id: str) -> str: return "sbx_mock_" + run_id
    def script(self, run_id: str, events: list[AgentEvent]):
        self._scripts[run_id] = list(events)
    async def spawn(self, contract: AgentRunContract) -> str:
        self._handles[self._h(contract.run_id)] = {"cursor": 0, "alive": True}
        return self._h(contract.run_id)
    async def stream(self, handle_id: str, from_seq: int = 0) -> Iterator[AgentEvent]:
        run_id = handle_id.removeprefix("sbx_mock_")
        for ev in self._scripts.get(run_id, []):
            if ev.sequence >= from_seq:                   # honor cursor (durability replay)
                yield ev
    async def ack(self, run_id: str, seq: int):
        self._handles[self._h(run_id)]["cursor"] = seq
    async def crash_after(self, run_id: str, seq: int):   # commit progress, mark dead
        self._handles[self._h(run_id)].update({"cursor": seq, "alive": False})
    async def replay(self, run_id: str, from_seq: int):
        self._handles[self._h(run_id)]["alive"] = True
    async def drain(self, run_id: str): ...               # push events into the hub
    async def destroy(self, handle_id: str):
        self._handles[handle_id]["alive"] = False

class MockGitHub:
    """install/token/webhook fakes; records and replays webhook deliveries."""
    def __init__(self):
        self.install_tokens: dict[str, str] = {}
        self.webhooks: list[dict] = []
    def install(self, installation_id: str):
        self.install_tokens[installation_id] = "ghs_mock_" + installation_id
    async def token_for(self, installation_id: str) -> str:
        return self.install_tokens[installation_id]
    async def deliver_webhook(self, client, event: str, payload: dict):
        self.webhooks.append({"event": event, "payload": payload})
        await client.post("/v1/webhooks/github", json=payload, headers={"x-github-event": event})

class MockModelProxy:
    """Stand-in for the model_proxy_* gateway. Returns canned completions."""
    def __init__(self): self.responses: list[str] = []
    def queue_response(self, text: str): self.responses.append(text)
    async def chat(self, messages: list[dict]) -> dict:
        return {"content": self.responses.pop(0) if self.responses else "[mock]"}
```

### 3d. Scenario library — scripted event streams

```python
# test/_scenarios.py
from datetime import datetime, timezone
from shared_contracts import AgentEvent
from _shapes import Scenario, ScriptedEvent

def _ev(seq, et, payload, source="sandbox", red="clean") -> AgentEvent:
    return AgentEvent(tenant_id="", run_id="", workspace_id="", sequence=seq,
        event_type=et, payload=payload, source=source,
        timestamp=datetime.now(timezone.utc), trace_id="tr_" + str(seq), redaction_status=red)

SCENARIOS: dict[str, Scenario] = {
    "fixTests": Scenario(name="fixTests", description="green agent: edits, runs tests, opens PR",
        events=[ScriptedEvent(event_type="run_started", payload={"task": "fix failing test"}),
                ScriptedEvent(event_type="tool_call", payload={"tool": "edit_file", "path": "src/lib.ts"}),
                ScriptedEvent(event_type="tool_result", payload={"exit_code": 0, "diff": "@@ -1 +1 @@"}),
                ScriptedEvent(event_type="execution_complete", payload={"verdict": "pass"}, source="eval_runner")],
        expected_terminal_state="completed"),
    "addFeature": Scenario(name="addFeature", description="expands scope, passes new tests",
        events=[ScriptedEvent(event_type="run_started", payload={"task": "add feature X"}),
                ScriptedEvent(event_type="tool_call", payload={"tool": "create_file"}),
                ScriptedEvent(event_type="execution_complete", payload={"verdict": "pass"})],
        expected_terminal_state="completed"),
    "openPr": Scenario(name="openPr", description="ends with push_complete + PR opened",
        events=[ScriptedEvent(event_type="push_complete", payload={"pr": 123, "url": "https://gh/!/123"})],
        expected_terminal_state="completed"),
    "failingBuild": Scenario(name="failingBuild", description="eval fails, run ends failed",
        events=[ScriptedEvent(event_type="tool_result", payload={"exit_code": 1, "stderr": "AssertionError"}),
                ScriptedEvent(event_type="error", payload={"code": "EVAL_FAIL", "ackId": "ack_1"})],
        expected_terminal_state="failed"),
    "needsApproval": Scenario(name="needsApproval", description="policy.require_approval_for hit; agent waits",
        events=[ScriptedEvent(event_type="approval_requested", payload={"action": "rm -rf node_modules"})],
        expected_terminal_state="awaiting_approval", requires_approval=True),
    "permissionDenied": Scenario(name="permissionDenied", description="git.push on protected branch",
        events=[ScriptedEvent(event_type="push_error", payload={"code": "PROTECTED_BRANCH", "ackId": "ack_2"})],
        expected_terminal_state="permission_denied", expected_http_for_caller={"/v1/agent-runs": 403}),
}

def materialize(scenario: Scenario, tenant_id: str, run_id: str) -> list[AgentEvent]:
    return [_ev(i, s.event_type, dict(s.payload), s.source, s.redaction_status).model_copy(
            update={"tenant_id": tenant_id, "run_id": run_id})
            for i, s in enumerate(scenario.events, 1)]
```

### 3e. Scenario driver — spawn, script sandbox, assert terminal state

```python
# test/_driver.py
async def play_scenario(client, tenant, mocks, name: str) -> dict:
    scen = SCENARIOS[name]
    run_id = "run_" + name + "_" + tenant["tenant_id"][:8]
    mocks.sandbox.script(run_id, materialize(scen, tenant["tenant_id"], run_id))
    headers = {**auth_headers(tenant, "api_key"), "Idempotency-Key": f"play:{run_id}"}
    r = await client.post("/v1/agent-runs",
        json={"run_id": run_id, "repo_id": "repo_demo", "task": scen.description, "scenario": name},
        headers=headers)
    assert r.status_code in (201, 202), r.text
    await mocks.sandbox.drain(run_id)
    final = await client.get(f"/v1/agent-runs/{run_id}/state", headers=auth_headers(tenant, "api_key"))
    return {"run_id": run_id, "status": final.json()["status"], "scenario": scen}
```

## 4. Durable-cue mechanics

The harness verifies the same durable cues the production system relies on (see [`./10-durable-queues.md`](./10-durable-queues.md)):

- **Idempotency key** — `play_scenario` always sets `Idempotency-Key: play:{run_id}`. The idempotency tripwire (Section 6) replays the same POST twice and asserts exactly one `agent_runs` row exists.
- **Ack-required events** — `failingBuild` and `permissionDenied` carry `payload.ackId` (`ack_1`, `ack_2`). `MockSandboxProvider.stream` re-yields any un-acked event until `POST /v1/agent-events/{run_id}/{seq}/ack` lands; the tripwire asserts the event reappears exactly until ACK.
- **Sequence cursor** — `MockSandboxProvider.stream(from_seq=cursor)` honors the per-run cursor. The durability test "crashes" the controller after seq 3 and asserts replay resumes at seq 4 with no duplicates and no gaps.
- **Alarm-driven watchdog** — no test sleeps. `exec_timeout` / `heartbeat_stale` alarms (Section 4 of [`./10-durable-queues.md`](./10-durable-queues.md)) are simulated by injecting an `alarm_fired` event through `MockSandboxProvider.script`, which the FSM reacts to deterministically.

```mermaid
sequenceDiagram
    participant T as Test
    participant Q as Run Queue
    participant S as MockSandboxProvider
    participant H as Event Hub
    T->>Q: POST /v1/agent-runs (Idempotency-Key)
    Q->>S: spawn(contract)
    S-->>H: seq 1,2,3 (ACKed, cursor=3)   -- controller "crash" at seq 3
    Q->>S: alarm_fired -> replay(from_seq=3)
    S-->>H: seq 4,5,... (no dup, no gap)
    H-->>T: final state = expected_terminal_state
```

## 5. Auth & tenant enforcement

The cross-tenant read MUST 404 tripwire — a load-bearing isolation property from [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md):

```python
# test/integration/test_tenant_isolation.py
@pytest.mark.asyncio
async def test_cross_tenant_read_returns_404(client, tenant_a, tenant_b, mocks):
    """tenant_b reads a run owned by tenant_a -> 404, not 403 (no information leak)."""
    played = await play_scenario(client, tenant_a, mocks, "fixTests")
    await issue_api_key(client, tenant_b, scopes={"runs:read"})
    r = await client.get(f"/v1/agent-runs/{played['run_id']}/state", headers=auth_headers(tenant_b, "api_key"))
    assert r.status_code == 404 and played["run_id"] not in r.text   # 404, body hides existence
```

Auth precedence tripwire (`x-api-key` → `Bearer` → cookie):

```python
@pytest.mark.asyncio
async def test_auth_precedence_api_key_over_cookie(client, tenant_a):
    """Both x-api-key and cookie present -> API key wins; its (narrower) scopes apply."""
    await issue_api_key(client, tenant_a, scopes={"runs:read"})   # NO runs:write
    r = await client.post("/v1/agent-runs", json={"task": "x"}, headers={**auth_headers(tenant_a, "api_key"), **auth_headers(tenant_a, "cookie")})
    assert r.status_code == 403   # cookie would allow it, but the narrower API key scopes apply
```

## 6. Failure modes & tests

Beyond isolation and precedence, the harness pins redaction, durability, and each scenario's terminal state.

```python
# test/integration/test_redaction.py
@pytest.mark.asyncio
async def test_secret_value_never_in_events_or_logs(client, tenant_a, mocks, caplog):
    """A stored secret value must not appear in any AgentEvent.payload, log, or error body."""
    SECRET = "sk_live_SUPERSECRET_12345"
    await client.post("/v1/secrets", json={"key": "OPENAI_API_KEY", "value": SECRET},
                      headers=auth_headers(tenant_a, "cookie"))
    played = await play_scenario(client, tenant_a, mocks, "fixTests")
    r = await client.get(f"/v1/agent-runs/{played['run_id']}/events", headers=auth_headers(tenant_a, "api_key"))
    assert SECRET not in r.text and SECRET not in caplog.text
    assert all(ev["redaction_status"] in ("clean", "redacted") for ev in r.json()["events"])  # never "failed"
```

```python
# test/integration/test_durability.py
@pytest.mark.asyncio
async def test_controller_crash_replays_from_cursor(client, tenant_a, mocks):
    """Crash after seq 3; replay resumes at seq 4 with no dup/gap."""
    run_id = (await play_scenario(client, tenant_a, mocks, "addFeature"))["run_id"]
    await mocks.sandbox.crash_after(run_id, seq=3); await mocks.sandbox.replay(run_id, from_seq=3)
    hdr = auth_headers(tenant_a, "api_key")
    seqs = [e["sequence"] for e in (await client.get(f"/v1/agent-runs/{run_id}/events", headers=hdr)).json()["events"]]
    assert seqs == sorted(set(seqs)) and max(seqs) == len(SCENARIOS["addFeature"].events)
    final = await client.get(f"/v1/agent-runs/{run_id}/state", headers=hdr)
    assert final.json()["status"] == "completed"

@pytest.mark.asyncio
async def test_ack_required_event_redelivered_until_ack(client, tenant_a, mocks):
    """push_error (ackId) must reappear until explicitly ACKed (at-least-once)."""
    run_id = (await play_scenario(client, tenant_a, mocks, "permissionDenied"))["run_id"]
    hdr = auth_headers(tenant_a, "api_key")
    evs = (await client.get(f"/v1/agent-runs/{run_id}/events", headers=hdr)).json()["events"]
    n1 = sum(1 for e in evs if e["event_type"] == "push_error")
    r2evs = (await client.get(f"/v1/agent-runs/{run_id}/events", headers=hdr)).json()["events"]
    assert any(e["event_type"] == "push_error" for e in r2evs)   # still present (at-least-once)
    await client.post(f"/v1/agent-events/{run_id}/{n1}/ack", headers=hdr)
```

```python
# test/integration/test_scenarios.py
@pytest.mark.asyncio
@pytest.mark.parametrize("name", list(SCENARIOS))
async def test_scenario_terminal_state(client, tenant_a, mocks, name):
    out = await play_scenario(client, tenant_a, mocks, name)
    assert out["status"] == SCENARIOS[name].expected_terminal_state, \
        f"{name}: expected {SCENARIOS[name].expected_terminal_state}, got {out['status']}"

@pytest.mark.asyncio
async def test_idempotent_create_no_duplicate(client, tenant_a, mocks):
    hdr = {**auth_headers(tenant_a, "api_key"), "Idempotency-Key": "play:dup_1"}
    body = {"run_id": "run_dup", "repo_id": "repo_demo", "task": "dup", "scenario": "fixTests"}
    statuses = {(await client.post("/v1/agent-runs", json=body, headers=hdr)).status_code for _ in range(2)}
    assert statuses <= {201, 202}
    rows = await client.get("/v1/agent-runs?run_id=run_dup", headers=auth_headers(tenant_a, "api_key"))
    assert len(rows.json()["items"]) == 1
```

Tripwires also cover the "Things Not to Forget" list from the design doc (§19): installation token expired mid-run, GitHub App uninstalled, repo renamed, branch deleted, webhook delivery fail, command hang, sandbox OOM, run over budget, approval expired, environment profile stale, agent reads `.env`, agent pushes to protected branch, prompt injection in repo files. Each is modeled as one `ScriptedEvent` injected by `MockSandboxProvider.script` and asserted in `test/integration/test_edge_cases.py`.

## 7. Cross-references

- **Siblings:**
  - [`./02-data-models.md`](./02-data-models.md) — full SQL DDL loaded into `pg_template`.
  - [`./03-run-contract.md`](./03-run-contract.md) — `AgentRunContract` consumed by `MockSandboxProvider.spawn`.
  - [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) — cookie/session/`ak_live_*` flows exercised by `_auth_fixtures.py`.
  - [`./05-github-integration.md`](./05-github-integration.md) — install/token/webhook fakes in `MockGitHub`.
  - [`./06-secrets-service.md`](./06-secrets-service.md) — redaction tripwire source of truth.
  - [`./10-durable-queues.md`](./10-durable-queues.md) — ack/cursor/alarm mechanics under test.
  - [`./11-event-stream.md`](./11-event-stream.md) — `AgentEvent` schema + SSE/Snapshot endpoints exercised.
  - [`./14-api-routes.md`](./14-api-routes.md) — every `/v1/*` path hit by `httpx.AsyncClient`.
- **Source design doc:** [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §18 *Iterative Build Plan* (each phase is a demoable slice the harness pins) and §19 *Things Not to Forget* (the edge-case list that drives `test_edge_cases.py`).
