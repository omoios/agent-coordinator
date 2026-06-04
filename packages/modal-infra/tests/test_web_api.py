"""Tests for src/web_api.py — the 8 HTTP endpoints.

The endpoints are Modal @app.function + @fastapi_endpoint wrapped; ``.local()``
runs the undecorated body so we can exercise auth gating, URL validation,
parameter validation, happy paths (with a mocked SandboxManager / spawn), and
error wrapping without a live Modal container.

Auth and URL validation are module-level helpers (``require_auth`` /
``require_valid_control_plane_url``), so they are patched per-test with
``patch.object``. The SandboxManager and the async spawn workers are imported
*inside* each endpoint's try block, so they are patched at their definition
module.
"""

from contextlib import contextmanager
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

import src.web_api as web_api

_VALID_HOST = "localhost:8789"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    """Seed the env web_api's auth + URL validation read from."""
    monkeypatch.setenv("MODAL_API_SECRET", "test-secret-123")
    monkeypatch.setenv("INTERNAL_CALLBACK_SECRET", "test-callback-456")
    monkeypatch.setenv("ALLOWED_CONTROL_PLANE_HOSTS", f"{_VALID_HOST},test.workers.dev")


@contextmanager
def _no_auth_no_url():
    """Bypass auth + URL validation so other behavior can be exercised."""
    with (
        patch.object(web_api, "require_auth"),
        patch.object(web_api, "require_valid_control_plane_url"),
    ):
        yield


def _fake_handle():
    handle = MagicMock()
    handle.sandbox_id = "sb-test-123"
    handle.modal_object_id = "mo-abc"
    handle.status = MagicMock(value="running")
    handle.created_at = 1700000000.0
    handle.code_server_url = None
    handle.code_server_password = None
    handle.ttyd_url = None
    handle.tunnel_urls = {}
    return handle


@contextmanager
def _patched_manager(method: str, **attrs):
    """Patch SandboxManager so the named method returns a fake handle (or as configured)."""
    manager = MagicMock()
    for name, value in attrs.items():
        setattr(manager, name, value)
    with patch("src.sandbox.manager.SandboxManager", return_value=manager):
        yield manager


# --------------------------------------------------------------------------- #
# api_health
# --------------------------------------------------------------------------- #
class TestApiHealth:
    def test_returns_healthy(self):
        result = web_api.api_health.local()
        assert result["success"] is True
        assert result["data"]["status"] == "healthy"
        assert result["data"]["service"] == "open-inspect-modal"


# --------------------------------------------------------------------------- #
# Auth gating — every non-health endpoint rejects a missing token.
# --------------------------------------------------------------------------- #
class TestAuthGating:
    @pytest.mark.asyncio
    async def test_create_sandbox_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_create_sandbox.local(
                request={"repo_owner": "a", "repo_name": "b"}, authorization=None
            )
        assert exc.value.status_code == 401

    @pytest.mark.asyncio
    async def test_warm_sandbox_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_warm_sandbox.local(
                request={"repo_owner": "a", "repo_name": "b"}, authorization=None
            )
        assert exc.value.status_code == 401

    @pytest.mark.asyncio
    async def test_snapshot_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_snapshot_sandbox.local(
                request={"sandbox_id": "sb-1"}, authorization=None
            )
        assert exc.value.status_code == 401

    @pytest.mark.asyncio
    async def test_restore_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_restore_sandbox.local(
                request={"snapshot_image_id": "im-1"}, authorization=None
            )
        assert exc.value.status_code == 401

    @pytest.mark.asyncio
    async def test_build_repo_image_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_build_repo_image.local(
                request={"repo_owner": "a", "repo_name": "b", "build_id": "x"},
                authorization=None,
            )
        assert exc.value.status_code == 401

    @pytest.mark.asyncio
    async def test_validate_environment_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_validate_environment.local(
                request={"run_id": "r", "tenant_id": "t"}, authorization=None
            )
        assert exc.value.status_code == 401

    @pytest.mark.asyncio
    async def test_delete_provider_image_missing_auth(self):
        with pytest.raises(HTTPException) as exc:
            await web_api.api_delete_provider_image.local(
                request={"provider_image_id": "im-1"}, authorization=None
            )
        assert exc.value.status_code == 401


# --------------------------------------------------------------------------- #
# URL validation (SSRF protection) — incl. the api_build_repo_image gap fix.
# --------------------------------------------------------------------------- #
class TestUrlValidation:
    @pytest.mark.asyncio
    async def test_create_sandbox_rejects_bad_url(self):
        with patch.object(web_api, "require_auth"):
            with pytest.raises(HTTPException) as exc:
                await web_api.api_create_sandbox.local(
                    request={
                        "repo_owner": "a",
                        "repo_name": "b",
                        "control_plane_url": "http://evil.com/hook",
                    },
                    authorization="Bearer x",
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_build_repo_image_rejects_bad_callback_url(self):
        """The gap fix: api_build_repo_image must reject an unlisted callback host."""
        with patch.object(web_api, "require_auth"):
            with pytest.raises(HTTPException) as exc:
                await web_api.api_build_repo_image.local(
                    request={
                        "repo_owner": "a",
                        "repo_name": "b",
                        "build_id": "build-1",
                        "callback_url": "http://evil.com/hook",
                    },
                    authorization="Bearer x",
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_build_repo_image_rejects_before_spawn(self):
        """A bad callback URL must short-circuit BEFORE the builder is spawned."""
        builder = MagicMock()
        builder.spawn.aio = AsyncMock()
        with (
            patch.object(web_api, "require_auth"),
            patch("src.scheduler.image_builder.build_repo_image", builder),
        ):
            with pytest.raises(HTTPException):
                await web_api.api_build_repo_image.local(
                    request={
                        "repo_owner": "a",
                        "repo_name": "b",
                        "build_id": "build-1",
                        "callback_url": "http://evil.com/hook",
                    },
                    authorization="Bearer x",
                )
        builder.spawn.aio.assert_not_called()

    @pytest.mark.asyncio
    async def test_validate_environment_rejects_bad_callback_url(self):
        with patch.object(web_api, "require_auth"):
            with pytest.raises(HTTPException) as exc:
                await web_api.api_validate_environment.local(
                    request={
                        "run_id": "r",
                        "tenant_id": "t",
                        "repo_owner": "a",
                        "repo_name": "b",
                        "callback_url": "http://evil.com/hook",
                    },
                    authorization="Bearer x",
                )
        assert exc.value.status_code == 400


# --------------------------------------------------------------------------- #
# Parameter validation
# --------------------------------------------------------------------------- #
class TestParameterValidation:
    @pytest.mark.asyncio
    async def test_snapshot_requires_sandbox_id(self):
        with patch.object(web_api, "require_auth"):
            with pytest.raises(HTTPException) as exc:
                await web_api.api_snapshot_sandbox.local(
                    request={}, authorization="Bearer x"
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_restore_requires_snapshot_image_id(self):
        with _no_auth_no_url():
            with pytest.raises(HTTPException) as exc:
                await web_api.api_restore_sandbox.local(
                    request={"control_plane_url": f"http://{_VALID_HOST}"},
                    authorization="Bearer x",
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_build_repo_image_requires_repo_raises_400(self):
        with _no_auth_no_url():
            with pytest.raises(HTTPException) as exc:
                await web_api.api_build_repo_image.local(
                    request={"build_id": "build-1"}, authorization="Bearer x"
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_build_repo_image_requires_build_id(self):
        with _no_auth_no_url():
            with pytest.raises(HTTPException) as exc:
                await web_api.api_build_repo_image.local(
                    request={"repo_owner": "a", "repo_name": "b"},
                    authorization="Bearer x",
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_validate_environment_requires_run_and_tenant(self):
        with _no_auth_no_url():
            with pytest.raises(HTTPException) as exc:
                await web_api.api_validate_environment.local(
                    request={"repo_owner": "a", "repo_name": "b"},
                    authorization="Bearer x",
                )
        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_delete_provider_image_requires_id(self):
        with patch.object(web_api, "require_auth"):
            with pytest.raises(HTTPException) as exc:
                await web_api.api_delete_provider_image.local(
                    request={}, authorization="Bearer x"
                )
        assert exc.value.status_code == 400


# --------------------------------------------------------------------------- #
# Happy paths (mocked dependencies)
# --------------------------------------------------------------------------- #
class TestHappyPaths:
    @pytest.mark.asyncio
    async def test_create_sandbox_success(self):
        handle = _fake_handle()
        with _no_auth_no_url(), _patched_manager(
            "create_sandbox", create_sandbox=AsyncMock(return_value=handle)
        ):
            with patch.object(web_api, "_resolve_clone_token", return_value="tok"):
                result = await web_api.api_create_sandbox.local(
                    request={
                        "session_id": "s-1",
                        "repo_owner": "a",
                        "repo_name": "b",
                        "control_plane_url": f"http://{_VALID_HOST}",
                        "sandbox_auth_token": "auth",
                    },
                    authorization="Bearer x",
                )
        assert result["success"] is True
        assert result["data"]["sandbox_id"] == "sb-test-123"

    @pytest.mark.asyncio
    async def test_warm_sandbox_success(self):
        handle = _fake_handle()
        with _no_auth_no_url(), _patched_manager(
            "warm_sandbox", warm_sandbox=AsyncMock(return_value=handle)
        ):
            result = await web_api.api_warm_sandbox.local(
                request={
                    "repo_owner": "a",
                    "repo_name": "b",
                    "control_plane_url": f"http://{_VALID_HOST}",
                },
                authorization="Bearer x",
            )
        assert result["success"] is True
        assert result["data"]["sandbox_id"] == "sb-test-123"

    @pytest.mark.asyncio
    async def test_snapshot_success(self):
        handle = _fake_handle()
        manager_kwargs = {
            "get_sandbox_by_id": AsyncMock(return_value=handle),
            "take_snapshot": MagicMock(return_value="im-snap-1"),
        }
        with patch.object(web_api, "require_auth"), _patched_manager(
            "take_snapshot", **manager_kwargs
        ):
            result = await web_api.api_snapshot_sandbox.local(
                request={"sandbox_id": "sb-1", "session_id": "s-1"},
                authorization="Bearer x",
            )
        assert result["success"] is True
        assert result["data"]["image_id"] == "im-snap-1"

    @pytest.mark.asyncio
    async def test_snapshot_unknown_sandbox_returns_404(self):
        with patch.object(web_api, "require_auth"), _patched_manager(
            "get_sandbox_by_id", get_sandbox_by_id=AsyncMock(return_value=None)
        ):
            with pytest.raises(HTTPException) as exc:
                await web_api.api_snapshot_sandbox.local(
                    request={"sandbox_id": "missing"}, authorization="Bearer x"
                )
        assert exc.value.status_code == 404

    @pytest.mark.asyncio
    async def test_restore_success(self):
        handle = _fake_handle()
        with _no_auth_no_url(), _patched_manager(
            "restore_from_snapshot",
            restore_from_snapshot=AsyncMock(return_value=handle),
        ):
            with patch.object(web_api, "_resolve_clone_token", return_value="tok"):
                result = await web_api.api_restore_sandbox.local(
                    request={
                        "snapshot_image_id": "im-1",
                        "session_config": {"session_id": "s-1"},
                        "sandbox_id": "sb-1",
                        "control_plane_url": f"http://{_VALID_HOST}",
                        "sandbox_auth_token": "auth",
                    },
                    authorization="Bearer x",
                )
        assert result["success"] is True
        assert result["data"]["sandbox_id"] == "sb-test-123"

    @pytest.mark.asyncio
    async def test_build_repo_image_spawns(self):
        builder = MagicMock()
        builder.spawn.aio = AsyncMock()
        with _no_auth_no_url(), patch(
            "src.scheduler.image_builder.build_repo_image", builder
        ):
            result = await web_api.api_build_repo_image.local(
                request={
                    "repo_owner": "a",
                    "repo_name": "b",
                    "build_id": "build-1",
                    "callback_url": f"http://{_VALID_HOST}/cb",
                },
                authorization="Bearer x",
            )
        assert result["success"] is True
        assert result["data"]["build_id"] == "build-1"
        builder.spawn.aio.assert_called_once()

    @pytest.mark.asyncio
    async def test_validate_environment_spawns(self):
        validator = MagicMock()
        validator.spawn.aio = AsyncMock()
        with _no_auth_no_url(), patch(
            "src.scheduler.environment_validator.validate_environment", validator
        ):
            result = await web_api.api_validate_environment.local(
                request={
                    "run_id": "r-1",
                    "tenant_id": "t-1",
                    "repo_owner": "a",
                    "repo_name": "b",
                    "callback_url": f"http://{_VALID_HOST}/cb",
                },
                authorization="Bearer x",
            )
        assert "sandbox_id" in result
        assert result["sandbox_id"].startswith("validate-a-b-")
        validator.spawn.aio.assert_called_once()

    @pytest.mark.asyncio
    async def test_delete_provider_image_success(self):
        with patch.object(web_api, "require_auth"):
            result = await web_api.api_delete_provider_image.local(
                request={"provider_image_id": "im-old-1"}, authorization="Bearer x"
            )
        assert result["success"] is True
        assert result["data"]["provider_image_id"] == "im-old-1"
        assert result["data"]["deleted"] is True


# --------------------------------------------------------------------------- #
# Error wrapping — unexpected exceptions become {"success": False, ...}.
# --------------------------------------------------------------------------- #
class TestErrorWrapping:
    @pytest.mark.asyncio
    async def test_create_sandbox_wraps_manager_error(self):
        with _no_auth_no_url(), _patched_manager(
            "create_sandbox",
            create_sandbox=AsyncMock(side_effect=RuntimeError("modal down")),
        ):
            with patch.object(web_api, "_resolve_clone_token", return_value="tok"):
                result = await web_api.api_create_sandbox.local(
                    request={
                        "session_id": "s-1",
                        "repo_owner": "a",
                        "repo_name": "b",
                        "control_plane_url": f"http://{_VALID_HOST}",
                        "sandbox_auth_token": "auth",
                    },
                    authorization="Bearer x",
                )
        assert result["success"] is False
        assert "modal down" in result["error"]

    @pytest.mark.asyncio
    async def test_warm_sandbox_wraps_manager_error(self):
        with _no_auth_no_url(), _patched_manager(
            "warm_sandbox",
            warm_sandbox=AsyncMock(side_effect=RuntimeError("boom")),
        ):
            result = await web_api.api_warm_sandbox.local(
                request={
                    "repo_owner": "a",
                    "repo_name": "b",
                    "control_plane_url": f"http://{_VALID_HOST}",
                },
                authorization="Bearer x",
            )
        assert result["success"] is False
        assert "boom" in result["error"]
