# Bridge & Entrypoint Size — Module Boundaries for Splitting

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-bridge-entrypoint-size--bridgepy-2105-lines-and-entrypointpy-1665-lines-are-too-large)

**Status**: Unfixed
**Estimated effort**: 2–3 days (file splits only, no behavioral changes)
**Risk**: HIGH — touch both sides of the bridge protocol; any import mistake or naming collision breaks the sandbox. Each split must be verified by running the sandbox test suite (`cd packages/sandbox-runtime && uv run pytest`). Splits are **mechanical** (extract class to module, re-import) — no new logic or refactoring.

**Sandbox runtime test suite**: `packages/sandbox-runtime/tests/`

---

## Current Layout

```
packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/
├── __init__.py
├── auth/
│   ├── __init__.py
│   ├── github_app.py      # GitHub App JWT + installation token helpers
│   └── internal.py         # Internal token handling
├── bin/                    # JS scripts installed into the sandbox
│   └── write-auth.js
├── bridge.py               # 2105 lines — 12 concerns, 1 class
├── constants.py            # Port constants (shared small file)
├── entrypoint.py           # 1665 lines — 9 concerns, 1 class
├── log_config.py           # Logging config (shared small file)
├── plugins/                # OpenCode plugins installed into sandbox
├── skills/                 # OpenCode skills installed into sandbox
├── tools/                  # OpenCode tools installed into sandbox
├── ttyd_proxy/             # TTYD proxy server code
└── types.py                # Shared types (GitUser only)
```

### bridge.py — Concerns by Size

| Concern | Lines | Methods | Description |
|---------|-------|---------|-------------|
| SSE streaming & response handling | ~474 | `_stream_opencode_response_sse`, `_parse_sse_stream` | Largest single method — parses SSE events, transforms parts, manages streaming state |
| Git push handling | ~172 | `_handle_push`, `_configure_git_identity`, `_redact_git_stderr` | Push, commit, identity, credential redaction |
| Final message state | ~117 | `_fetch_final_message_state` | Fetches the complete message after streaming ends |
| Prompt handling | ~110 | `_handle_prompt`, `_build_prompt_request_body` | Builds and dispatches prompt requests to OpenCode |
| Smoke test handling | ~82 | `_handle_smoke_test` | Smoke test command routing |
| Connection management | ~68 | `_connect_and_run` | WS connect, auth, reconnection backoff |
| Part-to-event transform | ~68 | `_transform_part_to_event` | Transforms OpenCode parts to bridge events |
| Command dispatch | ~70 | `_handle_command` | Routes incoming commands to handlers |
| Run loop + init | ~79 | `run`, `__init__`, `ws_url` | Main entry, constructor, URL helper |
| Heartbeat | ~15 | `_heartbeat_loop` | Periodic WS ping |
| Event buffer/ack | ~89 | `_buffer_event`, `_send_event`, `_flush_event_buffer`, `_flush_pending_acks`, `_make_ack_id` | Event buffering and ACK tracking |
| Misc small | ~59 | `_handle_stop`, `_handle_snapshot`, `_handle_shutdown`, `_handle_file_put`, `_load_session_id`, `_save_session_id`, `_request_opencode_stop`, `_resolve_timeout_seconds`, `_create_opencode_session` | Miscellaneous handlers |
| Error helpers | ~93 | `_extract_error_message`, `_detect_provider_auth_error`, `_is_fatal_connection_error` | Error detection and classification |
| OpenCodeIdentifier | ~58 | Class `OpenCodeIdentifier` (ID generation) | Port of TypeScript ID generator |
| Top-level main | ~24 | `main()` | Entry point, argparse, factory |
| **Total** | **2105** | | |

### entrypoint.py — Concerns by Size

| Concern | Lines | Methods | Description |
|---------|-------|---------|-------------|
| Git sync | ~170 | `_clone_repo`, `_ensure_remote_auth`, `_fetch_branch`, `_checkout_branch`, `_update_existing_repo`, `_get_head_sha`, `perform_git_sync`, `_build_repo_url`, `_redact_git_stderr` | Clone, fetch, checkout, auth, repo URL building |
| Run loop (orchestration) | ~160 | `run` | Main supervisor loop — calls all phases in order |
| Hook runner + setup | ~145 | `_hook_env`, `_run_hook`, `run_setup_script`, `run_environment_setup_commands`, `run_start_script` | Repo hook execution (setup, start scripts) |
| Validation | ~155 | `_validation_redact`, `_run_validation_command`, `_collect_validation_commands`, `_build_validation_report`, `run_validation` | Validation command execution and reporting |
| OpenCode startup | ~154 | `start_opencode`, `_forward_opencode_logs`, `_wait_for_health` | OpenCode server process management |
| MCP installation | ~113 | `_resolve_mcp_servers`, `_install_mcp_packages`, `_build_mcp_config` | MCP server package installation + config generation |
| Process monitoring | ~152 | `monitor_processes`, `_report_fatal_error` | Watch all subprocesses, restart on failure with backoff |
| Shutdown | ~53 | `shutdown`, `_handle_signal` | Graceful shutdown, signal handling |
| Sidecar management | ~105 | `start_code_server`, `_forward_code_server_logs`, `start_ttyd`, `start_ttyd_proxy`, `_forward_ttyd_logs`, `_forward_ttyd_proxy_logs`, `_wait_for_port` | Code server, TTYD, TTYD proxy |
| Bridge startup | ~68 | `start_bridge`, `_forward_bridge_logs` | Bridge subprocess management |
| Misc | ~25 | `__init__`, `base_branch`, constants, `_setup_openai_oauth` | Constructor, properties, OpenAI-OAuth setup |
| Top-level main | ~8 | `main()` | Entry point |
| **Total** | **1665** | | |

---

## Proposed Module Boundaries

The split follows three principles:

1. **One concern per module** — each extracted file has a single responsibility
2. **No behavioral changes** — pure mechanical extraction. The original class imports its extracted pieces; callers (tests, `main()`) continue to import from the same package path
3. **Shared utilities go to `_shared/`** — code used by both `bridge.py` and `entrypoint.py` (git redaction, git sync, logging helpers) moves to a shared sub-package

### bridge.py → 6 files

```
bridge.py (remains as coordinator, ~250 lines)
├── _shared/git.py              # Git identity, credential redaction, clone URL helpers
├── _shared/event.py            # Event types, ack IDs, critical-event constants
├── _connection.py              # WS connect, reconnect backoff, heartbeat, session ID persistence
├── _events.py                  # Event buffering, sending, flush, ACK tracking
├── _streaming.py               # SSE parsing, prompt body building, part-to-event transform
├── _commands.py                # Command dispatch (prompt, stop, snapshot, push, file_put, shutdown)
├── _idgen.py                   # OpenCodeIdentifier (ascending ID generation)
```

### entrypoint.py → 6 files

```
entrypoint.py (remains as coordinator, ~200 lines)
├── _shared/git.py              # (shared with bridge) — repo URL, redaction, clone primitives
├── _git_sync.py                # Clone, fetch, checkout, update, SHA, perform_git_sync
├── _opencode.py                # OpenCode server start, health check, OAuth setup
├── _sidecars.py                # Code server, TTYD, TTYD proxy start + log forwarding
├── _mcp.py                     # MCP server resolution, package install, config building
├── _hooks.py                   # Hook env building, hook runner, setup/start scripts, validation
├── _monitor.py                 # Process monitoring, restart with backoff, signal handling, shutdown
```

### `_shared/` — shared between bridge and entrypoint

```
_shared/
├── __init__.py
├── git.py                      # Git URL building, credential redaction (duplicated today)
└── event.py                    # (bridge-only for now; future: shared event types)
```

---

## Detailed File Decompositions

### bridge.py decomposition

The `AgentBridge` class currently has ~2100 lines and ~35 methods. After extraction, `bridge.py` imports all modules and delegates via methods on `AgentBridge`:

```python
# Proposed bridge.py (~250 lines)
"""Agent bridge — orchestrates WS connection, command dispatch, and event streaming."""

from ._connection import ConnectionManager
from ._events import EventManager
from ._streaming import SSEStreamer
from ._commands import CommandDispatcher
from ._idgen import OpenCodeIdentifier
from ._shared.git import GitHelper

class AgentBridge:
    def __init__(self, ...):
        self.connection = ConnectionManager(self, ...)
        self.events = EventManager(self, ...)
        self.streamer = SSEStreamer(self, ...)
        self.dispatcher = CommandDispatcher(self, ...)
        self.git = GitHelper(...)

    async def run(self): ...          # orchestrates connection → commands → shutdown
    async def _create_opencode_session(self): ...
```

#### `_connection.py` (~120 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `ConnectionManager.connect_and_run()` | ~68 | Moved from `AgentBridge._connect_and_run()` |
| `ConnectionManager.heartbeat_loop()` | ~15 | Moved from `AgentBridge._heartbeat_loop()` |
| `ConnectionManager.ws_url` | ~6 | Moved from `AgentBridge.ws_url` |
| `ConnectionManager.is_fatal_connection_error()` | ~21 | Moved from `AgentBridge._is_fatal_connection_error()` |
| `ConnectionManager.load_session_id()` | ~29 | Moved from `AgentBridge._load_session_id()` |
| `ConnectionManager.save_session_id()` | ~8 | Moved from `AgentBridge._save_session_id()` |

Takes ownership of: `self.ws`, `self.shutdown_event`, `self.session_id_file`, `self.http_client`.

#### `_events.py` (~120 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `EventManager.send_event()` | ~22 | Moved from `AgentBridge._send_event()` |
| `EventManager.buffer_event()` | ~21 | Moved from `AgentBridge._buffer_event()` |
| `EventManager.flush_event_buffer()` | ~36 | Moved from `AgentBridge._flush_event_buffer()` |
| `EventManager.make_ack_id()` (static) | ~13 | Moved from `AgentBridge._make_ack_id()` |
| `EventManager.flush_pending_acks()` | ~32 | Moved from `AgentBridge._flush_pending_acks()` |

Takes ownership of: `self._event_buffer`, `self._pending_acks`, `self.CRITICAL_EVENT_TYPES`.

#### `_streaming.py` (~680 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `SSEStreamer.stream_opencode_response()` | ~474 | Moved from `AgentBridge._stream_opencode_response_sse()` |
| `SSEStreamer.parse_sse_stream()` | ~45 | Moved from `AgentBridge._parse_sse_stream()` |
| `SSEStreamer.transform_part_to_event()` | ~68 | Moved from `AgentBridge._transform_part_to_event()` |
| `SSEStreamer.build_prompt_request_body()` | ~64 | Moved from `AgentBridge._build_prompt_request_body()` |
| `SSEStreamer.fetch_final_message_state()` | ~117 | Moved from `AgentBridge._fetch_final_message_state()` |

This is the largest extracted module. The SSE streaming method is 474 lines — the next fracturing boundary would separate the event loop from the format transforms, but that's a refactor beyond mechanical extraction.

Takes ownership of: `self.opencode_base_url`, `self.http_client`, `self._current_prompt_task`, `self.TOKEN_DELTA_THROTTLE_MS`, `self.MAX_PENDING_PART_EVENTS`.

#### `_commands.py` (~450 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `CommandDispatcher.handle_command()` | ~70 | Moved from `AgentBridge._handle_command()` |
| `CommandDispatcher.handle_prompt()` | ~110 | Moved from `AgentBridge._handle_prompt()` |
| `CommandDispatcher.handle_stop()` | ~9 | Moved from `AgentBridge._handle_stop()` |
| `CommandDispatcher.handle_snapshot()` | ~10 | Moved from `AgentBridge._handle_snapshot()` |
| `CommandDispatcher.handle_shutdown()` | ~7 | Moved from `AgentBridge._handle_shutdown()` |
| `CommandDispatcher.handle_push()` | ~172 | Moved from `AgentBridge._handle_push()` |
| `CommandDispatcher.handle_file_put()` | ~71 | Moved from `AgentBridge._handle_file_put()` |
| `CommandDispatcher.handle_smoke_test()` | ~82 | Moved from `AgentBridge._handle_smoke_test()` |

The push handler (172 lines) is the largest command — it manages the full git commit/push flow. The `_configure_git_identity()` method (49 lines) should move to `_shared/git.py` since entrypoint also does git operations.

Takes ownership of: `self.session_id`, `self.opencode_session_id`, `self.repo_path`, `self.http_client`, `self._request_opencode_stop()`.

#### `_idgen.py` (~58 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `OpenCodeIdentifier.ascending()` | ~22 | Existing class — full extraction |
| `OpenCodeIdentifier._random_base62()` | ~5 | Existing class — full extraction |

No changes needed — this is already a standalone class. Simply move it to its own file.

#### `_shared/git.py` (~80 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `GitHelper.redact_stderr()` | ~8 | Moved from `AgentBridge._redact_git_stderr()` |
| `GitHelper.configure_identity()` | ~49 | Moved from `AgentBridge._configure_git_identity()` |
| `GitHelper.build_repo_url()` | ~6 | Moved from `entrypoint.SandboxSupervisor._build_repo_url()` |
| Constant: `FALLBACK_GIT_USER` | ~3 | Moved from `AgentBridge` (line 38) |

This is the **first shared module** between bridge.py and entrypoint.py. Identical git credential redaction logic currently exists in both files (see `duplicate-redact-stderr` gap). This module eliminates the duplication.

---

### entrypoint.py decomposition

After extraction, `entrypoint.py` orchestrates the phases:

```python
# Proposed entrypoint.py (~200 lines)
"""Sandbox entrypoint — orchestrates git sync, startup, and lifecycle management."""

from ._shared.git import GitHelper
from ._git_sync import GitSyncManager
from ._opencode import OpenCodeManager
from ._sidecars import SidecarManager
from ._mcp import MCPManager
from ._hooks import HookRunner, ValidationRunner
from ._monitor import ProcessMonitor

class SandboxSupervisor:
    def __init__(self, ...):
        self.git_sync = GitSyncManager(...)
        self.opencode = OpenCodeManager(...)
        self.sidecars = SidecarManager(...)
        self.mcp = MCPManager(...)
        self.hooks = HookRunner(...)
        self.validation = ValidationRunner(...)
        self.monitor = ProcessMonitor(...)

    async def run(self): ...     # orchestrates phases: git → hooks → opencode → bridge → monitor
    async def shutdown(self): ...
```

#### `_git_sync.py` (~170 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `GitSyncManager.clone_repo()` | ~34 | Moved from `SandboxSupervisor._clone_repo()` |
| `GitSyncManager.ensure_remote_auth()` | ~22 | Moved from `SandboxSupervisor._ensure_remote_auth()` |
| `GitSyncManager.fetch_branch()` | ~25 | Moved from `SandboxSupervisor._fetch_branch()` |
| `GitSyncManager.checkout_branch()` | ~27 | Moved from `SandboxSupervisor._checkout_branch()` |
| `GitSyncManager.update_existing_repo()` | ~20 | Moved from `SandboxSupervisor._update_existing_repo()` |
| `GitSyncManager.get_head_sha()` | ~20 | Moved from `SandboxSupervisor._get_head_sha()` |
| `GitSyncManager.perform_git_sync()` | ~23 | Moved from `SandboxSupervisor.perform_git_sync()` |
| Property: `base_branch` | ~4 | Moved from `SandboxSupervisor.base_branch` |

Takes ownership of: `self.repo_path`, `self.vcs_clone_token`, `self.base_branch`, `self.session_config`.

#### `_opencode.py` (~180 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `OpenCodeManager.start()` | ~124 | Moved from `SandboxSupervisor.start_opencode()` |
| `OpenCodeManager.forward_logs()` | ~11 | Moved from `SandboxSupervisor._forward_opencode_logs()` |
| `OpenCodeManager.wait_for_health()` | ~23 | Moved from `SandboxSupervisor._wait_for_health()` |
| `OpenCodeManager.setup_oauth()` | ~37 | Moved from `SandboxSupervisor._setup_openai_oauth()` |

Takes ownership of: `self.opencode_process`, `self.opencode_ready`, `self.opencode_port`, `self.session_config`.

**Note**: `_setup_openai_oauth()` (37 lines) is in this module because it configures OpenCode's credential store. If OpenCode is later configured via the contract, this changes — but that's a Slice 3 change, not this split.

#### `_sidecars.py` (~120 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `SidecarManager.start_code_server()` | ~29 | Moved from `SandboxSupervisor.start_code_server()` |
| `SidecarManager.forward_code_server_logs()` | ~11 | Moved from `SandboxSupervisor._forward_code_server_logs()` |
| `SidecarManager.start_ttyd()` | ~35 | Moved from `SandboxSupervisor.start_ttyd()` |
| `SidecarManager.start_ttyd_proxy()` | ~19 | Moved from `SandboxSupervisor.start_ttyd_proxy()` |
| `SidecarManager.forward_ttyd_logs()` | ~11 | Moved from `SandboxSupervisor._forward_ttyd_logs()` |
| `SidecarManager.forward_ttyd_proxy_logs()` | ~11 | Moved from `SandboxSupervisor._forward_ttyd_proxy_logs()` |
| `SidecarManager.wait_for_port()` | ~16 | Moved from `SandboxSupervisor._wait_for_port()` |
| `SidecarManager.start_bridge()` | ~56 | Moved from `SandboxSupervisor.start_bridge()` |
| `SidecarManager.forward_bridge_logs()` | ~12 | Moved from `SandboxSupervisor._forward_bridge_logs()` |

**Design note**: Bridge startup (56 lines) is in `_sidecars.py` because it follows the same pattern (start subprocess + forward logs). It could equally go in its own `_bridge.py` file. Grouping it here keeps the file count lower; split it out if the bridge startup logic grows.

Takes ownership of: `self.code_server_process`, `self.ttyd_process`, `self.ttyd_proxy_process`, `self.bridge_process`, `self.sidecar_timeout_seconds`.

#### `_mcp.py` (~115 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `MCPManager.resolve_servers()` | ~11 | Moved from `SandboxSupervisor._resolve_mcp_servers()` |
| `MCPManager.install_packages()` | ~68 | Moved from `SandboxSupervisor._install_mcp_packages()` |
| `MCPManager.build_config()` | ~23 | Moved from `SandboxSupervisor._build_mcp_config()` |

Takes ownership of: `self.session_config`, `self.MCP_PACKAGE_INSTALL_TIMEOUT_SECONDS`.

#### `_hooks.py` (~200 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `HookRunner.build_env()` | ~6 | Moved from `SandboxSupervisor._hook_env()` |
| `HookRunner.run_hook()` | ~103 | Moved from `SandboxSupervisor._run_hook()` |
| `HookRunner.run_setup_script()` | ~17 | Moved from `SandboxSupervisor.run_setup_script()` |
| `HookRunner.run_environment_setup_commands()` | ~43 | Moved from `SandboxSupervisor.run_environment_setup_commands()` |
| `HookRunner.run_start_script()` | ~31 | Moved from `SandboxSupervisor.run_start_script()` |

**Note**: `_run_hook()` at 103 lines handles reading env vars, running a subprocess, and collecting output. It's closely tied to `run_setup_script` / `run_start_script` which all invoke hooks — keeping them together is coherent.

The validation runner (`ValidationRunner`) could be separated if the validation logic grows, but today's ~155 lines fit within this module:

| Method | Lines | Source |
|--------|-------|--------|
| `ValidationRunner.redact()` | ~19 | Moved from `SandboxSupervisor._validation_redact()` |
| `ValidationRunner.run_command()` | ~98 | Moved from `SandboxSupervisor._run_validation_command()` |
| `ValidationRunner.collect_commands()` | ~17 | Moved from `SandboxSupervisor._collect_validation_commands()` |
| `ValidationRunner.build_report()` | ~31 | Moved from `SandboxSupervisor._build_validation_report()` |
| `ValidationRunner.run_validation()` | ~29 | Moved from `SandboxSupervisor.run_validation()` |

#### `_monitor.py` (~200 lines)

| Method | Lines | Source |
|--------|-------|--------|
| `ProcessMonitor.monitor_processes()` | ~152 | Moved from `SandboxSupervisor.monitor_processes()` |
| `ProcessMonitor.report_fatal_error()` | ~18 | Moved from `SandboxSupervisor._report_fatal_error()` |
| `ProcessMonitor.handle_signal()` | ~5 | Moved from `SandboxSupervisor._handle_signal()` |
| `ProcessMonitor.shutdown()` | ~53 | Moved from `SandboxSupervisor.shutdown()` |

Also extract:
- `_install_tools()` (40 lines) — installation of OpenCode tools
- `_install_bin_scripts()` (18 lines) — installation of bin scripts
- `_install_skills()` (22 lines) — installation of OpenCode skills

These three install methods should move to `_opencode.py` since they're part of OpenCode setup, not process monitoring.

#### `_shared/git.py` — shared module (see bridge section above)

Contains the common `GitHelper` with `redact_stderr()` and `build_repo_url()`. Both `_git_sync.py` and `_commands.py` (and `_connection.py` for identity) import from this module.

---

## Post-Split Directory Layout

```
agent_coordinator_sandbox_runtime/
├── __init__.py
├── _shared/
│   ├── __init__.py
│   └── git.py              # Git URL building, credential redaction, identity config
├── auth/
│   ├── __init__.py
│   ├── github_app.py
│   └── internal.py
├── bin/
│   └── write-auth.js
├── bridge.py                # ~250 lines — orchestrates connection, events, commands, streaming
├── _connection.py           # ~120 lines — WS connect, reconnect backoff, heartbeat
├── _events.py               # ~120 lines — Event buffering, sending, ACK tracking
├── _streaming.py            # ~680 lines — SSE parsing, prompt body building, part transform
├── _commands.py             # ~450 lines — Command dispatch: prompt, stop, push, snapshot, etc.
├── _idgen.py                # ~58 lines — OpenCodeIdentifier (ascending ID generation)
├── constants.py             # Port constants (unchanged)
├── entrypoint.py            # ~200 lines — orchestrates phases: git → hooks → opencode → monitor
├── _git_sync.py             # ~170 lines — Clone, fetch, checkout, update, SHA
├── _opencode.py             # ~215 lines — OpenCode start, health, OAuth, tools/skills install
├── _sidecars.py             # ~175 lines — Code server, TTYD, TTYD proxy, bridge startup
├── _mcp.py                  # ~115 lines — MCP resolution, install, config
├── _hooks.py                # ~200 lines — Hook env, setup/start scripts, validation
├── _monitor.py              # ~200 lines — Process monitoring, restart, signal, shutdown
├── log_config.py            # Logging config (unchanged)
├── plugins/
├── skills/
├── tools/
├── ttyd_proxy/
└── types.py                 # Shared types (unchanged)
```

### File count growth: 9 files → 18 files

Growth is intentional — uncompressed files are easier to navigate, test independently, and review. Each file has a clear, single responsibility.

---

## Key Risks and Mitigations

### Risk 1: Circular imports between extracted modules

**Symptoms**: `_commands.py` imports `_streaming.py` for prompt dispatch, and `_streaming.py` needs command state.

**Mitigation**: Make extracted modules **stateless helpers** where possible — they receive their dependencies via constructor arguments or method params, not by importing `AgentBridge`. For example, `CommandDispatcher` receives an `SSEStreamer` instance in its constructor:
```python
class CommandDispatcher:
    def __init__(self, streamer: SSEStreamer, ...):
        self._streamer = streamer
```
No circular import because `CommandDispatcher` imports `SSEStreamer`'s module, not vice versa. `SSEStreamer` gets its config from the bridge via constructor arguments, not by importing the bridge.

### Risk 2: `self` references across ~35 methods become broken

**Symptoms**: After extraction, methods reference `self.opencode_base_url` but no longer live on `AgentBridge`.

**Mitigation**: Each extracted module takes ownership of the state it needs:
- `SSEStreamer` owns `opencode_base_url`, `http_client`, `TOKEN_DELTA_THROTTLE_MS`
- `CommandDispatcher` owns `session_id`, `opencode_session_id`, `repo_path`
- `EventManager` owns `_event_buffer`, `_pending_acks`
- `ConnectionManager` owns `ws`, `shutdown_event`, `session_id_file`

The `AgentBridge.__init__()` creates each module, passing the relevant shared state. If two modules need the same piece of state (e.g., `self.log`), pass it to both constructors.

### Risk 3: Tests break because they import `AgentBridge` directly

**Symptoms**: `from agent_coordinator_sandbox_runtime.bridge import AgentBridge` fails if `AgentBridge` no longer has the expected methods.

**Mitigation**: `AgentBridge` forwards to its modules for the test surface:
```python
class AgentBridge:
    # Backward-compatible properties for tests
    @property
    def ws(self): return self.connection.ws
    @property
    def _event_buffer(self): return self.events._event_buffer

    # Public methods stay on AgentBridge (they delegate)
    async def run(self): ...
    async def _create_opencode_session(self): ...
```

Check test files — `tests/test_bridge.py` and `tests/test_entrypoint.py` — before splitting to ensure no test relies on private method names that would change.

### Risk 4: Python import paths break Modal deployment

**Symptoms**: `from ._connection import ConnectionManager` works locally but fails inside Modal because the import graph is different.

**Mitigation**: Run `uv run pytest` inside the sandbox-runtime package after each file is extracted, not just after all files are done. The Modal sandbox loads the package via `pip install -e .` into a container; the same import paths work inside and outside Modal.

---

## Migration Procedure

The split should be done in **one pull request** to avoid intermediate broken states (the sandbox must always deploy cleanly).

### Recommended order within the PR

1. **Create `_shared/git.py`** — extract `_redact_git_stderr` from both files, `_configure_git_identity` from bridge, `_build_repo_url` from entrypoint. Verify both `bridge.py` and `entrypoint.py` compile with the import.

2. **Extract `_idgen.py`** — safest extraction (standalone class, zero dependencies). Verify bridge works without the class inline.

3. **Extract `_connection.py`** — WS connect + heartbeat + session ID. Test with `__init__` path injection (pass mock connection manager to AgentBridge).

4. **Extract `_events.py`** — event buffer + ACK. Only depends on `types.py` and `_shared/git.py`.

5. **Extract `_streaming.py`** — the large SSE block. No dependencies on other extracted modules. Test independently by passing a mock `http_client`.

6. **Extract `_commands.py`** — command dispatch. Depends on `_streaming.py`, `_events.py`, `_shared/git.py`. Verify command routing works by checking the `handle_command` dispatch table maps correctly.

7. **Extract `_git_sync.py` and `_opencode.py`** from entrypoint. These are independent — safe to do in parallel.

8. **Extract `_sidecars.py`, `_mcp.py`, `_hooks.py`** from entrypoint. Dependent on `_shared/git.py` for URL building.

9. **Extract `_monitor.py`** from entrypoint. Depends on `_opencode.py` for process handles.

10. **Final cleanup**: Remove commented-out code from `bridge.py` and `entrypoint.py`. Update all `__init__.py` exports. Run the full test suite.

### Files removed by the split

None. `bridge.py` and `entrypoint.py` remain as coordinator files (~250 and ~200 lines respectively). The new files (`_connection.py`, etc.) are additions. No file is deleted.

---

## Test Plan

| Test | What to verify |
|------|---------------|
| `uv run pytest` | All existing tests pass — no behavioral regression |
| `python -c "from agent_coordinator_sandbox_runtime.bridge import AgentBridge; print('OK')"` | Import chain works |
| `python -c "from agent_coordinator_sandbox_runtime.entrypoint import SandboxSupervisor; print('OK')"` | Import chain works |
| `python -c "from agent_coordinator_sandbox_runtime._connection import ConnectionManager; print('OK')"` | Module is importable |
| `python -c "from agent_coordinator_sandbox_runtime._shared.git import GitHelper; print('OK')"` | Shared module importable |
| Manual: `uv run entrypoint.py --dry-run` (if such flag exists) | Entrypoint orchestrates phase order correctly |

---

## Future Fracturing (beyond this PR)

After the mechanical split, further boundary improvements are possible but **not part of this plan**:

| Future refactor | When | Reasoning |
|----------------|------|-----------|
| Split `_streaming.py`'s 474-line SSE method into event loop + format transforms | When SSE changes are frequent | Two concerns (loop management, format conversion) in one method today |
| Extract `_hooks.py`'s validation runner into `_validation.py` | When validation logic grows beyond ~5 commands | ~155 lines today, manageable; split if validation criteria multiply |
| Extract `_commands.py`'s push handler into `_push.py` | When git push flow changes independently of other commands | 172 lines, self-contained (commit, push, issue creation, PR metadata) |
| Move `_idgen.py` to a cross-package shared utility | When the ID format changes or must match TypeScript | Today used only by bridge; if OpenCode needs it on the TS side, extract to a shared pkg |
