"""Tests for auth/github_token.py — the shared GitHub App clone-token helper.

The helper reads GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY /
GITHUB_APP_INSTALLATION_ID from the environment and delegates to the low-level
``generate_installation_token`` (re-exported via ``src.auth``). It returns the
token on success, ``None`` when credentials are missing or generation fails.
"""

from unittest.mock import patch

import pytest

from src.auth.github_token import generate_clone_token_from_env

_ALL_CREDS = {
    "GITHUB_APP_ID": "app-123",
    "GITHUB_APP_PRIVATE_KEY": "-----BEGIN KEY-----",
    "GITHUB_APP_INSTALLATION_ID": "inst-456",
}


class TestGenerateCloneTokenFromEnv:
    def test_returns_token_when_all_creds_present(self):
        with (
            patch.dict("os.environ", _ALL_CREDS, clear=True),
            patch(
                "src.auth.generate_installation_token",
                return_value="ghs_token_abc",
            ) as mock_gen,
        ):
            token = generate_clone_token_from_env()

        assert token == "ghs_token_abc"
        mock_gen.assert_called_once_with(
            app_id="app-123",
            private_key="-----BEGIN KEY-----",
            installation_id="inst-456",
        )

    @pytest.mark.parametrize("missing_key", list(_ALL_CREDS.keys()))
    def test_returns_none_when_any_cred_missing(self, missing_key):
        env = {k: v for k, v in _ALL_CREDS.items() if k != missing_key}
        with (
            patch.dict("os.environ", env, clear=True),
            patch("src.auth.generate_installation_token") as mock_gen,
        ):
            token = generate_clone_token_from_env()

        assert token is None
        # When a credential is missing we must NOT attempt generation.
        mock_gen.assert_not_called()

    def test_returns_none_when_no_creds_at_all(self):
        with (
            patch.dict("os.environ", {}, clear=True),
            patch("src.auth.generate_installation_token") as mock_gen,
        ):
            token = generate_clone_token_from_env()

        assert token is None
        mock_gen.assert_not_called()

    def test_returns_none_when_generation_raises(self):
        with (
            patch.dict("os.environ", _ALL_CREDS, clear=True),
            patch(
                "src.auth.generate_installation_token",
                side_effect=RuntimeError("crypto boom"),
            ),
        ):
            # Must swallow the exception (public repos clone without a token).
            token = generate_clone_token_from_env()

        assert token is None

    def test_empty_string_cred_treated_as_missing(self):
        env = dict(_ALL_CREDS)
        env["GITHUB_APP_PRIVATE_KEY"] = ""
        with (
            patch.dict("os.environ", env, clear=True),
            patch("src.auth.generate_installation_token") as mock_gen,
        ):
            token = generate_clone_token_from_env()

        assert token is None
        mock_gen.assert_not_called()
