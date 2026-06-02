"""Unit tests for the bridge ``smoke_test`` command handler.

The handler runs a fixed prompt through OpenCode and emits a ``smoke_test``
event the control plane awaits (matched by requestId). These tests mock the
OpenCode stream + outbound send so no live OpenCode is required.
"""

import asyncio

import pytest

from agent_coordinator_sandbox_runtime.bridge import AgentBridge


@pytest.fixture
def bridge() -> AgentBridge:
    b = AgentBridge(
        sandbox_id="test-sandbox",
        session_id="test-session",
        control_plane_url="http://localhost:8787",
        auth_token="test-token",
    )
    b.opencode_session_id = "oc-session-123"
    return b


def _run_smoke(bridge, monkeypatch, stream_events, cmd):
    sent: list[dict] = []

    async def fake_send(event):
        sent.append(event)

    async def fake_stream(*_args, **_kwargs):
        for e in stream_events:
            yield e

    monkeypatch.setattr(bridge, "_send_event", fake_send)
    monkeypatch.setattr(bridge, "_stream_opencode_response_sse", fake_stream)
    asyncio.run(bridge._handle_smoke_test(cmd))
    return [e for e in sent if e.get("type") == "smoke_test"]


def test_smoke_test_success(bridge, monkeypatch):
    results = _run_smoke(
        bridge,
        monkeypatch,
        [{"type": "token", "content": "OK"}],
        {"requestId": "r1", "model": "zai-coding-plan/glm-5.1"},
    )
    assert len(results) == 1
    assert results[0]["requestId"] == "r1"
    assert results[0]["success"] is True
    assert results[0]["response_snippet"] == "OK"


def test_smoke_test_provider_auth_failure(bridge, monkeypatch):
    results = _run_smoke(
        bridge,
        monkeypatch,
        [{"type": "error", "error": "401 Unauthorized: invalid_api_key"}],
        {"requestId": "r2", "model": "zai-coding-plan/glm-5.1"},
    )
    assert len(results) == 1
    assert results[0]["success"] is False
    assert results[0]["error_class"] in ("provider_auth_failure", "provider_error")


def test_smoke_test_reports_request_id_on_bridge_error(bridge, monkeypatch):
    async def boom(*_a, **_k):
        raise RuntimeError("opencode down")
        yield  # pragma: no cover - marks this an async generator

    sent: list[dict] = []

    async def fake_send(event):
        sent.append(event)

    monkeypatch.setattr(bridge, "_send_event", fake_send)
    monkeypatch.setattr(bridge, "_stream_opencode_response_sse", boom)
    asyncio.run(
        bridge._handle_smoke_test({"requestId": "r3", "model": "x/y"})
    )
    smoke = [e for e in sent if e.get("type") == "smoke_test"]
    assert smoke and smoke[0]["success"] is False
    assert smoke[0]["requestId"] == "r3"
    assert smoke[0]["error_class"] == "bridge_error"
