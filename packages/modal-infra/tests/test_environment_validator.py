"""Tests for the async environment validator worker (scheduler/environment_validator.py).

Unit-tests the pure assembly + stream-parse helpers and the callback HMAC, without
a live Modal connection.
"""

import json
import time
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from sandbox_runtime.auth.internal import generate_internal_token, verify_internal_token
from src.scheduler.environment_validator import (
    CALLBACK_BACKOFF_BASE,
    CALLBACK_MAX_RETRIES,
    ValidationError,
    _callback_with_retry,
    _stream_validation_report,
    build_failure_payload,
    build_success_payload,
)


class TestBuildSuccessPayload:
    """Success envelope: { run_id, tenant_id, report }."""

    def test_shape(self):
        report = {"commands": [], "partiallyPassed": False}
        payload = build_success_payload("run-1", "tenant-1", report)
        assert payload == {"run_id": "run-1", "tenant_id": "tenant-1", "report": report}

    def test_no_failure_key_on_success(self):
        payload = build_success_payload("r", "t", {"commands": []})
        assert "failure" not in payload

    def test_report_passed_through_verbatim(self):
        report = {
            "commands": [
                {"phase": "install", "command": "pnpm i", "exitCode": 0, "durationMs": 12, "outputTail": "ok"}
            ],
            "servicesStarted": False,
            "servicesMocked": False,
            "secretsPresent": ["A"],
            "secretsMissing": ["B"],
            "generatedFilesUsed": [],
            "testsSkipped": False,
            "smokePassed": False,
            "partiallyPassed": False,
        }
        payload = build_success_payload("r", "t", report)
        # camelCase keys must survive untouched
        assert payload["report"]["commands"][0]["exitCode"] == 0
        assert payload["report"]["commands"][0]["durationMs"] == 12
        assert payload["report"]["commands"][0]["outputTail"] == "ok"


class TestBuildFailurePayload:
    """Infra-failure envelope: { run_id, tenant_id, failure: { status, error } }."""

    def test_error_status(self):
        payload = build_failure_payload("run-1", "tenant-1", "error", "sandbox crashed")
        assert payload == {
            "run_id": "run-1",
            "tenant_id": "tenant-1",
            "failure": {"status": "error", "error": "sandbox crashed"},
        }

    def test_timed_out_status(self):
        payload = build_failure_payload("r", "t", "timed_out", "took too long")
        assert payload["failure"]["status"] == "timed_out"

    def test_cancelled_status_preserved(self):
        # "cancelled" is a first-class failure status in the worker contract;
        # the envelope must pass it through, not coerce it to "error".
        payload = build_failure_payload("r", "t", "cancelled", "user cancelled")
        assert payload["failure"]["status"] == "cancelled"

    def test_unknown_status_coerced_to_error(self):
        payload = build_failure_payload("r", "t", "exploded", "msg")
        assert payload["failure"]["status"] == "error"

    def test_no_report_key_on_failure(self):
        payload = build_failure_payload("r", "t", "error", "msg")
        assert "report" not in payload


class TestStreamValidationReport:
    """_stream_validation_report extracts the embedded report from stdout."""

    @staticmethod
    def _async_stdout(lines):
        async def _aiter():
            for line in lines:
                yield line

        return _aiter()

    @pytest.mark.asyncio
    async def test_returns_embedded_report(self):
        report = {
            "commands": [{"phase": "install", "command": "i", "exitCode": 0, "durationMs": 1, "outputTail": ""}],
            "partiallyPassed": False,
        }
        lines = [
            json.dumps({"level": "info", "event": "supervisor.start"}),
            json.dumps({"level": "info", "event": "validation.command_complete", "phase": "install"}),
            json.dumps({"level": "info", "event": "validation.complete", "report": report}),
        ]
        sandbox = MagicMock()
        sandbox.stdout = self._async_stdout(lines)

        result = await _stream_validation_report(sandbox)
        assert result == report

    @pytest.mark.asyncio
    async def test_returns_none_when_no_complete(self):
        lines = [
            json.dumps({"level": "info", "event": "supervisor.start"}),
            json.dumps({"level": "error", "event": "git.clone_error"}),
        ]
        sandbox = MagicMock()
        sandbox.stdout = self._async_stdout(lines)

        result = await _stream_validation_report(sandbox)
        assert result is None

    @pytest.mark.asyncio
    async def test_skips_malformed_json_lines(self):
        report = {"commands": [], "partiallyPassed": False}
        lines = [
            "garbage with validation.complete substring but not json",
            json.dumps({"level": "info", "event": "validation.complete", "report": report}),
        ]
        sandbox = MagicMock()
        sandbox.stdout = self._async_stdout(lines)

        result = await _stream_validation_report(sandbox)
        assert result == report

    @pytest.mark.asyncio
    async def test_ignores_complete_without_report_dict(self):
        lines = [
            json.dumps({"level": "info", "event": "validation.complete"}),  # no report
            json.dumps({"level": "info", "event": "validation.complete", "report": "not-a-dict"}),
        ]
        sandbox = MagicMock()
        sandbox.stdout = self._async_stdout(lines)

        result = await _stream_validation_report(sandbox)
        assert result is None

    @pytest.mark.asyncio
    async def test_returns_none_on_stream_error(self):
        async def _raise():
            raise Exception("stream error")
            yield  # unreachable — makes this an async generator

        sandbox = MagicMock()
        sandbox.stdout = _raise()

        result = await _stream_validation_report(sandbox)
        assert result is None


class TestCallbackToken:
    """The callback signs with MODAL_API_SECRET; format is Bearer <ts>.<hex>."""

    def test_token_format(self):
        token = generate_internal_token("test-modal-secret")
        parts = token.split(".")
        assert len(parts) == 2
        ts, sig = parts
        assert ts.isdigit()
        assert len(sig) == 64  # SHA-256 hex
        assert verify_internal_token(f"Bearer {token}", "test-modal-secret") is True

    def test_timestamp_is_milliseconds(self):
        token = generate_internal_token("test-modal-secret")
        ts_ms = int(token.split(".")[0])
        now_ms = int(time.time() * 1000)
        assert abs(now_ms - ts_ms) < 1000

    @pytest.mark.asyncio
    async def test_callback_includes_bearer_auth_header(self):
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch(
            "src.scheduler.environment_validator.httpx.AsyncClient",
            return_value=mock_client,
        ):
            ok = await _callback_with_retry(
                "https://cp.example.com/internal/environment-validation-callback",
                build_success_payload("r", "t", {"commands": []}),
                secret="test-modal-secret",
            )

        assert ok is True
        headers = mock_client.post.call_args.kwargs.get("headers", {})
        assert headers["Authorization"].startswith("Bearer ")
        # The signed token verifies against the SAME secret the worker callback checks.
        assert verify_internal_token(headers["Authorization"], "test-modal-secret") is True


class TestCallbackWithRetry:
    """Retry/backoff behavior mirrors the image builder."""

    @pytest.mark.asyncio
    async def test_success_first_try(self):
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch(
            "src.scheduler.environment_validator.httpx.AsyncClient",
            return_value=mock_client,
        ):
            ok = await _callback_with_retry(
                "https://example.com/cb", {"run_id": "r"}, secret="s"
            )
        assert ok is True
        mock_client.post.assert_called_once()

    @pytest.mark.asyncio
    async def test_retries_then_succeeds(self):
        fail = MagicMock()
        fail.raise_for_status = MagicMock(
            side_effect=httpx.HTTPStatusError(
                "500", request=httpx.Request("POST", "http://t"), response=httpx.Response(500)
            )
        )
        ok_resp = MagicMock()
        ok_resp.status_code = 200
        ok_resp.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(side_effect=[fail, ok_resp])
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch(
                "src.scheduler.environment_validator.httpx.AsyncClient",
                return_value=mock_client,
            ),
            patch(
                "src.scheduler.environment_validator.asyncio.sleep", new_callable=AsyncMock
            ) as mock_sleep,
        ):
            ok = await _callback_with_retry("https://example.com/cb", {"run_id": "r"}, secret="s")

        assert ok is True
        assert mock_client.post.call_count == 2
        mock_sleep.assert_called_once_with(CALLBACK_BACKOFF_BASE**1)

    @pytest.mark.asyncio
    async def test_false_after_all_retries(self):
        mock_client = AsyncMock()
        mock_client.post = AsyncMock(side_effect=Exception("refused"))
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch(
                "src.scheduler.environment_validator.httpx.AsyncClient",
                return_value=mock_client,
            ),
            patch("src.scheduler.environment_validator.asyncio.sleep", new_callable=AsyncMock),
        ):
            ok = await _callback_with_retry("https://example.com/cb", {"run_id": "r"}, secret="s")

        assert ok is False
        assert mock_client.post.call_count == CALLBACK_MAX_RETRIES


class TestValidationError:
    def test_is_exception(self):
        err = ValidationError("nope")
        assert isinstance(err, Exception)
        assert str(err) == "nope"
