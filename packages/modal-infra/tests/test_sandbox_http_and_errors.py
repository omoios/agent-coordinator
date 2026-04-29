"""
HTTP-level and error handling tests for Modal sandbox operations.

These tests complement the existing monkeypatch-based unit tests by:
1. Testing SandboxManager error handling when modal.Sandbox.create raises exceptions
2. Testing web_api error handling through the manager layer
3. Covering edge cases: rate limits, service unavailable, timeouts, malformed responses
"""

import json
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

import httpx
import pytest


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _make_fake_sandbox(object_id: str = "sb-test-123") -> MagicMock:
    """Create a fake modal.Sandbox object."""
    sandbox = MagicMock()
    sandbox.object_id = object_id
    sandbox.stdout = None
    sandbox.tunnels = MagicMock(return_value={})
    sandbox.snapshot_filesystem.return_value = MagicMock(object_id="img-snap-456")
    return sandbox


def _make_fake_sandbox_with_tunnels_error(object_id: str = "sb-test-123") -> MagicMock:
    sandbox = MagicMock()
    sandbox.object_id = object_id
    sandbox.stdout = None
    type(sandbox).tunnels = PropertyMock(side_effect=RuntimeError("Tunnel API unavailable"))
    sandbox.snapshot_filesystem.return_value = MagicMock(object_id="img-snap-456")
    return sandbox


def _patch_modal_sandbox_create(monkeypatch, sandbox: MagicMock | None = None) -> MagicMock:
    sb = sandbox or _make_fake_sandbox()

    async def fake_create_aio(*args, **kwargs):
        return sb

    fake_create_aio.aio = fake_create_aio
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", fake_create_aio)
    return sb


# ---------------------------------------------------------------------------
# SandboxManager: error handling when modal.Sandbox.create raises
# ---------------------------------------------------------------------------


class TestCreateSandboxModalErrors:
    """Test that SandboxManager.create_sandbox propagates errors from Modal SDK."""

    @pytest.mark.asyncio
    async def test_rate_limit_error_propagates(self, monkeypatch):
        """Modal rate limit (429) should propagate as an exception."""

        async def raise_rate_limit(*args, **kwargs):
            raise RuntimeError("Rate limit exceeded: 429 Too Many Requests")

        raise_rate_limit.aio = raise_rate_limit
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_rate_limit)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(RuntimeError, match="Rate limit"):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_timeout_error_propagates(self, monkeypatch):
        """Modal timeout should propagate as an exception."""

        async def raise_timeout(*args, **kwargs):
            raise TimeoutError("Sandbox creation timed out after 300s")

        raise_timeout.aio = raise_timeout
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_timeout)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(TimeoutError, match="timed out"):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_connection_error_propagates(self, monkeypatch):
        """Network/connection errors should propagate."""

        async def raise_connection(*args, **kwargs):
            raise ConnectionError("Failed to connect to Modal API")

        raise_connection.aio = raise_connection
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_connection)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(ConnectionError, match="Failed to connect"):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_auth_error_propagates(self, monkeypatch):
        """Modal auth errors should propagate."""

        async def raise_auth(*args, **kwargs):
            raise PermissionError("Invalid Modal credentials")

        raise_auth.aio = raise_auth
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_auth)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(PermissionError, match="credentials"):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_generic_error_propagates(self, monkeypatch):
        """Any unexpected exception from Modal should propagate."""

        async def raise_generic(*args, **kwargs):
            raise RuntimeError("Unexpected internal error")

        raise_generic.aio = raise_generic
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_generic)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(RuntimeError, match="Unexpected internal error"):
            await manager.create_sandbox(config)


class TestRestoreFromSnapshotErrors:
    """Test error handling in restore_from_snapshot."""

    @pytest.mark.asyncio
    async def test_restore_propagates_modal_error(self, monkeypatch):
        """restore_from_snapshot should propagate Modal SDK errors."""

        monkeypatch.setattr(
            "src.sandbox.manager.modal.Image.from_id", lambda *a, **kw: MagicMock(object_id="img-123")
        )

        async def raise_error(*args, **kwargs):
            raise RuntimeError("Sandbox quota exceeded")

        raise_error.aio = raise_error
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_error)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        with pytest.raises(RuntimeError, match="quota"):
            await manager.restore_from_snapshot(
                snapshot_image_id="img-abc",
                session_config={
                    "repo_owner": "acme",
                    "repo_name": "repo",
                    "session_id": "sess-1",
                },
            )


class TestCreateBuildSandboxErrors:
    """Test error handling in create_build_sandbox."""

    @pytest.mark.asyncio
    async def test_build_sandbox_propagates_modal_error(self, monkeypatch):
        """create_build_sandbox should propagate Modal SDK errors."""

        async def raise_error(*args, **kwargs):
            raise RuntimeError("Container image pull failed")

        raise_error.aio = raise_error
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_error)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        with pytest.raises(RuntimeError, match="Container image"):
            await manager.create_build_sandbox(repo_owner="acme", repo_name="repo")

    @pytest.mark.asyncio
    async def test_build_sandbox_handles_timeout(self, monkeypatch):
        """Build sandbox timeout should propagate cleanly."""

        async def raise_timeout(*args, **kwargs):
            raise TimeoutError("Build sandbox timed out")

        raise_timeout.aio = raise_timeout
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_timeout)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        with pytest.raises(TimeoutError):
            await manager.create_build_sandbox(repo_owner="acme", repo_name="repo")


# ---------------------------------------------------------------------------
# SandboxManager: get_sandbox_by_id error handling
# ---------------------------------------------------------------------------


class TestGetSandboxByIdErrors:
    """Test error handling when looking up sandboxes by ID."""

    @pytest.mark.asyncio
    async def test_returns_none_on_not_found(self, monkeypatch):
        """Should return None when Modal can't find the sandbox."""

        def raise_not_found(*args, **kwargs):
            raise Exception("Sandbox not found")

        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.from_id", raise_not_found)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        result = await manager.get_sandbox_by_id(
            sandbox_id="missing-sandbox",
            modal_object_id="sb-missing",
        )
        assert result is None

    @pytest.mark.asyncio
    async def test_returns_none_on_auth_error(self, monkeypatch):
        """Should return None (not crash) when Modal auth fails during lookup."""

        def raise_auth(*args, **kwargs):
            raise PermissionError("Not authenticated")

        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.from_id", raise_auth)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        result = await manager.get_sandbox_by_id(sandbox_id="auth-fail-sandbox")
        assert result is None

    @pytest.mark.asyncio
    async def test_returns_none_on_connection_error(self, monkeypatch):
        """Should return None (not crash) on network errors during lookup."""

        def raise_connection(*args, **kwargs):
            raise ConnectionError("Network unreachable")

        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.from_id", raise_connection)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        result = await manager.get_sandbox_by_id(sandbox_id="network-fail-sandbox")
        assert result is None


# ---------------------------------------------------------------------------
# SandboxManager: error handling with httpx-level exceptions
# ---------------------------------------------------------------------------


class TestCreateSandboxHttpxErrors:
    """Test SandboxManager handles httpx-level errors from underlying Modal HTTP calls."""

    @pytest.mark.asyncio
    async def test_httpx_connect_timeout(self, monkeypatch):
        """httpx.ConnectTimeout from Modal SDK should propagate."""

        async def raise_timeout(*args, **kwargs):
            raise httpx.ConnectTimeout("Connection to Modal API timed out")

        raise_timeout.aio = raise_timeout
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_timeout)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(httpx.ConnectTimeout):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_httpx_read_timeout(self, monkeypatch):
        """httpx.ReadTimeout from Modal SDK should propagate."""

        async def raise_timeout(*args, **kwargs):
            raise httpx.ReadTimeout("Read from Modal API timed out")

        raise_timeout.aio = raise_timeout
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_timeout)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(httpx.ReadTimeout):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_httpx_pool_timeout(self, monkeypatch):
        """httpx.PoolTimeout from Modal SDK should propagate."""

        async def raise_timeout(*args, **kwargs):
            raise httpx.PoolTimeout("Connection pool exhausted")

        raise_timeout.aio = raise_timeout
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_timeout)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(httpx.PoolTimeout):
            await manager.create_sandbox(config)

    @pytest.mark.asyncio
    async def test_httpx_connect_error(self, monkeypatch):
        """httpx.ConnectError (DNS failure, refused) should propagate."""

        async def raise_error(*args, **kwargs):
            raise httpx.ConnectError("DNS resolution failed for api.modal.com")

        raise_error.aio = raise_error
        monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", raise_error)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(repo_owner="acme", repo_name="repo")

        with pytest.raises(httpx.ConnectError):
            await manager.create_sandbox(config)


# ---------------------------------------------------------------------------
# Callback with retry: HTTP-level error tests (complement existing tests)
# ---------------------------------------------------------------------------


class TestCallbackHttpErrors:
    """Test _callback_with_retry with various HTTP error scenarios."""

    @pytest.mark.asyncio
    async def test_rate_limit_429_is_retried(self):
        """HTTP 429 rate limit should trigger retries."""
        from src.scheduler.image_builder import _callback_with_retry

        mock_response_429 = MagicMock()
        mock_response_429.status_code = 429
        mock_response_429.raise_for_status = MagicMock(
            side_effect=httpx.HTTPStatusError(
                "429 Too Many Requests",
                request=httpx.Request("POST", "http://test"),
                response=httpx.Response(429),
            )
        )

        mock_response_ok = MagicMock()
        mock_response_ok.status_code = 200
        mock_response_ok.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(side_effect=[mock_response_429, mock_response_ok])
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client),
            patch("src.scheduler.image_builder.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is True
        assert mock_client.post.call_count == 2

    @pytest.mark.asyncio
    async def test_service_unavailable_503_is_retried(self):
        """HTTP 503 service unavailable should trigger retries."""
        from src.scheduler.image_builder import _callback_with_retry

        mock_response_503 = MagicMock()
        mock_response_503.status_code = 503
        mock_response_503.raise_for_status = MagicMock(
            side_effect=httpx.HTTPStatusError(
                "503 Service Unavailable",
                request=httpx.Request("POST", "http://test"),
                response=httpx.Response(503),
            )
        )

        mock_response_ok = MagicMock()
        mock_response_ok.status_code = 200
        mock_response_ok.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(side_effect=[mock_response_503, mock_response_ok])
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client),
            patch("src.scheduler.image_builder.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is True

    @pytest.mark.asyncio
    async def test_network_timeout_is_retried(self):
        """Network timeout should trigger retries."""
        from src.scheduler.image_builder import _callback_with_retry

        mock_response_ok = MagicMock()
        mock_response_ok.status_code = 200
        mock_response_ok.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(
            side_effect=[httpx.ConnectTimeout("Connection timed out"), mock_response_ok]
        )
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client),
            patch("src.scheduler.image_builder.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is True
        assert mock_client.post.call_count == 2

    @pytest.mark.asyncio
    async def test_malformed_json_response_does_not_crash(self):
        """Malformed JSON in response should not crash the callback."""
        from src.scheduler.image_builder import _callback_with_retry

        mock_response_ok = MagicMock()
        mock_response_ok.status_code = 200
        mock_response_ok.raise_for_status = MagicMock()
        mock_response_ok.json = MagicMock(side_effect=json.JSONDecodeError("Expecting value", "", 0))

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(return_value=mock_response_ok)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is True

    @pytest.mark.asyncio
    async def test_connection_refused_returns_false(self):
        """Connection refused should exhaust retries and return False."""
        from src.scheduler.image_builder import CALLBACK_MAX_RETRIES, _callback_with_retry

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(side_effect=httpx.ConnectError("Connection refused"))
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client),
            patch("src.scheduler.image_builder.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is False
        assert mock_client.post.call_count == CALLBACK_MAX_RETRIES

    @pytest.mark.asyncio
    async def test_read_timeout_is_retried(self):
        """Read timeout (server accepted but didn't respond) should trigger retries."""
        from src.scheduler.image_builder import _callback_with_retry

        mock_response_ok = MagicMock()
        mock_response_ok.status_code = 200
        mock_response_ok.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(
            side_effect=[httpx.ReadTimeout("Read timed out"), mock_response_ok]
        )
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client),
            patch("src.scheduler.image_builder.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is True

    @pytest.mark.asyncio
    async def test_dns_failure_is_retried(self):
        """DNS resolution failure should trigger retries."""
        from src.scheduler.image_builder import _callback_with_retry

        mock_response_ok = MagicMock()
        mock_response_ok.status_code = 200
        mock_response_ok.raise_for_status = MagicMock()

        mock_client = AsyncMock()
        mock_client.post = AsyncMock(
            side_effect=[httpx.ConnectError("DNS resolution failed"), mock_response_ok]
        )
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with (
            patch("src.scheduler.image_builder.httpx.AsyncClient", return_value=mock_client),
            patch("src.scheduler.image_builder.asyncio.sleep", new_callable=AsyncMock),
        ):
            result = await _callback_with_retry(
                "https://example.com/callback",
                {"build_id": "test-123"},
                secret="test-secret",
            )

        assert result is True


# ---------------------------------------------------------------------------
# SandboxManager: tunnel resolution error handling
# ---------------------------------------------------------------------------


class TestTunnelResolutionErrors:
    """Test that tunnel resolution failures don't crash sandbox creation."""

    @pytest.mark.asyncio
    async def test_create_sandbox_succeeds_when_tunnels_fail(self, monkeypatch):
        """Sandbox creation should succeed even if tunnel resolution fails."""
        sandbox = _make_fake_sandbox_with_tunnels_error("sb-tunnel-test")
        _patch_modal_sandbox_create(monkeypatch, sandbox)

        from src.sandbox.manager import SandboxConfig, SandboxManager

        manager = SandboxManager()
        config = SandboxConfig(
            repo_owner="acme",
            repo_name="repo",
            code_server_enabled=True,
            settings={"terminalEnabled": True},
        )

        handle = await manager.create_sandbox(config)

        assert handle.sandbox_id is not None
        assert handle.modal_object_id == "sb-tunnel-test"
        assert handle.code_server_url is None
        assert handle.ttyd_url is None

    @pytest.mark.asyncio
    async def test_restore_sandbox_succeeds_when_tunnels_fail(self, monkeypatch):
        """Restore should succeed even if tunnel resolution fails."""
        sandbox = _make_fake_sandbox_with_tunnels_error("sb-restore-tunnel")

        monkeypatch.setattr(
            "src.sandbox.manager.modal.Image.from_id", lambda *a, **kw: MagicMock(object_id="img-123")
        )
        _patch_modal_sandbox_create(monkeypatch, sandbox)

        from src.sandbox.manager import SandboxManager

        manager = SandboxManager()
        handle = await manager.restore_from_snapshot(
            snapshot_image_id="img-abc",
            session_config={
                "repo_owner": "acme",
                "repo_name": "repo",
                "session_id": "sess-1",
            },
            code_server_enabled=True,
        )

        assert handle.sandbox_id is not None
        assert handle.code_server_url is None
