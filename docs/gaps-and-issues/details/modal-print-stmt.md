# Modal Print Statements → Structured Logging Plan

**Parent gap**: `2026 modal-print-stmt`  
**Files touched**: `packages/modal-infra/src/functions.py`, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`

---

## Summary

Five `print()` calls scattered across the Modal data plane and sandbox supervisor. The codebase already has a complete structured JSON logging system (`log_config.py` → `get_logger("component", ...)`) used everywhere *except* these five sites. Each replacement is a one-line change.

---

## Replacement 1: `functions.py` — GitHub token failure

**File**: `packages/modal-infra/src/functions.py`  
**Line**: 88  
**Current code**:

```python
except Exception as e:
    # Log but don't fail - public repos can work without token
    print(f"Warning: Failed to generate GitHub App token: {e}")
```

**Problem**: The file has no logger at module scope. `print()` emits raw text to stdout that doesn't flow through the JSON envelope, so it's invisible to the structured log pipeline (no level, no component, no timestamp).

**Fix**: Add module-level logger, replace `print()`:

```python
# At top of file, after the TYPE_CHECKING block (line ~17):
from .log_config import configure_logging, get_logger

configure_logging()
log = get_logger("functions")

# Line 88 becomes:
except Exception as e:
    log.warn("github.token_error", exc=e)
```

**Why `log.warn`**: The comment says "don't fail" — this is a non-fatal warning, matching the existing `log.warn` pattern in `web_api.py:_resolve_clone_token()` line 98 (`log.warn("github.token_error", exc=e)`). Using the same event name and `exc=e` gives consistent searchability.

---

## Replacement 2: `entrypoint.py` — OpenCode stdout forwarding

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`  
**Lines**: 781  
**Current code** (in `_forward_opencode_logs()`):

```python
async for line in self.opencode_process.stdout:
    print(f"[opencode] {line.decode().rstrip()}")
```

**Fix**: Replace with structured logging. Precedent already exists at line 452:

```python
self.log.info("code_server.stdout", line=line.decode().rstrip())
```

So:

```python
async for line in self.opencode_process.stdout:
    self.log.info("opencode.stdout", line=line.decode().rstrip())
```

**Event name**: `opencode.stdout` — consistent with the existing `code_server.stdout` pattern.

---

## Replacement 3: `entrypoint.py` — OpenCode log forwarding error

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`  
**Lines**: 783  
**Current code** (in `_forward_opencode_logs()`):

```python
except Exception as e:
    print(f"[supervisor] Log forwarding error: {e}")
```

**Fix**:

```python
except Exception as e:
    self.log.error("opencode.log_forward_error", exc=e)
```

**Event name**: `opencode.log_forward_error` — consistent with the existing `code_server.log_forward_error` event name at line 454.

---

## Replacement 4: `entrypoint.py` — Bridge stdout forwarding

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`  
**Lines**: 872  
**Current code** (in `_forward_bridge_logs()`):

```python
async for line in self.bridge_process.stdout:
    # Bridge already prefixes its output with [bridge], don't double it
    print(line.decode().rstrip())
```

**Fix**:

```python
async for line in self.bridge_process.stdout:
    self.log.info("bridge.stdout", line=line.decode().rstrip())
```

**Note**: The comment about `[bridge]` prefixing is preserved — the structured event name `bridge.stdout` replaces the need for a manual prefix. The bridge's own structured JSON lines (from its own `log_config.py`) are already valid JSON and a downstream consumer can parse them; forwarding them as the `line` field of a `bridge.stdout` envelope event preserves them unmodified.

---

## Replacement 5: `entrypoint.py` — Bridge log forwarding error

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`  
**Lines**: 874  
**Current code** (in `_forward_bridge_logs()`):

```python
except Exception as e:
    print(f"[supervisor] Bridge log forwarding error: {e}")
```

**Fix**:

```python
except Exception as e:
    self.log.error("bridge.log_forward_error", exc=e)
```

**Event name**: `bridge.log_forward_error` — consistent with `opencode.log_forward_error` and `code_server.log_forward_error`.

---

## Consolidation table

| # | File | Line | Current | Replacement | Event name |
|---|---|---|---|---|---|
| 1 | `functions.py` | 88 | `print(f"Warning:...{e}")` | `log.warn("github.token_error", exc=e)` | `github.token_error` |
| 2 | `entrypoint.py` | 781 | `print(f"[opencode]...")` | `self.log.info("opencode.stdout", line=...)` | `opencode.stdout` |
| 3 | `entrypoint.py` | 783 | `print(f"[supervisor] Log...{e}")` | `self.log.error("opencode.log_forward_error", exc=e)` | `opencode.log_forward_error` |
| 4 | `entrypoint.py` | 872 | `print(line.decode()...)` | `self.log.info("bridge.stdout", line=...)` | `bridge.stdout` |
| 5 | `entrypoint.py` | 874 | `print(f"[supervisor] Bridge...{e}")` | `self.log.error("bridge.log_forward_error", exc=e)` | `bridge.log_forward_error` |

All five use the existing structured logging infrastructure (`log_config.py`). The `entrypoint.py` replacements are consistent with the existing `code_server.stdout` / `code_server.log_forward_error` pattern already at lines 452/454. No new imports needed in `entrypoint.py` — `self.log` is already a `StructuredLogger`.

---

## Risks

- **Entrypoint stdout forwarding**: Lines 781/872 forward subprocess output character-by-character. Each `self.log.info()` call formats a JSON envelope. At high log volume this adds some overhead but is not in a hot loop (one line per subprocess stdout line). The existing `code_server.stdout` at line 452 already proves this pattern works.
- **Log noise**: `opencode.stdout` and `bridge.stdout` events contain raw subprocess lines. If OpenCode or the bridge is chatty, this will increase log volume. Consumers should be aware; consider `log.debug()` if log volume becomes an issue (but keep `info()` to match the `code_server.stdout` precedent).

---

## Execution

1. Edit `functions.py`: add `log` import + replace line 88.
2. Edit `entrypoint.py`: replace lines 781, 783, 872, 874.
3. Verify: `cd packages/modal-infra && uv run pytest`
4. Verify: `cd packages/sandbox-runtime && uv run pytest`
5. Manual smoke: deploy modal-infra, create a sandbox, check structured JSON logs for `github.token_error` (if token is missing) and `opencode.stdout` / `bridge.stdout` events.
