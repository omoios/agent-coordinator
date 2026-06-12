"""Shared callback-retry logic for scheduler modules.

``image_builder`` and ``environment_validator`` both POST a JSON payload to a
control-plane callback URL with HMAC auth and exponential-backoff retries. The
only differences were the signing secret (``INTERNAL_CALLBACK_SECRET`` vs
``MODAL_API_SECRET``) and the log-event prefix. Both are now parameters here.

Callers resolve and pass their own secret — the helper is secret-agnostic — so
the secret source stays visible at the call site rather than hidden in a
default. The retry loop, HTTP call, and structured logging live here once.
"""

from __future__ import annotations

import asyncio
import json

import httpx

from ..auth import generate_internal_token
from ..log_config import get_logger

log = get_logger("scheduler.callback")

# Retry config for callbacks.
CALLBACK_MAX_RETRIES = 3
CALLBACK_BACKOFF_BASE = 2  # seconds: 2, 4, 8


async def post_with_retry(
    url: str,
    payload: dict,
    secret: str,
    log_prefix: str = "callback",
) -> bool:
    """POST a JSON payload to the callback URL with HMAC auth and retries.

    Args:
        url: The callback URL to POST to.
        payload: JSON body to send.
        secret: HMAC signing secret for auth (required — no default).
        log_prefix: Prefix for log event names (e.g. ``"image_builder"`` emits
            ``"image_builder.success"``). Defaults to ``"callback"``.

    Returns:
        True if the callback succeeded, False if all retries failed.
    """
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
                    f"{log_prefix}.success",
                    url=url,
                    attempt=attempt + 1,
                    status=response.status_code,
                )
                return True
        except Exception as e:
            delay = CALLBACK_BACKOFF_BASE ** (attempt + 1)
            log.warn(
                f"{log_prefix}.retry",
                url=url,
                attempt=attempt + 1,
                max_retries=CALLBACK_MAX_RETRIES,
                delay_s=delay,
                error=str(e),
            )
            if attempt < CALLBACK_MAX_RETRIES - 1:
                await asyncio.sleep(delay)

    log.error(
        f"{log_prefix}.failed",
        url=url,
        max_retries=CALLBACK_MAX_RETRIES,
    )
    return False


async def _stream_build_logs(sandbox) -> tuple[str, bool]:
    """
    Stream sandbox stdout and extract build results.

    The entrypoint logs structured JSON lines. We look for:
    - event="git.sync_complete" with "head_sha" field
    - event="image_build.complete" to know the build finished

    The sandbox stays alive after logging image_build.complete (it awaits
    shutdown_event), so we can snapshot_filesystem() while it's still running.

    Returns:
        (head_sha, build_complete) tuple. head_sha is empty string if not found.
    """
    head_sha = ""
    try:
        async for line in sandbox.stdout:
            if "git.sync_complete" not in line and "image_build.complete" not in line:
                continue
            try:
                entry = json.loads(line)
                event = entry.get("event", "")
                if event == "git.sync_complete" and entry.get("head_sha"):
                    head_sha = entry["head_sha"]
                elif event == "image_build.complete":
                    return head_sha, True
            except json.JSONDecodeError:
                continue
    except Exception as e:
        log.warn("build.stream_error", error=str(e))
    return head_sha, False
