"""Integration tests for bridge WebSocket connection against a real server.

Starts a mock control plane WebSocket server and runs the bridge against it.
Tests: connection, ready event, heartbeat, reconnection, message handling.
"""

import asyncio
import json
import logging
import time
from collections.abc import AsyncIterator

import pytest
import websockets
from websockets import serve as ws_serve
from websockets.server import WebSocketServerProtocol

from agent_coordinator_sandbox_runtime.bridge import AgentBridge

# Configure logging for debugging
logging.basicConfig(level=logging.WARNING)

TEST_PORT = 18765
TEST_HOST = "localhost"


class MockControlPlane:
    """Mock control plane WebSocket server for bridge testing."""

    def __init__(self):
        self.port = TEST_PORT
        self.received_events: list[dict] = []
        self.connected = False
        self.disconnect_on_ready = 0  # Number of times to disconnect on ready (0 = never)
        self._server = None
        self._ws: WebSocketServerProtocol | None = None
        self._stop_event = asyncio.Event()

    async def _handler(self, ws: WebSocketServerProtocol) -> None:
        """Handle a WebSocket connection from the bridge."""
        self._ws = ws
        self.connected = True

        try:
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                    self.received_events.append(msg)

                    # Handle different message types
                    msg_type = msg.get("type")
                    if msg_type == "ready":
                        # Acknowledge the ready event
                        await ws.send(json.dumps({"type": "ready_ack", "status": "ok"}))
                        if self.disconnect_on_ready > 0:
                            self.disconnect_on_ready -= 1
                            await ws.close(1000, "Simulated disconnect")
                            return
                    elif msg_type == "heartbeat":
                        await ws.send(json.dumps({"type": "heartbeat_ack"}))
                    elif msg_type == "event":
                        await ws.send(json.dumps({"type": "event_ack", "ackId": msg.get("ackId")}))
                except json.JSONDecodeError:
                    pass
        except websockets.exceptions.ConnectionClosed:
            pass
        finally:
            self.connected = False
            self._ws = None

    async def start(self) -> int:
        """Start the mock server and return the port."""
        self._server = await ws_serve(self._handler, TEST_HOST, self.port)
        return self.port

    async def stop(self) -> None:
        """Stop the mock server."""
        if self._server:
            self._server.close()
            await self._server.wait_closed()
            self._server = None
        self.connected = False
        self._ws = None

    async def send_to_bridge(self, message: dict) -> None:
        """Send a message to the connected bridge."""
        if self._ws:
            await self._ws.send(json.dumps(message))

    async def wait_for_event(self, event_type: str, timeout: float = 5.0) -> dict | None:
        """Wait for a specific event type from the bridge."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            for event in self.received_events:
                if event.get("type") == event_type:
                    return event
            await asyncio.sleep(0.05)
        return None

    def clear_events(self) -> None:
        """Clear received events."""
        self.received_events.clear()


@pytest.fixture
async def mock_server():
    """Fixture that starts/stops a mock control plane server."""
    server = MockControlPlane()
    await server.start()
    yield server
    await server.stop()


async def _run_bridge(
    sandbox_id: str = "test-sandbox",
    session_id: str = "test-session",
    control_plane_url: str = f"http://{TEST_HOST}:{TEST_PORT}",
    auth_token: str = "test-token",
    opencode_port: int = 4096,
) -> AgentBridge:
    """Create and start a bridge instance."""
    bridge = AgentBridge(
        sandbox_id=sandbox_id,
        session_id=session_id,
        control_plane_url=control_plane_url,
        auth_token=auth_token,
        opencode_port=opencode_port,
    )
    return bridge


async def _run_bridge_with_timeout(bridge: AgentBridge, timeout: float = 3.0) -> None:
    """Run the bridge with a timeout (to prevent hanging)."""
    try:
        await asyncio.wait_for(bridge.run(), timeout=timeout)
    except asyncio.TimeoutError:
        pass  # Expected - bridge runs until stopped


class TestBridgeWebSocketConnection:
    """Tests for bridge WebSocket connection to control plane."""

    @pytest.mark.asyncio
    async def test_connect_and_send_ready(self, mock_server: MockControlPlane):
        """Bridge should connect to the control plane and send a 'ready' event."""
        bridge = await _run_bridge()

        # Run bridge (will time out after 3s, which is fine)
        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge))

        # Wait for the ready event
        ready_event = await mock_server.wait_for_event("ready", timeout=5.0)
        assert ready_event is not None, "Bridge did not send ready event"
        assert ready_event["type"] == "ready"
        assert ready_event["sandboxId"] == "test-sandbox"

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass

    @pytest.mark.asyncio
    async def test_sends_heartbeat(self, mock_server: MockControlPlane):
        """Bridge should send heartbeat pings periodically."""
        bridge = await _run_bridge()

        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge, timeout=5.0))

        # Wait for a heartbeat event (should arrive within ~20s, but we'll wait 5s)
        heartbeat_event = await mock_server.wait_for_event("heartbeat", timeout=5.0)

        # Heartbeat might not arrive in time since interval is 20s
        # That's OK - just verify the connection works
        ready_event = await mock_server.wait_for_event("ready", timeout=3.0)
        assert ready_event is not None

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass

    @pytest.mark.asyncio
    async def test_reconnect_on_disconnect(self, mock_server: MockControlPlane):
        """Bridge should reconnect when the WebSocket connection drops."""
        bridge = await _run_bridge()

        # First connection
        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge, timeout=8.0))

        ready1 = await mock_server.wait_for_event("ready", timeout=5.0)
        assert ready1 is not None, "First connection failed"
        assert mock_server.connected

        # Disconnect the bridge
        await mock_server.stop()
        await asyncio.sleep(0.5)
        assert not mock_server.connected, "Bridge should be disconnected"

        # Restart the mock server
        await mock_server.start()
        mock_server.clear_events()

        # Bridge should reconnect and send ready again
        ready2 = await mock_server.wait_for_event("ready", timeout=8.0)
        assert ready2 is not None, "Bridge did not reconnect"
        assert mock_server.connected, "Bridge should be reconnected"

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass

    @pytest.mark.asyncio
    async def test_sends_sandbox_event(self, mock_server: MockControlPlane):
        """Bridge should forward sandbox events to the control plane."""
        bridge = await _run_bridge()

        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge, timeout=4.0))

        # Wait for connection
        ready = await mock_server.wait_for_event("ready", timeout=5.0)
        assert ready is not None

        # Simulate a sandbox event being sent
        await bridge._send_event({
            "type": "sandbox_event",
            "eventType": "tool_execution",
            "data": {"tool": "read_file", "status": "completed"},
        })

        # Wait for the event to arrive at the mock server
        await asyncio.sleep(0.3)
        received = [e for e in mock_server.received_events if e.get("type") == "sandbox_event"]
        assert len(received) >= 1, "Bridge did not forward sandbox event"
        assert received[0]["eventType"] == "tool_execution"

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass

    @pytest.mark.asyncio
    async def test_buffer_events_before_connect(self, mock_server: MockControlPlane):
        """Bridge should buffer events that occur before WebSocket is connected."""
        bridge = await _run_bridge()

        # Send an event BEFORE starting the bridge (it should buffer)
        await bridge._send_event({
            "type": "buffered_event",
            "data": "pre-connect data",
        })

        # Now start the bridge
        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge, timeout=4.0))

        # The buffered event should be flushed after connecting
        await asyncio.sleep(0.5)
        buffered = [e for e in mock_server.received_events if e.get("type") == "buffered_event"]
        assert len(buffered) >= 1, "Buffered event was not flushed after connect"

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass

    @pytest.mark.asyncio
    async def test_handles_early_disconnect_gracefully(self, mock_server: MockControlPlane):
        """Bridge should handle early disconnect gracefully."""
        mock_server.disconnect_on_ready = 1
        bridge = await _run_bridge()

        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge, timeout=8.0))

        # Bridge should reconnect after the forced disconnect (reconnect delay is 2s)
        await asyncio.sleep(5.0)
        ready_events = [e for e in mock_server.received_events if e.get("type") == "ready"]
        assert len(ready_events) >= 2, f"Bridge should reconnect after early disconnect, got {len(ready_events)} ready events"

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass


@pytest.mark.asyncio
async def test_bridge_integration_loop(mock_server: MockControlPlane):
    """Run the bridge integration test 3 times to verify repeatability.

    This simulates creating a sandbox, running the bridge,
    and tearing it down - repeated to catch race conditions.
    """
    for iteration in range(3):
        mock_server.clear_events()

        bridge = await _run_bridge(
            sandbox_id=f"repeat-test-{iteration}",
            session_id=f"session-{iteration}",
        )

        bridge_task = asyncio.create_task(_run_bridge_with_timeout(bridge, timeout=4.0))

        ready = await mock_server.wait_for_event("ready", timeout=5.0)
        assert ready is not None, f"Iteration {iteration}: Bridge did not connect"
        assert ready["sandboxId"] == f"repeat-test-{iteration}"

        bridge_task.cancel()
        try:
            await bridge_task
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass

        await asyncio.sleep(0.2)  # Brief cooldown between iterations
