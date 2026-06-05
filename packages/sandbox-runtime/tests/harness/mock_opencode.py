"""
Mock OpenCode: registers the four HTTP/SSE endpoints the bridge calls, using
pytest-httpx. No OpenCode binary, no Modal — the bridge's real
`_stream_opencode_response_sse` logic runs against a scripted stream.

This also documents the OpenCode SSE contract you are pinned to (1.14.35). If a
future OpenCode bump changes the part/event shapes, THIS file is where you make
the bridge fail loudly in CI instead of silently in production.

The tricky bit is correlation: the bridge generates an ascending `messageID`,
sends it in the prompt body, and only accepts assistant messages whose
`parentID` equals it. The bridge opens GET /event, THEN POSTs the prompt, THEN
iterates the stream — so the prompt callback captures the messageID before the
stream body is built. The reflecting stream reads it at iteration time.

Requires `pytest-httpx>=0.34.0` in dev deps (modal-infra already has it; add it
to sandbox-runtime).
"""

from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any

import httpx

if TYPE_CHECKING:
    from collections.abc import AsyncIterator

ASSISTANT_MSG_ID = "msg_assistant_1"
TEXT_PART_ID = "prt_text_1"


def _sse(event: dict[str, Any]) -> bytes:
    return f"data: {json.dumps(event)}\n\n".encode()


def _build_sse_sequence(state: dict[str, Any]) -> list[bytes]:
    """A normal text-completion turn. `state['user_msg_id']` is set by the
    prompt callback (which runs before this is iterated)."""
    user_id = state["user_msg_id"]
    sid = state["session_id"]
    text = state["text"]
    if state["mode"] == "error":
        return [
            _sse({"type": "server.connected"}),
            _sse({"type": "session.error",
                  "properties": {"sessionID": sid, "error": {"data": {"message": "boom"}}}}),
        ]
    return [
        _sse({"type": "server.connected"}),
        # 1. Authorize our assistant message (parentID == the id we generated).
        _sse({"type": "message.updated", "properties": {"info": {
            "id": ASSISTANT_MSG_ID, "sessionID": sid, "parentID": user_id,
            "role": "assistant", "finish": ""}}}),
        # 2. Declare the text part so the following delta is classified as text.
        _sse({"type": "message.part.updated", "properties": {"part": {
            "type": "text", "id": TEXT_PART_ID, "text": "",
            "messageID": ASSISTANT_MSG_ID, "sessionID": sid}}}),
        # 3. Stream the content.
        _sse({"type": "message.part.delta", "properties": {"delta": text}}),
        # 4. A step-finish part (exercises the step_finish wire event + cost).
        _sse({"type": "message.part.updated", "properties": {"part": {
            "type": "step-finish", "id": "prt_step_1", "messageID": ASSISTANT_MSG_ID,
            "sessionID": sid, "cost": 0.0012,
            "tokens": {"input": 10, "output": 5}, "reason": "stop"}}}),
        # 5. Idle terminates the stream (triggers final-state reconcile + return).
        _sse({"type": "session.idle", "properties": {"sessionID": sid}}),
    ]


class _ReflectingSSEStream(httpx.AsyncByteStream):
    """Lazily yields the SSE bytes; reads the captured messageID at iter time."""

    def __init__(self, state: dict[str, Any]) -> None:
        self._state = state

    async def __aiter__(self) -> AsyncIterator[bytes]:
        for chunk in _build_sse_sequence(self._state):
            yield chunk

    async def aclose(self) -> None:  # pragma: no cover - nothing to release
        return None


def mock_opencode(
    httpx_mock: Any,
    *,
    port: int = 4096,
    session_id: str = "ses_mock",
    text: str = "Hello world",
    mode: str = "text",  # "text" | "error"
) -> dict[str, Any]:
    """Register OpenCode endpoint mocks. Returns shared `state` for assertions."""
    base = rf"http://localhost:{port}"
    state: dict[str, Any] = {"session_id": session_id, "text": text,
                             "mode": mode, "user_msg_id": None}

    # POST /session  →  {"id": ...}
    httpx_mock.add_response(
        method="POST", url=re.compile(rf"{base}/session$"),
        json={"id": session_id},
    )

    # POST /session/{id}/prompt_async  →  capture the generated messageID.
    def _prompt_callback(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode())
        state["user_msg_id"] = body.get("messageID")
        return httpx.Response(200, json={"ok": True})

    httpx_mock.add_callback(
        _prompt_callback, method="POST", url=re.compile(r".*/prompt_async$"),
    )

    # GET /event  →  the scripted SSE stream (reflects the captured messageID).
    httpx_mock.add_response(
        method="GET", url=re.compile(rf"{base}/event$"),
        stream=_ReflectingSSEStream(state),
        headers={"content-type": "text/event-stream"},
    )

    # GET /session/{id}/message  →  final-state reconcile after session.idle.
    def _message_callback(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[{
            "info": {"id": ASSISTANT_MSG_ID, "role": "assistant",
                     "parentID": state["user_msg_id"], "sessionID": session_id},
            "parts": [{"type": "text", "id": TEXT_PART_ID, "text": text}],
        }])

    httpx_mock.add_callback(
        _message_callback, method="GET",
        url=re.compile(rf"{base}/session/{session_id}/message$"),
    )

    # Catch-all (e.g. /abort on timeout paths). Registered LAST so the specific
    # matchers above win; reusable so stray calls never blow up the test.
    httpx_mock.add_response(is_reusable=True, json={"ok": True})
    return state
