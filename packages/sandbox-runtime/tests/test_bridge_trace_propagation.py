"""
Whole-stack tracing: the bridge binds the spawn TRACE_ID to its logger and
re-emits it on the control-plane WebSocket handshake as X-Trace-ID, so the DO
(and Cloudflare logs) can correlate the sandbox with the request that spawned it.
"""

from unittest.mock import patch

import pytest

from agent_coordinator_sandbox_runtime.bridge import AgentBridge


def _make_bridge(trace_id: str = "") -> AgentBridge:
    return AgentBridge(
        sandbox_id="sb-1",
        session_id="sess-1",
        control_plane_url="http://localhost:8787",
        auth_token="tok",
        trace_id=trace_id,
    )


def test_trace_id_bound_to_logger_when_set():
    bridge = _make_bridge("trace-123")
    assert bridge.trace_id == "trace-123"
    assert bridge.log._context.get("trace_id") == "trace-123"


def test_trace_id_absent_from_logger_when_unset():
    bridge = _make_bridge("")
    assert bridge.trace_id == ""
    assert "trace_id" not in bridge.log._context


class _StopConnect:
    """Async context manager whose entry aborts the connect loop after capture."""

    async def __aenter__(self):
        raise RuntimeError("stop-after-capture")

    async def __aexit__(self, *_args):
        return False


@pytest.mark.asyncio
async def test_handshake_includes_x_trace_id_when_set():
    bridge = _make_bridge("trace-xyz")
    captured: dict = {}

    def fake_connect(url, additional_headers=None, **_kw):
        captured["url"] = url
        captured["headers"] = additional_headers
        return _StopConnect()

    with patch(
        "agent_coordinator_sandbox_runtime.bridge.websockets.connect", fake_connect
    ):
        with pytest.raises(RuntimeError, match="stop-after-capture"):
            await bridge._connect_and_run()

    assert captured["headers"]["X-Trace-ID"] == "trace-xyz"
    assert captured["headers"]["X-Sandbox-ID"] == "sb-1"
    assert "type=sandbox" in captured["url"]


@pytest.mark.asyncio
async def test_handshake_omits_x_trace_id_when_unset():
    bridge = _make_bridge("")
    captured: dict = {}

    def fake_connect(url, additional_headers=None, **_kw):
        captured["headers"] = additional_headers
        return _StopConnect()

    with patch(
        "agent_coordinator_sandbox_runtime.bridge.websockets.connect", fake_connect
    ):
        with pytest.raises(RuntimeError):
            await bridge._connect_and_run()

    assert "X-Trace-ID" not in captured["headers"]
    assert captured["headers"]["X-Sandbox-ID"] == "sb-1"
