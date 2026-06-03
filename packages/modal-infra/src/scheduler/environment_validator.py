"""
Async environment validation worker.

Mirrors scheduler/image_builder.build_repo_image, but instead of snapshotting a
filesystem it runs a repo's declared command phases (install/setup/test/lint/
build) in a clean throwaway sandbox and reports a ValidationReport back to the
control plane.

The validation flow:
1. Control plane POSTs to api_validate_environment with the run dispatch + callback URL
2. api_validate_environment spawns validate_environment.spawn() and returns the sandbox_id
3. validate_environment creates a validation sandbox, streams its stdout until the
   entrypoint emits `validation.complete` (which embeds the report), terminates it,
   and POSTs the result to the callback URL with HMAC auth
4. On infra failure (crash / no completion / timeout) it POSTs a failure envelope

Auth note: the callback is verified by the control plane with verifyModalToken,
which uses MODAL_API_SECRET — so this worker signs callbacks with MODAL_API_SECRET
(via generate_internal_token), NOT INTERNAL_CALLBACK_SECRET. This differs from
image_builder, whose callbacks hit a different worker route that verifies the
INTERNAL_CALLBACK_SECRET.
"""

import asyncio
import json
import os
import time

import httpx

from ..app import (
    app,
    function_image,
    github_app_secrets,
    internal_api_secret,
    validate_control_plane_url,
)
from ..auth import generate_internal_token
from ..log_config import get_logger
from .image_builder import _stream_build_logs

log = get_logger("environment_validator")

# Retry config for callbacks (mirrors image_builder).
CALLBACK_MAX_RETRIES = 3
CALLBACK_BACKOFF_BASE = 2  # seconds: 2, 4, 8

# How long to wait for the sandbox to emit `validation.complete`.
VALIDATION_TIMEOUT_SECONDS = 1800  # 30 minutes


class ValidationError(Exception):
    """Raised when a validation sandbox fails to complete."""

    pass


def _callback_secret() -> str:
    """Get MODAL_API_SECRET for signing the validation callback.

    The control-plane callback route verifies with MODAL_API_SECRET, so the
    callback token must be signed with the same secret.
    """
    secret = os.environ.get("MODAL_API_SECRET")
    if not secret:
        raise RuntimeError("MODAL_API_SECRET not configured")
    return secret


def _generate_clone_token() -> str:
    """Generate a GitHub App install token for git operations. Returns "" on failure."""
    from ..auth import generate_installation_token

    try:
        app_id = os.environ.get("GITHUB_APP_ID")
        private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
        installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")

        if app_id and private_key and installation_id:
            return generate_installation_token(
                app_id=app_id,
                private_key=private_key,
                installation_id=installation_id,
            )
    except Exception as e:
        log.warn("github.token_error", error=str(e))
    return ""


async def _callback_with_retry(
    url: str,
    payload: dict,
    secret: str | None = None,
) -> bool:
    """
    POST a JSON payload to the callback URL with HMAC auth and retries.

    Args:
        url: The callback URL to POST to
        payload: JSON body to send
        secret: MODAL_API_SECRET for auth. If None, reads from env.

    Returns:
        True if the callback succeeded, False if all retries failed
    """
    if secret is None:
        secret = _callback_secret()
    for attempt in range(CALLBACK_MAX_RETRIES):
        try:
            token = generate_internal_token(secret)
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    url,
                    json=payload,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                    },
                )
                response.raise_for_status()
                log.info(
                    "validation_callback.success",
                    url=url,
                    attempt=attempt + 1,
                    status=response.status_code,
                )
                return True
        except Exception as e:
            delay = CALLBACK_BACKOFF_BASE ** (attempt + 1)
            log.warn(
                "validation_callback.retry",
                url=url,
                attempt=attempt + 1,
                max_retries=CALLBACK_MAX_RETRIES,
                delay_s=delay,
                error=str(e),
            )
            if attempt < CALLBACK_MAX_RETRIES - 1:
                await asyncio.sleep(delay)

    log.error("validation_callback.failed", url=url, max_retries=CALLBACK_MAX_RETRIES)
    return False


async def _stream_validation_report(sandbox) -> dict | None:
    """
    Stream sandbox stdout and extract the validation report.

    The entrypoint logs structured JSON lines. We look for the
    `validation.complete` event, which embeds the assembled ValidationReport
    under a `report` field. The sandbox stays alive after emitting it (it awaits
    shutdown_event), so we read the report before terminating.

    Returns:
        The report dict if found, else None (sandbox exited without completing).
    """
    try:
        async for line in sandbox.stdout:
            if "validation.complete" not in line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if entry.get("event") == "validation.complete":
                report = entry.get("report")
                if isinstance(report, dict):
                    return report
    except Exception as e:
        log.warn("validation.stream_error", error=str(e))
    return None


def build_success_payload(
    run_id: str,
    tenant_id: str,
    report: dict,
    provider_image_id: str | None = None,
) -> dict:
    """Assemble the success callback envelope the control plane parses.

    Pure + deterministic so it is unit-testable without a live sandbox.
    Includes provider_image_id only when a composite image was successfully built.
    """
    payload: dict = {
        "run_id": run_id,
        "tenant_id": tenant_id,
        "report": report,
    }
    if provider_image_id:
        payload["provider_image_id"] = provider_image_id
    return payload


def build_failure_payload(run_id: str, tenant_id: str, status: str, error: str) -> dict:
    """Assemble the infra-failure callback envelope (sandbox crash / timeout).

    `status` must be one of "error", "timed_out", or "cancelled" (the
    control-plane contract's failure statuses); any other value is coerced to
    "error". Keeping "cancelled" in the allowed set makes this envelope a strict
    superset of the worker contract so a future Modal-side cancellation path
    preserves the distinct audit signal rather than re-labeling it "error".
    """
    normalized = status if status in ("error", "timed_out", "cancelled") else "error"
    return {
        "run_id": run_id,
        "tenant_id": tenant_id,
        "failure": {"status": normalized, "error": error},
    }


@app.function(
    image=function_image,
    secrets=[internal_api_secret, github_app_secrets],
    timeout=VALIDATION_TIMEOUT_SECONDS + 120,  # grace beyond the sandbox timeout
)
async def validate_environment(
    run_id: str,
    tenant_id: str,
    repo_owner: str,
    repo_name: str,
    callback_url: str = "",
    branch: str | None = None,
    base_image: str | None = None,
    package_manager: str | None = None,
    install_commands: list[str] | None = None,
    setup_commands: list[str] | None = None,
    test_commands: list[str] | None = None,
    lint_commands: list[str] | None = None,
    build_commands: list[str] | None = None,
    present_secrets: list[str] | None = None,
    missing_secrets: list[str] | None = None,
    sandbox_id: str | None = None,
) -> None:
    """
    Async worker: create a validation sandbox, await its report, callback.

    Spawned by api_validate_environment; runs asynchronously. The result is
    reported back to the control plane via the HMAC-authed callback URL.

    `sandbox_id` is pre-generated by the endpoint (so it can return it to the
    worker synchronously) and reused here for the actual sandbox.

    V1 invariant: secret VALUES are never injected into a validation sandbox, so
    this path deliberately takes no user_env_vars — only present/missing secret
    KEY NAMES (echoed back in the report).
    """
    from ..sandbox.manager import SandboxManager

    # Validate callback URL against allowed hosts to prevent SSRF.
    if callback_url and not validate_control_plane_url(callback_url):
        log.error("validation.invalid_callback_url", url=callback_url, run_id=run_id)
        return

    start_time = time.time()
    manager = SandboxManager()

    log.info(
        "validation.start",
        run_id=run_id,
        tenant_id=tenant_id,
        repo_owner=repo_owner,
        repo_name=repo_name,
        branch=branch,
    )

    try:
        clone_token = _generate_clone_token()

        handle = await manager.create_validation_sandbox(
            repo_owner=repo_owner,
            repo_name=repo_name,
            branch=branch,
            clone_token=clone_token,
            install_commands=install_commands,
            setup_commands=setup_commands,
            test_commands=test_commands,
            lint_commands=lint_commands,
            build_commands=build_commands,
            present_secrets=present_secrets,
            missing_secrets=missing_secrets,
            base_image=base_image,
            sandbox_id=sandbox_id,
        )

        # Stream stdout until the entrypoint emits validation.complete.
        try:
            report = await asyncio.wait_for(
                _stream_validation_report(handle.modal_sandbox),
                timeout=VALIDATION_TIMEOUT_SECONDS,
            )
        except TimeoutError:
            report = None
            timed_out = True
        else:
            timed_out = False

        # Best-effort terminate — the sandbox is no longer needed.
        try:
            await handle.modal_sandbox.terminate.aio()
        except Exception as e:
            log.warn("validation.terminate_error", run_id=run_id, error=str(e))

        duration = time.time() - start_time

        if report is None:
            status = "timed_out" if timed_out else "error"
            message = (
                f"validation sandbox did not complete within {VALIDATION_TIMEOUT_SECONDS}s"
                if timed_out
                else "validation sandbox exited without reporting a result"
            )
            log.error(
                "validation.failed",
                run_id=run_id,
                status=status,
                error=message,
                duration_s=round(duration, 1),
            )
            if callback_url:
                await _callback_with_retry(
                    callback_url,
                    build_failure_payload(run_id, tenant_id, status, message),
                )
            return

        log.info(
            "validation.success",
            run_id=run_id,
            command_count=len(report.get("commands", [])),
            partially_passed=report.get("partiallyPassed"),
            duration_s=round(duration, 1),
        )

        # After validation passes, build composite image if a custom base was requested.
        provider_image_id: str | None = None
        if base_image:
            try:
                build_handle = await manager.create_build_sandbox(
                    repo_owner=repo_owner,
                    repo_name=repo_name,
                    default_branch=branch or "main",
                    clone_token=clone_token,
                    user_env_vars=None,  # V1: no secrets in validation
                    base_image=base_image,
                )
                # Wait for build to complete (git clone + setup in IMAGE_BUILD_MODE)
                _build_head_sha, build_complete = await _stream_build_logs(
                    build_handle.modal_sandbox
                )
                if build_complete:
                    image = await build_handle.modal_sandbox.snapshot_filesystem.aio()
                    provider_image_id = image.object_id
                    log.info(
                        "validation.composite_built",
                        run_id=run_id,
                        provider_image_id=provider_image_id,
                    )
                else:
                    log.warn(
                        "validation.composite_build_incomplete",
                        run_id=run_id,
                        base_image=base_image,
                    )
                await build_handle.modal_sandbox.terminate.aio()
            except Exception as e:
                log.error(
                    "validation.composite_build_failed",
                    run_id=run_id,
                    base_image=base_image,
                    error=str(e),
                )
                # Don't fail the overall validation — the base_image fallback still works.

        if callback_url:
            await _callback_with_retry(
                callback_url,
                build_success_payload(run_id, tenant_id, report, provider_image_id),
            )

    except Exception as e:
        duration = time.time() - start_time
        log.error(
            "validation.error",
            run_id=run_id,
            error=str(e),
            duration_s=round(duration, 1),
        )
        if callback_url:
            await _callback_with_retry(
                callback_url,
                build_failure_payload(run_id, tenant_id, "error", str(e)),
            )
