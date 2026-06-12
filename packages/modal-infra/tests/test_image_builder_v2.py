"""Tests for async sandbox log streaming, and internal token generation."""

import json
import time
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from sandbox_runtime.auth.internal import generate_internal_token, verify_internal_token
from src.scheduler.callback import _stream_build_logs


class TestGenerateInternalToken:
    """Test the generate_internal_token function."""

    def test_generates_valid_token(self):
        """Generated token should pass verification."""
        secret = "test-secret-key"
        token = generate_internal_token(secret)

        # Token format: timestamp.signature
        parts = token.split(".")
        assert len(parts) == 2

        timestamp_str, signature = parts
        assert timestamp_str.isdigit()
        assert len(signature) == 64  # SHA-256 hex

        # Token should verify
        auth_header = f"Bearer {token}"
        assert verify_internal_token(auth_header, secret) is True

    def test_token_rejected_with_wrong_secret(self):
        """Token should fail verification with different secret."""
        token = generate_internal_token("secret-1")
        auth_header = f"Bearer {token}"
        assert verify_internal_token(auth_header, "secret-2") is False

    def test_timestamp_is_milliseconds(self):
        """Token timestamp should be in milliseconds."""
        token = generate_internal_token("test-secret")
        timestamp_str = token.split(".")[0]
        timestamp_ms = int(timestamp_str)

        # Should be within 1 second of current time in milliseconds
        now_ms = int(time.time() * 1000)
        assert abs(now_ms - timestamp_ms) < 1000



class TestStreamBuildLogs:
    """Test the _stream_build_logs function."""

    @staticmethod
    def _async_stdout(lines):
        """Create an async iterator from a list of strings."""

        async def _aiter():
            for line in lines:
                yield line

        return _aiter()

    @pytest.mark.asyncio
    async def test_returns_sha_and_complete(self):
        """Should return head_sha and build_complete=True on success."""
        log_lines = [
            json.dumps({"level": "info", "event": "supervisor.start"}),
            json.dumps({"level": "info", "event": "git.clone_start"}),
            json.dumps({"level": "info", "event": "git.sync_complete", "head_sha": "abc123def456"}),
            json.dumps({"level": "info", "event": "image_build.complete", "duration_ms": 5000}),
        ]
        mock_sandbox = MagicMock()
        mock_sandbox.stdout = self._async_stdout(log_lines)

        sha, complete = await _stream_build_logs(mock_sandbox)
        assert sha == "abc123def456"
        assert complete is True

    @pytest.mark.asyncio
    async def test_complete_without_sha(self):
        """Should return empty SHA but build_complete=True if sync_complete missing."""
        log_lines = [
            json.dumps({"level": "info", "event": "supervisor.start"}),
            json.dumps({"level": "info", "event": "image_build.complete"}),
        ]
        mock_sandbox = MagicMock()
        mock_sandbox.stdout = self._async_stdout(log_lines)

        sha, complete = await _stream_build_logs(mock_sandbox)
        assert sha == ""
        assert complete is True

    @pytest.mark.asyncio
    async def test_incomplete_when_sandbox_exits(self):
        """Should return build_complete=False if sandbox exits without image_build.complete."""
        log_lines = [
            json.dumps({"level": "info", "event": "supervisor.start"}),
            json.dumps({"level": "info", "event": "git.sync_complete", "head_sha": "abc123"}),
            json.dumps({"level": "error", "event": "git.clone_error"}),
        ]
        mock_sandbox = MagicMock()
        mock_sandbox.stdout = self._async_stdout(log_lines)

        sha, complete = await _stream_build_logs(mock_sandbox)
        assert sha == "abc123"
        assert complete is False

    @pytest.mark.asyncio
    async def test_returns_incomplete_on_error(self):
        """Should return build_complete=False on stream error."""

        async def _raise():
            raise Exception("stream error")
            yield  # noqa: unreachable — makes this an async generator

        mock_sandbox = MagicMock()
        mock_sandbox.stdout = _raise()

        sha, complete = await _stream_build_logs(mock_sandbox)
        assert sha == ""
        assert complete is False

    @pytest.mark.asyncio
    async def test_handles_malformed_json(self):
        """Should skip malformed JSON lines containing keywords."""
        log_lines = [
            "not json but has git.sync_complete in it",
            json.dumps({"level": "info", "event": "git.sync_complete", "head_sha": "abc123"}),
            json.dumps({"level": "info", "event": "image_build.complete"}),
        ]
        mock_sandbox = MagicMock()
        mock_sandbox.stdout = self._async_stdout(log_lines)

        sha, complete = await _stream_build_logs(mock_sandbox)
        assert sha == "abc123"
        assert complete is True

