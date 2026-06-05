"""Tests for src/gen_token.py — the developer-facing HMAC token generator.

``get_token`` is a Modal @app.function; ``.local()`` runs the undecorated body.
The function must (1) return a verifiable ``Bearer <ts>.<hmac>`` token signed
with MODAL_API_SECRET, (2) NEVER log the token value (it is a bearer
credential), and (3) surface a configuration error when the secret is absent.
"""

from unittest.mock import patch

import pytest

from sandbox_runtime.auth.internal import AuthConfigurationError, verify_internal_token
from src.gen_token import get_token


class TestGetToken:
    def test_returns_verifiable_bearer_token(self):
        with patch.dict("os.environ", {"MODAL_API_SECRET": "test-secret"}, clear=True):
            result = get_token.local()

        assert result.startswith("Bearer ")
        # The returned token verifies against the same secret it was signed with.
        assert verify_internal_token(result, "test-secret") is True

    def test_token_shape_is_timestamp_dot_hmac(self):
        with patch.dict("os.environ", {"MODAL_API_SECRET": "test-secret"}, clear=True):
            result = get_token.local()

        raw = result.removeprefix("Bearer ")
        timestamp_str, signature = raw.split(".")
        assert timestamp_str.isdigit()
        assert len(signature) == 64  # SHA-256 hex digest

    def test_token_rejected_by_other_secret(self):
        with patch.dict("os.environ", {"MODAL_API_SECRET": "secret-1"}, clear=True):
            result = get_token.local()

        assert verify_internal_token(result, "secret-2") is False

    def test_does_not_log_the_token(self):
        """The structured log line must carry a redacted marker, not the token."""
        with (
            patch.dict("os.environ", {"MODAL_API_SECRET": "test-secret"}, clear=True),
            patch("src.gen_token.log") as mock_log,
        ):
            result = get_token.local()

        token_value = result.removeprefix("Bearer ")
        mock_log.info.assert_called_once()
        # Event name plus kwargs must not contain the real signed token.
        logged = repr(mock_log.info.call_args)
        assert token_value not in logged
        assert mock_log.info.call_args.kwargs.get("token") == "Bearer <redacted>"

    def test_raises_when_secret_missing(self):
        with (
            patch.dict("os.environ", {}, clear=True),
            pytest.raises(AuthConfigurationError),
        ):
            get_token.local()
