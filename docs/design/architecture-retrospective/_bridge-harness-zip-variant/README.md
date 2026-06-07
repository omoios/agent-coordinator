# Bridge test harness

Run the **real** `bridge.py` against a fake control plane (real WebSocket) and a
mock OpenCode (HTTP/SSE) with **no Modal, no Cloudflare, no OpenCode binary**.
This is the seam test the architecture has been missing: it proves the
prompt → stream → `execution_complete` loop, the ACK-replay guarantee across a
reconnect, and the fatal-handshake exit — the three behaviors that, when they
silently break, look like "messages aren't delivering" and "syncing issues."

## Files

| File | Role |
|------|------|
| `protocol.py` | The wire contract. Single source of truth for events, commands, the critical set, the ackId format, and the handshake. |
| `fake_control_plane.py` | Real WS server playing the DO side. Same SHA-256 auth, same `/api/sessions/{id}/ws` route, can reject at handshake (401/410). |
| `mock_opencode.py` | pytest-httpx registration of OpenCode's 4 endpoints + a scripted SSE turn. Doubles as executable docs of the SSE contract (OpenCode 1.14.35). |
| `test_bridge_conformance.py` | Contract pins (no I/O) + end-to-end tests wiring all three together in-process. |

## Install & run

```bash
cd packages/sandbox-runtime
# add to [project.optional-dependencies].dev in pyproject.toml:
#   "pytest-httpx>=0.34.0",
pip install -e ".[dev]"
pytest tests/harness -v
```

Place this directory at `packages/sandbox-runtime/tests/harness/`. Do **not** add
an `__init__.py` — pytest's default (prepend) import mode puts the directory on
`sys.path` so the sibling imports (`from protocol import ...`) resolve, while
`from agent_coordinator_sandbox_runtime.bridge import AgentBridge` resolves via
the editable install.

`asyncio_mode = "auto"` is already set in your `pyproject.toml`, so the async
tests need no `@pytest.mark.asyncio`.

## What each end-to-end test proves

- **happy path** — a prompt streams back tokens + a step-finish and terminates
  with `execution_complete(success=true)` carrying the deterministic ackId.
- **reconnect replay** — `execution_complete` is left unacked, the socket drops,
  and the bridge re-sends the *same* ackId on the next connection. This is the
  at-least-once delivery that keeps DO and sandbox in sync over a flaky link.
- **fatal 410 / bad token** — the bridge exits cleanly instead of retry-storming,
  which is what lets the supervisor tear the sandbox down (and is exactly the
  path that misfires when the DO routing key is wrong — the bridge lands on a DO
  with no `auth_token_hash` and gets rejected).

## Extending the harness

- **Negative model paths**: `mock_opencode(httpx_mock, mode="error")` emits a
  `session.error`; assert the bridge forwards `error` + `execution_complete(success=false)`.
- **Provider auth**: have the error message contain `401`/`invalid_api_key` and
  assert a `provider_auth_error` event is emitted (your credential-failure
  surface — wire this once and you'll see BYOK/LiteLLM misconfig immediately).
- **Local sandbox provider**: the same fake control plane is what you point a
  `LocalProcessSandbox` at — run the supervisor as a subprocess against
  `cp.http_url` and you've tested the provider boundary with no Modal.

## Cross-language parity (the drift guard that matters)

The contract is the join point between Python and TypeScript. Emit it:

```bash
python tests/harness/protocol.py > packages/shared/protocol.json
```

Export the handled/emitted sets from your DO so they're assertable:

```ts
// packages/control-plane/src/do/session-do.ts
export const HANDLED_SANDBOX_EVENTS = new Set([
  "ready", "heartbeat", "token", "reasoning", "tool_call", "step_start",
  "step_finish", "execution_complete", "error", "snapshot_ready",
  "push_complete", "push_error", "provider_auth_error", "file_put_ack",
  "smoke_test",
]);
export const EMITTED_COMMANDS = new Set([
  "prompt", "stop", "snapshot", "shutdown", "git_sync_complete",
  "push", "ack", "file_put", "smoke_test",
]);
```

Then a vitest test fails the moment the two languages disagree:

```ts
import protocol from "../../shared/protocol.json";
import { HANDLED_SANDBOX_EVENTS, EMITTED_COMMANDS } from "./session-do";

it("DO handles every event the bridge can emit", () => {
  for (const t of protocol.bridge_events)
    expect(HANDLED_SANDBOX_EVENTS.has(t)).toBe(true);
});
it("DO only emits commands the bridge understands", () => {
  for (const c of EMITTED_COMMANDS)
    expect(protocol.control_commands).toContain(c);
});
```

Now `test_critical_event_set_matches_contract` (Python) and these two (TS) form
a closed loop: the bridge, the contract, and the DO can no longer drift apart
without a red build — which is the failure mode DEVIATIONS.md only warns about
in prose today.
