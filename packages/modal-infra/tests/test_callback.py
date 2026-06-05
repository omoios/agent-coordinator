"""Tests for scheduler/callback.py — the shared callback-retry helper.

Covers the success / retry-then-succeed / all-fail paths and the HMAC auth
header that ``image_builder`` and ``environment_validator`` both rely on.
"""

from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from sandbox_runtime.auth.internal import verify_internal_token
from src.scheduler.callback import (
    CALLBACK_BACKOFF_BASE,
    CALLBACK_MAX_RETRIES,
    post_with_retry,
)


def _ok_client() -> AsyncMock:
    response = MagicMock()
    response.status_code = 200
    response.raise_for_status = MagicMock()

    client = AsyncMock()
    client.post = AsyncMock(return_value=response)
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=None)
    return client


class TestPostWithRetry:
    """post_with_retry() POSTs with HMAC auth and retries with backoff."""

    @pytest.mark.asyncio
    async def test_success_first_try(self):
        client = _ok_client()
        with patch("src.scheduler.callback.httpx.AsyncClient", return_value=client):
            result = await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="test-secret",
                log_prefix="test",
            )

        assert result is True
        client.post.assert_called_once()

    @pytest.mark.asyncio
    async def test_retries_then_succeeds(self):
        fail = MagicMock()
        fail.raise_for_status = MagicMock(
            side_effect=httpx.HTTPStatusError(
                "500",
                request=httpx.Request("POST", "http://test"),
                response=httpx.Response(500),
            )
        )
        ok = MagicMock()
        ok.status_code = 200
        ok.raise_for_status = MagicMock()

        client = AsyncMock()
        client.post = AsyncMock(side_effect=[fail, ok])
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.callback.httpx.AsyncClient", return_value=client),
            patch(
                "src.scheduler.callback.asyncio.sleep", new_callable=AsyncMock
            ) as mock_sleep,
        ):
            result = await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="test-secret",
                log_prefix="test",
            )

        assert result is True
        assert client.post.call_count == 2
        mock_sleep.assert_called_once_with(CALLBACK_BACKOFF_BASE**1)

    @pytest.mark.asyncio
    async def test_false_after_all_retries(self):
        client = AsyncMock()
        client.post = AsyncMock(side_effect=Exception("connection refused"))
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.callback.httpx.AsyncClient", return_value=client),
            patch("src.scheduler.callback.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="test-secret",
                log_prefix="test",
            )

        assert result is False
        assert client.post.call_count == CALLBACK_MAX_RETRIES

    @pytest.mark.asyncio
    async def test_includes_verifiable_bearer_auth_header(self):
        client = _ok_client()
        with patch("src.scheduler.callback.httpx.AsyncClient", return_value=client):
            await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="shared-secret",
                log_prefix="test",
            )

        headers = client.post.call_args.kwargs["headers"]
        assert headers["Authorization"].startswith("Bearer ")
        # The token must verify against the SAME secret the caller passed in.
        assert verify_internal_token(headers["Authorization"], "shared-secret") is True

    @pytest.mark.asyncio
    async def test_log_prefix_drives_event_names(self):
        """The log_prefix parameter produces uniform {prefix}.success events."""
        client = _ok_client()
        with (
            patch("src.scheduler.callback.httpx.AsyncClient", return_value=client),
            patch("src.scheduler.callback.log") as mock_log,
        ):
            await post_with_retry(
                "https://example.com/callback",
                {"key": "value"},
                secret="s",
                log_prefix="image_builder",
            )

        mock_log.info.assert_called_once()
        assert mock_log.info.call_args.args[0] == "image_builder.success"
