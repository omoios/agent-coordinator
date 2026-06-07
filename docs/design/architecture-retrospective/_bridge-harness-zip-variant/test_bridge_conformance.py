"""
Bridge conformance tests.

Two layers:

1. CONTRACT (no I/O) — pin the bridge's serialization, ackId, buffer eviction,
   SSE-part transform, and critical-event set against protocol.py. These catch
   drift between the Python bridge and the contract the TS DO also tests against.

2. END-TO-END (in-process) — run the REAL AgentBridge against the fake control
   plane (real WS) + mock OpenCode (pytest-httpx). No Modal, no Cloudflare, no
   OpenCode binary. Proves the full prompt → stream → execution_complete loop,
   the ACK choreography across a reconnect, and the fatal-handshake exit.

Place this dir at packages/sandbox-runtime/tests/harness/ (no __init__.py, so
pytest puts it on sys.path and the sibling imports below resolve). Run:

    cd packages/sandbox-runtime
    pytest tests/harness -v
"""

from __future__ import annotations

import asyncio

import pytest

from agent_coordinator_sandbox_runtime.bridge import AgentBridge

from protocol import BRIDGE_EVENTS, CRITICAL_EVENTS, ack_id
from fake_control_plane import FakeControlPlane
from mock_opencode import mock_opencode

TOKEN = "test-sandbox-token"


def make_bridge(control_plane_url: str, tmp_path, **kw) -> AgentBridge:
    b = AgentBridge(
        sandbox_id="sbx-test",
        session_id="sess-test",
        control_plane_url=control_plane_url,
        auth_token=TOKEN,
        opencode_port=4096,
        **kw,
    )
    # Isolate the OpenCode-session-id file so prior runs can't leak in.
    b.session_id_file = tmp_path / "opencode-session-id"
    # Make reconnects fast for tests (instance attrs shadow the class constants).
    b.RECONNECT_BACKOFF_BASE = 1.0
    b.RECONNECT_MAX_DELAY = 1.0
    return b


# ===========================================================================
# Layer 1 — contract pins (pure, fast, no I/O)
# ===========================================================================

def test_critical_event_set_matches_contract():
    # The single highest-value drift guard: if someone adds/removes a critical
    # event in the bridge without updating the contract (and the DO), fail here.
    assert AgentBridge.CRITICAL_EVENT_TYPES == CRITICAL_EVENTS


def test_ack_id_deterministic_with_message_id():
    ev = {"type": "execution_complete", "messageId": "m1"}
    assert AgentBridge._make_ack_id(ev) == "execution_complete:m1"
    assert AgentBridge._make_ack_id(ev) == ack_id(ev)  # bridge matches contract


def test_ack_id_random_without_message_id():
    ev = {"type": "snapshot_ready"}
    a, b = AgentBridge._make_ack_id(ev), AgentBridge._make_ack_id(ev)
    assert a.startswith("snapshot_ready:") and b.startswith("snapshot_ready:")
    assert a != b  # random suffix


def test_buffer_evicts_non_critical_before_critical(tmp_path):
    b = make_bridge("http://127.0.0.1:1", tmp_path)
    b.MAX_EVENT_BUFFER_SIZE = 3
    b._buffer_event({"type": "execution_complete", "ackId": "execution_complete:m1"})
    b._buffer_event({"type": "token", "content": "a"})
    b._buffer_event({"type": "token", "content": "b"})
    assert len(b._event_buffer) == 3
    # Overflow: a non-critical must be dropped, the critical retained.
    b._buffer_event({"type": "token", "content": "c"})
    assert len(b._event_buffer) == 3
    types = [e["type"] for e in b._event_buffer]
    assert "execution_complete" in types
    assert types.count("token") == 2


def test_transform_text_part(tmp_path):
    b = make_bridge("http://127.0.0.1:1", tmp_path)
    ev = b._transform_part_to_event({"type": "text", "text": "hi"}, "cp-1")
    assert ev == {"type": "token", "content": "hi", "messageId": "cp-1"}
    assert set(BRIDGE_EVENTS["token"]).issubset(ev)


def test_transform_tool_part(tmp_path):
    b = make_bridge("http://127.0.0.1:1", tmp_path)
    part = {"type": "tool", "tool": "bash", "callID": "c1",
            "state": {"status": "completed", "input": {"cmd": "ls"}, "output": "ok"}}
    ev = b._transform_part_to_event(part, "cp-1")
    assert ev["type"] == "tool_call" and ev["tool"] == "bash"
    assert ev["callId"] == "c1" and ev["args"] == {"cmd": "ls"}
    assert set(BRIDGE_EVENTS["tool_call"]).issubset(ev)


def test_transform_step_finish_part(tmp_path):
    b = make_bridge("http://127.0.0.1:1", tmp_path)
    part = {"type": "step-finish", "cost": 0.01, "tokens": {"input": 1}, "reason": "stop"}
    ev = b._transform_part_to_event(part, "cp-1")
    assert ev["type"] == "step_finish"
    assert set(BRIDGE_EVENTS["step_finish"]).issubset(ev)


def test_prompt_body_anthropic_adaptive_thinking(tmp_path):
    b = make_bridge("http://127.0.0.1:1", tmp_path)
    body = b._build_prompt_request_body("hi", "anthropic/claude-sonnet-4-6",
                                        "msg_x", "high")
    opts = body["model"]["options"]
    assert opts["thinking"] == {"type": "adaptive"}
    assert opts["outputConfig"] == {"effort": "high"}


def test_prompt_body_openai_reasoning(tmp_path):
    b = make_bridge("http://127.0.0.1:1", tmp_path)
    body = b._build_prompt_request_body("hi", "openai/gpt-5.4", "msg_x", "high")
    assert body["model"]["options"]["reasoningEffort"] == "high"


# ===========================================================================
# Layer 2 — end-to-end against the fakes
# ===========================================================================

@pytest.mark.httpx_mock(
    assert_all_requests_were_expected=False,
    assert_all_responses_were_requested=False,
)
async def test_happy_path_prompt_to_execution_complete(httpx_mock, tmp_path):
    mock_opencode(httpx_mock, text="Hello world")
    prompt = {"type": "prompt", "messageId": "cp-msg-1", "content": "hi",
              "model": "anthropic/claude-sonnet-4-6",
              "author": {"scmName": "Test", "scmEmail": "t@example.com"}}

    async def scenario(s):
        await s.expect("ready")
        await s.send(prompt)
        ec = await s.expect("execution_complete")
        assert ec["success"] is True
        assert ec["messageId"] == "cp-msg-1"
        assert ec["ackId"] == "execution_complete:cp-msg-1"  # deterministic
        await s.send({"type": "ack", "ackId": ec["ackId"]})
        await asyncio.sleep(0.2)            # let the bridge process the ack
        await s.send({"type": "shutdown"})
        await asyncio.sleep(0.2)            # let the bridge set shutdown_event

    async with FakeControlPlane(auth_token=TOKEN, scenario=scenario) as cp:
        bridge = make_bridge(cp.http_url, tmp_path)
        await asyncio.wait_for(bridge.run(), timeout=15)
        cp.raise_scenario_error()

    # A token carrying the streamed text and a step_finish both reached the CP.
    types = {e["type"] for e in cp.all_received}
    assert {"token", "step_finish", "execution_complete"} <= types
    assert any(e.get("content") == "Hello world"
               for e in cp.all_received if e["type"] == "token")
    # The ack was consumed — nothing left pending.
    assert bridge._pending_acks == {}


@pytest.mark.httpx_mock(
    assert_all_requests_were_expected=False,
    assert_all_responses_were_requested=False,
)
async def test_critical_event_replayed_after_reconnect(httpx_mock, tmp_path):
    """execution_complete is unacked, the WS drops, and the bridge MUST re-send
    the same ackId on the next connection. This is the at-least-once guarantee
    that keeps the DO and sandbox in sync across a flaky link."""
    mock_opencode(httpx_mock, text="Hi")
    prompt = {"type": "prompt", "messageId": "cp-msg-9", "content": "hi"}
    captured: dict[str, str] = {}

    async def scenario(s):
        if s.cp.connection_count == 1:
            await s.expect("ready")
            await s.send(prompt)
            ec = await s.expect("execution_complete")
            captured["ackId"] = ec["ackId"]
            await s.drop()                  # close WITHOUT acking
        else:
            await s.expect("ready")
            replayed = await s.expect("execution_complete")
            assert replayed["ackId"] == captured["ackId"]  # same event, resent
            await s.send({"type": "ack", "ackId": replayed["ackId"]})
            await asyncio.sleep(0.2)
            await s.send({"type": "shutdown"})
            await asyncio.sleep(0.2)

    async with FakeControlPlane(auth_token=TOKEN, scenario=scenario) as cp:
        bridge = make_bridge(cp.http_url, tmp_path)
        await asyncio.wait_for(bridge.run(), timeout=20)
        cp.raise_scenario_error()

    assert cp.connection_count >= 2
    assert bridge._pending_acks == {}


@pytest.mark.httpx_mock(
    assert_all_requests_were_expected=False,
    assert_all_responses_were_requested=False,
)
async def test_fatal_handshake_410_exits_without_retry(httpx_mock, tmp_path):
    """HTTP 410 at the handshake = session terminated. The bridge must exit
    cleanly (returncode 0 path) rather than retry-storm — this is what lets the
    supervisor shut the sandbox down instead of looping forever."""
    mock_opencode(httpx_mock)

    async def scenario(s):  # never reached — handshake is rejected
        await s.expect("ready")

    async with FakeControlPlane(
        auth_token=TOKEN, scenario=scenario, reject_status=410
    ) as cp:
        bridge = make_bridge(cp.http_url, tmp_path)
        await asyncio.wait_for(bridge.run(), timeout=10)  # returns, no retry storm
        assert cp.connection_count == 0
        assert bridge.shutdown_event.is_set()


@pytest.mark.httpx_mock(
    assert_all_requests_were_expected=False,
    assert_all_responses_were_requested=False,
)
async def test_bad_token_rejected_at_handshake(httpx_mock, tmp_path):
    mock_opencode(httpx_mock)

    async def scenario(s):
        await s.expect("ready")

    async with FakeControlPlane(auth_token="the-real-token", scenario=scenario) as cp:
        bridge = make_bridge(cp.http_url, tmp_path)
        bridge.auth_token = "WRONG-token"     # hash won't match the DO's
        await asyncio.wait_for(bridge.run(), timeout=10)
        assert cp.connection_count == 0
        assert bridge.shutdown_event.is_set()
