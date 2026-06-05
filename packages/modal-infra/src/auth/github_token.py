"""Shared helper for reading GitHub App credentials from env and generating a clone token.

Four sites previously duplicated the same env-var-reading wrapper around the
low-level ``generate_installation_token`` (functions.py inline, web_api's
``_resolve_clone_token`` fallback, and both scheduler ``_generate_clone_token``
copies). This module is the single source of truth for that wrapper.

The low-level token generator lives in ``sandbox_runtime.auth`` (re-exported via
``..auth``); what is shared here is only the read-from-environment policy and the
log-and-continue error handling.
"""

from __future__ import annotations

import os

from ..log_config import get_logger

log = get_logger("github_token")


def generate_clone_token_from_env() -> str | None:
    """Generate a short-lived GitHub App installation token from environment.

    Reads ``GITHUB_APP_ID`` / ``GITHUB_APP_PRIVATE_KEY`` /
    ``GITHUB_APP_INSTALLATION_ID`` from ``os.environ``.

    Returns:
        The token string on success.
        ``None`` if any credential env var is missing (caller should skip auth)
        or if token generation fails (logged as a non-fatal warning — public
        repos can clone without a token).
    """
    # Lazy import so the heavy crypto dependency is only loaded when a token is
    # actually requested, mirroring the original call sites.
    from ..auth import generate_installation_token

    try:
        app_id = os.environ.get("GITHUB_APP_ID")
        private_key = os.environ.get("GITHUB_APP_PRIVATE_KEY")
        installation_id = os.environ.get("GITHUB_APP_INSTALLATION_ID")

        if not app_id or not private_key or not installation_id:
            return None

        return generate_installation_token(
            app_id=app_id,
            private_key=private_key,
            installation_id=installation_id,
        )
    except Exception as e:
        log.warn("github.token_error", exc=e)
        return None
