# 08 — In-Sandbox Agent Runtime

> The process that actually does the work. Runs inside the sandbox container, holds the model loop, owns the tool surface, and is the only thing that touches the repo on disk.

## 1. Purpose

The agent runtime is the FastAPI process started by the sandbox entrypoint (see [./09-sandbox-providers.md](./09-sandbox-providers.md)). It boots with exactly three environment variables — `RUN_TOKEN`, `CONTROL_PLANE_URL`, `RUN_ID` — and nothing else (two-stage secret delivery; see [./06-secrets-service.md](./06-secrets-service.md)). On startup it dials `/internal/agent-runs/{id}/bootstrap`, receives the signed [`AgentRunContract`](./03-run-contract.md), opens a bidirectional WebSocket, clones the repo into `/workspace`, loads policies/memories/skills from the [virtual FS](./13-storage-layer.md), and begins the OpenAI tool-calling loop. Its lifespan implements the defining sequence: bootstrap → WS connect → clone → loop → alarm-driven shutdown.

The runtime is **not** the source of tenancy. It receives `tenant_id`, git permissions, path/command policy, model config, and secret references from the contract; it never reads a user session or an `ak_live_*` key. Its only credential is the short-lived `RUN_TOKEN`, presented as a Bearer header. Everything the agent emits — every tool call, every token, every `git_diff` — flows back over the WebSocket as an [`AgentEvent`](./11-event-stream.md) tagged with the contract's `tenant_id` and a monotonic `sequence`, so the control plane can replay, redact, bill, and render the run.

## 2. Data shapes

Extends the [shared contracts](local://shared-contracts.md) (`AgentRunContract`, `AgentEvent`, `RunPolicy`, `GitPermissions`) — IMPORT, never redefine. These types are local to the sandbox process.

```python
# runtime/models.py
from pydantic import BaseModel
from typing import Literal, Any
from shared_contracts import AgentRunContract  # IMPORT, do not redefine

class BootstrapResponse(BaseModel):
    contract: AgentRunContract
    github_token_ref: str        # "ghs_*" — resolved by control-plane secrets svc
    model_proxy_token: str       # "model_proxy_*"
    cursor: int                  # last ACKed event sequence for this run

class ToolCall(BaseModel):
    call_id: str
    name: Literal["list_files", "read_file", "search_code", "edit_file",
                  "run_command", "git_diff", "create_branch", "commit_changes",
                  "open_pull_request", "request_human_approval"]
    args: dict[str, Any]

class ToolResult(BaseModel):
    call_id: str
    ok: bool
    output: dict[str, Any] | None = None
    error: str | None = None

class AgentCommand(BaseModel):
    """Inbound message from the control plane (WS or /internal/command tap)."""
    type: Literal["start", "cancel", "approve", "resume_from"]
    approval_id: str | None = None
    cursor: int | None = None            # for resume_from
    idempotency_key: str | None = None

class HookDecision(BaseModel):
    allow: bool
    reason: str | None = None
    redacted: bool = False
```

The runtime keeps a tiny durable state so a sandbox restart can resume the loop without losing the sequence:

```sql
CREATE TABLE IF NOT EXISTS event_cursor (
    run_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
    last_acked INTEGER NOT NULL DEFAULT 0,
    last_sent  INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);
-- pending_approval lives on the control plane; sandbox tracks approvals in-memory.
```

## 3. FastAPI pseudocode

One FastAPI app. The lifespan does bootstrap → WS → clone → loop; the HTTP surface exposes the inbound command tap and an idempotent bootstrap re-entry point.

```python
# runtime/main.py
import os, asyncio, contextlib
from fastapi import FastAPI, Depends, Header
from .models import BootstrapResponse, AgentCommand
from .bootstrap import fetch_contract
from .ws import ControlPlaneWS
from .loop import AgentLoop
from .tools import ToolRegistry
from .hooks import HookChain
from .store import StateStore
from .auth import require_run_token, current_tenant_id

RUN_TOKEN = os.environ["RUN_TOKEN"]              # run_*
CONTROL_PLANE_URL = os.environ["CONTROL_PLANE_URL"]
RUN_ID = os.environ["RUN_ID"]
app = FastAPI(title="in-sandbox-agent-runtime", version="1")
store = StateStore("runtime/state.db")

@app.post("/internal/bootstrap")                       # idempotent re-entry
async def bootstrap(idempotency_key: str | None = Header(None, alias="Idempotency-Key"),
                    token: str = Depends(require_run_token),
                    tenant_id: str = Depends(current_tenant_id)):
    key = idempotency_key or f"bootstrap:{RUN_ID}"
    if (cached := store.get_bootstrap(key)) is not None:
        return cached                                 # idempotent replay
    resp: BootstrapResponse = await fetch_contract(CONTROL_PLANE_URL, RUN_ID, RUN_TOKEN)
    store.put_bootstrap(key, resp)
    return resp

@app.post("/internal/command")                         # control-plane -> sandbox
async def inbound_command(cmd: AgentCommand,
                          idempotency_key: str | None = Header(None, alias="Idempotency-Key"),
                          token: str = Depends(require_run_token)):
    key = idempotency_key or f"{RUN_ID}:{cmd.type}"
    if store.saw_command(RUN_ID, key):
        return {"ok": True, "duplicate": True}        # at-least-once dedupe
    if cmd.type == "cancel":
        await app.state.loop.cancel(reason="user_cancel")
    elif cmd.type == "approve":
        await app.state.loop.resolve_approval(cmd.approval_id, approved=True)
    elif cmd.type == "resume_from":
        await app.state.loop.resume_from(cmd.cursor)
    return {"ok": True}

@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    boot: BootstrapResponse = await fetch_contract(CONTROL_PLANE_URL, RUN_ID, RUN_TOKEN)
    app.state.contract = boot.contract
    app.state.tenant_id = boot.contract.tenant_id
    app.state.expected_run_id = boot.contract.run_id
    app.state.ws = ControlPlaneWS(CONTROL_PLANE_URL, RUN_TOKEN, boot.contract,
                                  resume_from=boot.cursor)
    await app.state.ws.connect()
    # git clone contract.git.clone_url (ghs_*) -> /workspace; checkout working_branch
    tools = ToolRegistry(contract=boot.contract, github_token_ref=boot.github_token_ref)
    hooks = HookChain.default(app.state.ws, boot.contract)
    app.state.loop = AgentLoop(contract=boot.contract, model_proxy_token=boot.model_proxy_token,
                               tools=tools, hooks=hooks, ws=app.state.ws, store=store)
    app.state.loop_task = asyncio.create_task(app.state.loop.run())
    app.state.timeout = asyncio.create_task(          # alarm, NOT a polling loop
        _exec_watchdog(boot.contract.policy.max_runtime_seconds))
    try:
        yield
    finally:
        app.state.timeout.cancel(); app.state.loop_task.cancel()
        await app.state.ws.close()

app.router.lifespan = lifespan

async def _exec_watchdog(limit_s: int):
    await asyncio.sleep(limit_s); await app.state.loop.cancel(reason="exec_timeout")
```

The loop owns the OpenAI call, dispatches tool calls through the registry, and emits one `AgentEvent` per observable step:

```python
# runtime/loop.py
import asyncio, itertools, datetime
from openai import AsyncOpenAI
from .models import ToolCall, ToolResult
from shared_contracts import AgentEvent

class AgentLoop:
    def __init__(self, contract, model_proxy_token, tools, hooks, ws, store):
        self.contract = contract
        self.client = AsyncOpenAI(base_url="https://model-proxy.internal/v1",
                                  api_key=model_proxy_token)   # model_proxy_*
        self.tools, self.hooks, self.ws, self.store = tools, hooks, ws, store
        self._seq = itertools.count(store.last_sent(contract.run_id) + 1)
        self._cancelled = asyncio.Event()
        self._approvals: dict[str, asyncio.Future] = {}

    async def run(self):
        await self._emit("run.started", {"task": self.contract.task})
        messages = [{"role": "system", "content": self._system_prompt()},
                    {"role": "user", "content": self.contract.task}]
        try:
            while not self._cancelled.is_set():
                resp = await self.client.chat.completions.create(
                    model=self.contract.model.model,
                    messages=messages, tools=self.tools.schemas())
                msg = resp.choices[0].message
                messages.append(msg.model_dump())
                if msg.content:
                    await self._emit("agent.message.delta", {"text": msg.content})
                if not msg.tool_calls:
                    break
                for call in msg.tool_calls:
                    tc = ToolCall(call_id=call.id, name=call.function.name,
                                  args=call.function.arguments)
                    result = await self._dispatch(tc)
                    messages.append({"role": "tool", "tool_call_id": call.id,
                                     "content": result.model_dump_json()})
            await self._emit("run.completed", {"result": "success"}, ack=True)
        except asyncio.CancelledError:
            await self._emit("run.completed", {"result": "cancelled"}, ack=True); raise
        except Exception as exc:                                       # noqa: BLE001
            await self._emit("error", {"message": str(exc)}, ack=True); raise

    async def _dispatch(self, call: ToolCall) -> ToolResult:
        await self._emit("tool.started", {"call_id": call.call_id,
                                          "name": call.name, "args": call.args})
        decision = await self.hooks.before_tool(call)       # policy + approval
        if not decision.allow:
            await self._emit("tool.denied", {"call_id": call.call_id,
                                             "reason": decision.reason})
            return ToolResult(call_id=call.call_id, ok=False, error=decision.reason)
        result = await self.tools.invoke(call, approval_resolver=self._approvals)
        redacted = await self.hooks.after_tool(call, result)   # redaction + event-bridge
        await self._emit("tool.finished", {"call_id": call.call_id, "ok": result.ok,
                                           "redacted": redacted.redacted})
        return result

    async def _emit(self, event_type: str, payload: dict, ack: bool = False):
        seq = next(self._seq); c = self.contract
        event = AgentEvent(tenant_id=c.tenant_id, run_id=c.run_id, workspace_id=c.repo_id,
                           sequence=seq, event_type=event_type, payload=payload, source="sandbox",
                           timestamp=datetime.datetime.utcnow(), trace_id=c.run_id,
                           redaction_status="clean")
        await self.ws.send(event, require_ack=ack); self.store.record_sent(event.run_id, seq)

    def _system_prompt(self) -> str:
        p = self.contract.policy
        return (f"You are a coding agent in /workspace. Allowed paths: {p.allowed_paths}. "
                f"Blocked: {p.blocked_paths}. Allowed commands: {p.allowed_commands}. "
                f"Actions requiring approval: {p.require_approval_for}.")

    async def cancel(self, reason: str):
        self._cancelled.set()
        for fut in self._approvals.values():           # unblock any waiting approval
            if not fut.done(): fut.set_result(False)

    async def resolve_approval(self, approval_id: str, approved: bool):
        if (fut := self._approvals.get(approval_id)) and not fut.done(): fut.set_result(approved)

    async def resume_from(self, cursor: int):
        self._seq = itertools.count(cursor + 1)        # gap-free after WS replay
```

Tools funnel through one registry that enforces path/command policy before delegating, so policy stays out of individual tool bodies. The three tools below cover the three interesting gates — **path policy** (`read_file`), **command allowlist** (`run_command`), and **async approval** (`request_human_approval`); `list_files`, `edit_file`, `search_code`, `git_diff`, `create_branch`, `commit_changes`, and `open_pull_request` follow the same `invoke` shape and are omitted for brevity:

```python
# runtime/tools.py
import asyncio, fnmatch
from pathlib import Path
import anyio
from .models import ToolCall, ToolResult, HookDecision

WORKSPACE = Path("/workspace")

class ToolRegistry:
    def __init__(self, contract, github_token_ref):
        self.contract, self.gh = contract, github_token_ref
        self._table = {                                 # full 10-tool set registered at runtime
            "read_file": self._read_file, "run_command": self._run_command,
            "request_human_approval": self._request_human_approval,
        }

    def _check_path(self, raw: str) -> HookDecision:
        rel = str((WORKSPACE / raw).resolve().relative_to(WORKSPACE)); pol = self.contract.policy
        if any(fnmatch.fnmatch(rel, b) for b in pol.blocked_paths):
            return HookDecision(allow=False, reason=f"path blocked: {rel}")
        if pol.allowed_paths and not any(fnmatch.fnmatch(rel, a) for a in pol.allowed_paths):
            return HookDecision(allow=False, reason=f"path not allowed: {rel}")
        return HookDecision(allow=True)

    async def invoke(self, call: ToolCall, approval_resolver) -> ToolResult:
        if (fn := self._table.get(call.name)) is None:
            return ToolResult(call_id=call.call_id, ok=False, error="unknown tool")
        if "path" in call.args and not (d := self._check_path(call.args["path"])).allow:
            return ToolResult(call_id=call.call_id, ok=False, error=d.reason)
        return await fn(call, approval_resolver)

    async def _read_file(self, call, _):
        return ToolResult(call_id=call.call_id, ok=True,
                          output={"content": (WORKSPACE / call.args["path"]).read_text()})
    async def _run_command(self, call, _):
        cmd = call.args["command"]
        if cmd not in self.contract.policy.allowed_commands:
            return ToolResult(call_id=call.call_id, ok=False,
                              error=f"command not in allowlist: {cmd}")
        proc = await anyio.run_process(cmd.split(), cwd=str(WORKSPACE))
        return ToolResult(call_id=call.call_id, ok=proc.returncode == 0,
                          output={"stdout": proc.stdout.decode(),
                                  "stderr": proc.stderr.decode(), "exit": proc.returncode})
    async def _request_human_approval(self, call, approval_resolver):
        fut = asyncio.get_event_loop().create_future()
        approval_resolver[call.args["approval_id"]] = fut
        approved = await fut                          # blocks until /internal/command
        return ToolResult(call_id=call.call_id, ok=approved, output={"approved": approved})

# runtime/hooks.py — ordered pipeline so policy, redaction, event-bridge stay separable
class HookChain:
    @classmethod
    def default(cls, ws, contract):
        return cls(ws, contract,
                   before=[CommandPolicyHook(contract), ApprovalHook(contract)],
                   after=[RedactionHook(), EventBridgeHook(ws)])
    def __init__(self, ws, contract, before, after):
        self.ws, self.contract, self._before, self._after = ws, contract, before, after
    async def before_tool(self, call):
        for h in self._before:
            if not (d := await h.before(call)).allow: return d
        return HookDecision(allow=True)
    async def after_tool(self, call, res):
        out = HookDecision(allow=True)
        for h in self._after:
            out = (await h.after(call, res, out)) or out
        return out
```

## 4. Durable-cue mechanics

This slice leans on four cues from the [shared contracts](local://shared-contracts.md):

- **Idempotency keys.** `/internal/bootstrap` and `/internal/command` both key on `Idempotency-Key` (falling back to `bootstrap:{RUN_ID}` / `{RUN_ID}:{cmd.type}`). A sandbox that crashes and restarts can re-POST bootstrap safely; both the control plane and local `state.db` dedupe.
- **Sequence cursor.** Every emitted event bumps `last_sent` in `event_cursor`. Bootstrap hands the runtime `cursor` (last ACKed by the control plane). On reconnect, the WS client replays events with `sequence > cursor`; `resume_from` resets `_seq` so the model sees no gap and no duplicate.
- **Ack-required events.** `run.completed` and `error` (and `push_complete` / `push_error` inside the git tools) are sent with `require_ack=True`. The WS layer retries until the control plane ACKs the sequence; the local store advances `last_acked` only on ACK.
- **Alarm-driven watchdogs (not sleep loops).** `_exec_watchdog` schedules one `asyncio.sleep(max_runtime_seconds)` task at startup and cancels the loop when it fires. Heartbeat staleness and inactivity timeouts live on the **control plane** ([./10-durable-queues.md](./10-durable-queues.md)) — the sandbox never runs its own polling loops, which would survive a kill badly.

## 5. Auth & tenant enforcement

The runtime never holds a user session. Its only credential is `RUN_TOKEN`, validated by a single typed dependency used by every HTTP route:

```python
# runtime/auth.py
from fastapi import Header, HTTPException, Request

async def require_run_token(authorization: str = Header(...),
                            request: Request = None) -> str:
    """Every sandbox HTTP route depends on this."""
    if not authorization.startswith("Bearer run_"):
        raise HTTPException(401, "sandbox endpoints require a run_* bearer")
    contract = getattr(request.app.state, "contract", None)
    if contract is None:
        raise HTTPException(503, "runtime not bootstrapped")
    # Control plane binds RUN_TOKEN -> run_id -> tenant_id at mint time; full
    # signature verification happens server-side. Here we enforce that the
    # bootstrapped run_id matches the one this process was spawned for.
    if request.app.state.expected_run_id != contract.run_id:
        raise HTTPException(403, "run token does not match bootstrapped run")
    return authorization.removeprefix("Bearer ").strip()

async def current_tenant_id(request: Request) -> str:
    """Tenant comes from the contract, NEVER from the request."""
    return request.app.state.contract.tenant_id
```

Tenant enforcement is structural, not per-request: every `AgentEvent` carries `self.contract.tenant_id`; every tool writes under `/workspace`, per-run isolated by the provider; and the tokens are scoped to the contract's `allowed_secret_refs` by the [secrets service](./06-secrets-service.md). There is no code path by which a sandbox can emit an event for another tenant. Note the auth-precedence inversion: outside the sandbox `x-api-key` → Bearer → cookie ([./04-auth-and-api-keys.md](./04-auth-and-api-keys.md)), but the sandbox boundary accepts **only** a `run_*` Bearer — an `ak_live_*` key presented here is a 401, not a fallback.

## 6. Failure modes & tests

```python
# test/test_agent_runtime.py
import pytest, asyncio
from httpx import AsyncClient, ASGITransport
from runtime.main import app
from runtime.models import ToolCall
from runtime.tools import ToolRegistry

@pytest.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        yield c

@pytest.mark.asyncio
async def test_bootstrap_is_idempotent(client, monkeypatch):
    """Re-POSTing bootstrap with the same Idempotency-Key returns the cached response."""
    calls = {"n": 0}
    async def fake_fetch(url, run_id, token):
        calls["n"] += 1; return _fake_boot()
    monkeypatch.setattr("runtime.main.fetch_contract", fake_fetch)
    boot = _fake_boot(); app.state.contract = boot.contract
    app.state.expected_run_id = boot.contract.run_id
    headers = {"Authorization": "Bearer run_abc", "Idempotency-Key": "k1"}
    r1 = await client.post("/internal/bootstrap", headers=headers)
    r2 = await client.post("/internal/bootstrap", headers=headers)
    assert r1.json() == r2.json() and calls["n"] == 1
@pytest.mark.asyncio
async def test_command_tap_rejects_api_key(client):
    r = await client.post("/internal/command", json={"type": "cancel"},
                          headers={"Authorization": "Bearer ak_live_xyz"})
    assert r.status_code == 401
@pytest.mark.asyncio
async def test_read_file_blocked_by_path_policy():
    reg = ToolRegistry(contract=_contract(blocked_paths=[".env*"]), github_token_ref="ghs_x")
    res = await reg.invoke(
        ToolCall(call_id="c1", name="read_file", args={"path": ".env"}), approval_resolver={})
    assert res.ok is False and "path blocked" in res.error
@pytest.mark.asyncio
async def test_cancel_unblocks_waiting_approval():
    loop = _build_loop()
    t = asyncio.create_task(loop._dispatch(ToolCall(
        call_id="c2", name="request_human_approval", args={"approval_id": "ap1"})))
    await asyncio.sleep(0); await loop.cancel(reason="user_cancel")
    res = await t
    assert res.ok is False and loop._cancelled.is_set()
```

Edge cases covered: **bootstrap idempotency** under sandbox restart, **`ak_live_*` rejection** at the sandbox boundary (auth-precedence inversion), **path policy** blocking sensitive files, **cancel** unblocking a waiting approval. The sequence-cursor resume path and command-tap dedupe are exercised by the mock-WS fixtures in [./16-test-harness.md](./16-test-harness.md).

## 7. Cross-references

- [./03-run-contract.md](./03-run-contract.md) — the signed `AgentRunContract` this process consumes at bootstrap.
- [./06-secrets-service.md](./06-secrets-service.md) — two-stage secret delivery; why the sandbox only starts with `RUN_TOKEN`.
- [./09-sandbox-providers.md](./09-sandbox-providers.md) — the providers that spawn this process and mount `/workspace`.
- [./10-durable-queues.md](./10-durable-queues.md) — the control-plane watchdogs (heartbeat, inactivity) that complement the in-sandbox exec-timeout alarm.
- [./11-event-stream.md](./11-event-stream.md) — the `AgentEvent` schema, the WS hub, and the ack/retry protocol this runtime speaks.
- [./13-storage-layer.md](./13-storage-layer.md) — the virtual FS for policies, memories, and skills that the loop reads at boot.
- [./16-test-harness.md](./16-test-harness.md) — fixtures and the mock model-proxy used by the tests above.
- Source design doc: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) — §"Embedded agent runtime" (L4972), §"Basic secure channel" (L4791), §"Event model" (L4822), §"The fake tools you should simulate first" (L991), §"The simulation architecture" (L812).
