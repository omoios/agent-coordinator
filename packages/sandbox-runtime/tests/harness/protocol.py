"""
Bridge ↔ Control-Plane wire protocol — the single source of truth.

This module is the contract. The Python bridge (`bridge.py`) and the
TypeScript Durable Object (`session-do.ts:processSandboxEvent`) must BOTH agree
with it. DEVIATIONS.md warns that any bridge change must be mirrored in the DO;
this file turns that warning into something you can assert in CI.

Run `python protocol.py > protocol.json` to emit the contract for the TS side
(see README for the vitest parity test).

Field lists describe the SEMANTIC payload a producer sets. Note the envelope:
`bridge.py:_send_event` stamps EVERY outbound event with `sandboxId` and
`timestamp`, and stamps `ackId` onto every critical event. The DO parser must
tolerate those envelope fields on all event types.
"""

from __future__ import annotations

import json
from typing import Any

# ---------------------------------------------------------------------------
# Bridge → Control Plane (events). Keys = required semantic fields.
# Envelope fields (sandboxId, timestamp) are added by _send_event and are
# therefore implied on every event; ackId is added to criticals.
# ---------------------------------------------------------------------------
BRIDGE_EVENTS: dict[str, list[str]] = {
    "ready": ["sandboxId", "opencodeSessionId"],
    "heartbeat": ["sandboxId", "status", "timestamp"],
    "token": ["content", "messageId"],
    "reasoning": ["content", "messageId"],          # fork-added (DEVIATIONS #4)
    "tool_call": ["tool", "args", "callId", "status", "messageId"],  # output optional
    "step_start": ["messageId"],
    "step_finish": ["cost", "tokens", "reason", "messageId"],
    "execution_complete": ["messageId", "success"],  # error optional; CRITICAL
    "error": ["error", "messageId"],                 # CRITICAL
    "snapshot_ready": ["opencodeSessionId"],         # CRITICAL
    "push_complete": ["branchName", "timestamp"],    # CRITICAL
    "push_error": ["error", "branchName", "timestamp"],  # CRITICAL
    "provider_auth_error": ["provider", "model", "expectedSecret", "remediation", "error"],
    "file_put_ack": ["requestId", "success", "path"],  # error/bytes optional (DEVIATIONS #2)
    "file_get_ack": ["requestId", "success", "path"],  # content (null=missing)/error optional
    "smoke_test": ["requestId", "success"],
}

# ---------------------------------------------------------------------------
# Control Plane → Bridge (commands). Keys = required semantic fields.
# ---------------------------------------------------------------------------
CONTROL_COMMANDS: dict[str, list[str]] = {
    "prompt": ["messageId", "content"],   # model/reasoningEffort/author optional
    "stop": [],
    "snapshot": [],
    "shutdown": [],
    "git_sync_complete": [],
    "push": ["pushSpec"],                 # pushSpec: targetBranch, refspec, remoteUrl, redactedRemoteUrl, force
    "ack": ["ackId"],
    "file_put": ["requestId", "path", "content"],  # encoding optional
    "file_get": ["requestId", "path"],
    "smoke_test": ["requestId", "model"],
}

# Must stay identical to AgentBridge.CRITICAL_EVENT_TYPES.
CRITICAL_EVENTS: set[str] = {
    "execution_complete",
    "error",
    "snapshot_ready",
    "push_complete",
    "push_error",
}

# Handshake (mirror of bridge.py.ws_url + _connect_and_run headers).
WS_PATH_TEMPLATE = "/api/sessions/{session_id}/ws?type=sandbox"
HANDSHAKE_HEADERS = ["Authorization", "X-Sandbox-ID", "X-Trace-ID"]  # X-Trace-ID optional
FATAL_HANDSHAKE_STATUSES = {401, 403, 404, 410}


def ack_id(event: dict[str, Any], *, rand: str = "<random_hex>") -> str:
    """Canonical ackId. Mirrors AgentBridge._make_ack_id.

    Deterministic for events carrying a messageId; otherwise a random suffix
    is used (the contract pins the FORMAT, not the random value).
    """
    event_type = event.get("type", "unknown")
    message_id = event.get("messageId")
    if message_id:
        return f"{event_type}:{message_id}"
    return f"{event_type}:{rand}"


def as_dict() -> dict[str, Any]:
    """Serializable view for cross-language consumers (e.g. the TS DO test)."""
    return {
        "bridge_events": sorted(BRIDGE_EVENTS),
        "control_commands": sorted(CONTROL_COMMANDS),
        "critical_events": sorted(CRITICAL_EVENTS),
        "ws_path_template": WS_PATH_TEMPLATE,
        "handshake_headers": HANDSHAKE_HEADERS,
        "fatal_handshake_statuses": sorted(FATAL_HANDSHAKE_STATUSES),
    }


def to_typescript() -> str:
    """Emit the contract as a typed, frozen TS module for the DO-side parity test.

    Generated so the TypeScript Durable Object asserts against the SAME contract
    the Python bridge does — drift in either language becomes a red build. No
    tsconfig `resolveJsonModule` needed; this is a plain typed `as const` module.
    """
    body = json.dumps(as_dict(), indent=2)
    return (
        "// AUTO-GENERATED from packages/sandbox-runtime/tests/harness/protocol.py\n"
        "// DO NOT EDIT BY HAND. Regenerate: `npm run protocol:gen`.\n"
        "// Single source of truth the bridge (Python) and SessionDO (TypeScript)\n"
        "// both assert against. See test/bridge-protocol-parity.test.ts.\n"
        f"export const BRIDGE_PROTOCOL = {body} as const;\n"
    )


if __name__ == "__main__":
    import sys

    if "--ts" in sys.argv:
        print(to_typescript())
    else:
        print(json.dumps(as_dict(), indent=2))
