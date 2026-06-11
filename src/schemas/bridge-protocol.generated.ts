// AUTO-GENERATED from packages/sandbox-runtime/tests/harness/protocol.py
// DO NOT EDIT BY HAND. Regenerate: `npm run protocol:gen`.
// Single source of truth the bridge (Python) and SessionDO (TypeScript)
// both assert against. See test/bridge-protocol-parity.test.ts.
export const BRIDGE_PROTOCOL = {
  "bridge_events": [
    "error",
    "execution_complete",
    "file_get_ack",
    "file_put_ack",
    "heartbeat",
    "provider_auth_error",
    "push_complete",
    "push_error",
    "ready",
    "reasoning",
    "smoke_test",
    "snapshot_ready",
    "step_finish",
    "step_start",
    "token",
    "tool_call"
  ],
  "control_commands": [
    "ack",
    "file_get",
    "file_put",
    "git_sync_complete",
    "prompt",
    "push",
    "shutdown",
    "smoke_test",
    "snapshot",
    "stop"
  ],
  "critical_events": [
    "error",
    "execution_complete",
    "push_complete",
    "push_error",
    "snapshot_ready"
  ],
  "ws_path_template": "/api/sessions/{session_id}/ws?type=sandbox",
  "handshake_headers": [
    "Authorization",
    "X-Sandbox-ID",
    "X-Trace-ID"
  ],
  "fatal_handshake_statuses": [
    401,
    403,
    404,
    410
  ]
} as const;

