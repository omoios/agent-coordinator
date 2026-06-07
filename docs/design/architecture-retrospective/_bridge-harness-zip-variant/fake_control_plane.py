"""
Fake control plane: a real WebSocket server that plays the Durable Object's
side of the bridge protocol. Lets you run the REAL `bridge.py` against it with
no Cloudflare and no Modal.

It mirrors the DO's handshake exactly:
  - route is /api/sessions/{id}/ws?type=sandbox   (DEVIATIONS #1)
  - auth = SHA-256(token) compared to the stored hash  (session-do auth check)
  - can reject at the HTTP handshake with 401/410 so the bridge's
    SessionTerminatedError / fatal-error path is exercised correctly (a post-
    upgrade close would be seen as a transient ConnectionClosed instead).

Targets websockets >= 13 (the new asyncio API, same major the bridge uses).
If you are on an older websockets, adjust `_process_request`'s signature.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import http
import json
import socket
from collections.abc import Awaitable, Callable
from typing import Any

from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed


def get_free_port() -> int:
    """Grab an ephemeral port for the test server."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class CPSession:
    """The control-plane side of one bridge connection. Handed to a scenario."""

    def __init__(self, ws: ServerConnection, cp: "FakeControlPlane") -> None:
        self.ws = ws
        self.cp = cp
        self.received: list[dict[str, Any]] = []

    async def send(self, command: dict[str, Any]) -> None:
        await self.ws.send(json.dumps(command))

    async def recv(self) -> dict[str, Any]:
        raw = await self.ws.recv()
        event = json.loads(raw)
        self.received.append(event)
        self.cp.all_received.append(event)
        return event

    async def expect(self, event_type: str, timeout: float = 10.0) -> dict[str, Any]:
        """Read until an event of `event_type` arrives (buffering others)."""
        async with asyncio.timeout(timeout):
            while True:
                event = await self.recv()
                if event.get("type") == event_type:
                    return event

    async def drop(self, code: int = 1011) -> None:
        """Abnormally close the socket (transient failure → bridge reconnects)."""
        await self.ws.close(code=code, reason="fake-cp-drop")


# A scenario receives a connected session and drives the conversation.
Scenario = Callable[[CPSession], Awaitable[None]]


class FakeControlPlane:
    def __init__(
        self,
        *,
        auth_token: str,
        scenario: Scenario,
        host: str = "127.0.0.1",
        port: int | None = None,
        reject_status: int | None = None,
    ) -> None:
        self.host = host
        self.port = port or get_free_port()
        self.scenario = scenario
        self.reject_status = reject_status
        self._expected_hash = hashlib.sha256(auth_token.encode()).hexdigest()
        self._server: Any = None
        self.connection_count = 0
        self.all_received: list[dict[str, Any]] = []
        self.scenario_error: BaseException | None = None

    @property
    def http_url(self) -> str:
        """What you pass to the bridge as --control-plane."""
        return f"http://{self.host}:{self.port}"

    def _process_request(self, connection: ServerConnection, request: Any) -> Any:
        """Handshake gate — mirrors the DO's auth/routing checks."""
        if not request.path.startswith("/api/sessions/"):
            return connection.respond(http.HTTPStatus.NOT_FOUND, "no such route\n")
        if "type=sandbox" not in request.path:
            return connection.respond(http.HTTPStatus.BAD_REQUEST, "missing type=sandbox\n")
        if self.reject_status is not None:
            return connection.respond(http.HTTPStatus(self.reject_status), "rejected\n")
        auth = request.headers.get("Authorization", "")
        token = auth[7:] if auth.startswith("Bearer ") else ""
        if hashlib.sha256(token.encode()).hexdigest() != self._expected_hash:
            return connection.respond(http.HTTPStatus.UNAUTHORIZED, "bad token\n")
        return None  # accept the upgrade

    async def _handler(self, connection: ServerConnection) -> None:
        self.connection_count += 1
        session = CPSession(connection, self)
        try:
            await self.scenario(session)
        except (ConnectionClosed, asyncio.CancelledError):
            pass
        except BaseException as exc:  # surface scenario assertion failures to the test
            self.scenario_error = exc

    async def __aenter__(self) -> "FakeControlPlane":
        self._server = await serve(
            self._handler, self.host, self.port, process_request=self._process_request
        )
        return self

    async def __aexit__(self, *exc: Any) -> None:
        self._server.close()
        with contextlib.suppress(Exception):
            await self._server.wait_closed()

    def raise_scenario_error(self) -> None:
        """Re-raise any assertion that failed inside the scenario coroutine."""
        if self.scenario_error is not None:
            raise self.scenario_error
