## Fix Sandbox Creation Crash

### Bug 1: `message=` kwarg clashes with LogRecord reserved attribute
- Python's `logging.LogRecord.__init__` uses `**kwargs` in `__dict__` and raises `KeyError("Attempt to overwrite 'message' in LogRecord")` if you try to pass `message` in the `extra` dict.
- Root cause: `manager.py:_inject_fallback_secrets()` called `log.warn("secrets.fallback_used", message=f"...")`.
- Fix: rename `message` kwarg to `detail`.

### Bug 2: Fallback injection crash is fatal to sandbox creation
- The `_inject_fallback_secrets()` crash propagates up and kills `Sandbox.create()`.
- Fix: wrap the call in try/except so a fallback failure doesn't kill the spawn.

### Bug 3: StructuredLogger._log() doesn't protect against reserved keys
- Even though `_STANDARD_ATTRS` is defined, `_log()` never filtered `extra` against it.
- Python's `makeRecord()` raises `KeyError` *before* the formatter processes the record, so the formatter's check (`_STANDARD_ATTRS` in `format()`) never gets a chance to run.
- Fix: filter `extra` in `_log()` using `_STANDARD_ATTRS` before calling `self._logger.log()`.
- Exception: `_component` and `_service` are intentionally passed through because the formatter reads them via `getattr()`.

### Test results
- `packages/modal-infra`: 121 passed
- `packages/sandbox-runtime`: 310 passed (1 pre-existing failure in `test_codex_auth_plugin_setup.py` unrelated to these changes)
