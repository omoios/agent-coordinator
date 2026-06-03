"""Tests for entrypoint VALIDATION_MODE: per-command shaping, report assembly, redaction.

These exercise the pure(ish) assembly helpers on SandboxSupervisor that build the
camelCase ValidationReport the control plane parses. No live Modal / sandbox needed.
"""

import json
import os
from unittest.mock import AsyncMock, MagicMock, patch

import pytest


@pytest.fixture
def validation_env():
    """Env vars for a validation-mode supervisor with command lists set."""
    return {
        "SANDBOX_ID": "validate-acme-repo-123",
        "REPO_OWNER": "acme",
        "REPO_NAME": "my-repo",
        "SESSION_CONFIG": "{}",
        "VALIDATION_MODE": "true",
        "VALIDATION_INSTALL_COMMANDS": json.dumps(["pnpm install"]),
        "VALIDATION_SETUP_COMMANDS": json.dumps([]),
        "VALIDATION_TEST_COMMANDS": json.dumps(["pnpm test"]),
        "VALIDATION_LINT_COMMANDS": json.dumps(["pnpm lint"]),
        "VALIDATION_BUILD_COMMANDS": json.dumps(["pnpm build"]),
        "VALIDATION_PRESENT_SECRETS": json.dumps(["DATABASE_URL"]),
        "VALIDATION_MISSING_SECRETS": json.dumps(["STRIPE_KEY"]),
    }


def _make_supervisor(env_vars: dict):
    with patch.dict(os.environ, env_vars, clear=False):
        from agent_coordinator_sandbox_runtime.entrypoint import SandboxSupervisor

        return SandboxSupervisor()


class TestCollectValidationCommands:
    """_collect_validation_commands reads the per-phase env lists in order."""

    def test_collects_in_phase_order(self, validation_env):
        sup = _make_supervisor(validation_env)
        with patch.dict(os.environ, validation_env, clear=False):
            pairs = sup._collect_validation_commands()
        assert pairs == [
            ("install", "pnpm install"),
            ("test", "pnpm test"),
            ("lint", "pnpm lint"),
            ("build", "pnpm build"),
        ]

    def test_skips_empty_and_blank(self, validation_env):
        env = {
            **validation_env,
            "VALIDATION_INSTALL_COMMANDS": json.dumps(["", "  ", "npm ci"]),
            "VALIDATION_TEST_COMMANDS": json.dumps([]),
            "VALIDATION_LINT_COMMANDS": json.dumps([]),
            "VALIDATION_BUILD_COMMANDS": json.dumps([]),
        }
        sup = _make_supervisor(env)
        with patch.dict(os.environ, env, clear=False):
            pairs = sup._collect_validation_commands()
        assert pairs == [("install", "npm ci")]

    def test_bad_json_yields_empty(self, validation_env):
        env = {**validation_env, "VALIDATION_INSTALL_COMMANDS": "not-json"}
        sup = _make_supervisor(env)
        with patch.dict(os.environ, env, clear=False):
            pairs = sup._collect_validation_commands()
        # install dropped (bad json), other phases still parsed
        assert ("install", "pnpm install") not in pairs
        assert ("test", "pnpm test") in pairs


class TestBuildValidationReport:
    """_build_validation_report produces the exact camelCase contract shape."""

    def test_all_v1_flags_and_secret_echo(self, validation_env):
        sup = _make_supervisor(validation_env)
        cmds = [
            {"phase": "install", "command": "pnpm install", "exitCode": 0, "durationMs": 5, "outputTail": ""},
        ]
        with patch.dict(os.environ, validation_env, clear=False):
            report = sup._build_validation_report(cmds)

        assert report["commands"] == cmds
        assert report["servicesStarted"] is False
        assert report["servicesMocked"] is False
        assert report["secretsPresent"] == ["DATABASE_URL"]
        assert report["secretsMissing"] == ["STRIPE_KEY"]
        assert report["generatedFilesUsed"] == []
        assert report["testsSkipped"] is False
        assert report["smokePassed"] is False

    def test_partially_passed_true_on_mixed(self, validation_env):
        sup = _make_supervisor(validation_env)
        cmds = [
            {"phase": "install", "command": "i", "exitCode": 0, "durationMs": 1, "outputTail": ""},
            {"phase": "test", "command": "t", "exitCode": 1, "durationMs": 1, "outputTail": ""},
        ]
        with patch.dict(os.environ, validation_env, clear=False):
            report = sup._build_validation_report(cmds)
        assert report["partiallyPassed"] is True

    def test_partially_passed_false_on_all_pass(self, validation_env):
        sup = _make_supervisor(validation_env)
        cmds = [
            {"phase": "install", "command": "i", "exitCode": 0, "durationMs": 1, "outputTail": ""},
            {"phase": "test", "command": "t", "exitCode": 0, "durationMs": 1, "outputTail": ""},
        ]
        with patch.dict(os.environ, validation_env, clear=False):
            report = sup._build_validation_report(cmds)
        assert report["partiallyPassed"] is False

    def test_partially_passed_false_on_all_fail(self, validation_env):
        sup = _make_supervisor(validation_env)
        cmds = [
            {"phase": "install", "command": "i", "exitCode": 2, "durationMs": 1, "outputTail": ""},
            {"phase": "test", "command": "t", "exitCode": 1, "durationMs": 1, "outputTail": ""},
        ]
        with patch.dict(os.environ, validation_env, clear=False):
            report = sup._build_validation_report(cmds)
        assert report["partiallyPassed"] is False

    def test_partially_passed_false_on_empty(self, validation_env):
        sup = _make_supervisor(validation_env)
        with patch.dict(os.environ, validation_env, clear=False):
            report = sup._build_validation_report([])
        assert report["partiallyPassed"] is False
        assert report["commands"] == []

    def test_missing_secret_env_defaults_to_empty(self, validation_env):
        env = {k: v for k, v in validation_env.items() if not k.startswith("VALIDATION_PRESENT")}
        env.pop("VALIDATION_MISSING_SECRETS", None)
        sup = _make_supervisor(env)
        with patch.dict(os.environ, env, clear=False):
            # Clear inherited values so the defaults are exercised.
            os.environ.pop("VALIDATION_PRESENT_SECRETS", None)
            os.environ.pop("VALIDATION_MISSING_SECRETS", None)
            report = sup._build_validation_report([])
        assert report["secretsPresent"] == []
        assert report["secretsMissing"] == []


class TestValidationCommandShape:
    """_run_validation_command captures the per-command camelCase shape."""

    @pytest.mark.asyncio
    async def test_captures_exit_code_and_tail(self, validation_env, tmp_path):
        sup = _make_supervisor(validation_env)
        sup.repo_path = tmp_path  # exists → used as cwd

        mock_proc = MagicMock()
        mock_proc.returncode = 0
        mock_proc.communicate = AsyncMock(return_value=(b"line1\nline2\n", b""))

        with patch(
            "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec",
            new=AsyncMock(return_value=mock_proc),
        ), patch.dict(os.environ, validation_env, clear=False):
            result = await sup._run_validation_command("install", "pnpm install")

        assert result["phase"] == "install"
        assert result["command"] == "pnpm install"
        assert result["exitCode"] == 0
        assert isinstance(result["durationMs"], int)
        assert "line2" in result["outputTail"]

    @pytest.mark.asyncio
    async def test_nonzero_exit_is_recorded_not_raised(self, validation_env, tmp_path):
        sup = _make_supervisor(validation_env)
        sup.repo_path = tmp_path

        mock_proc = MagicMock()
        mock_proc.returncode = 1
        mock_proc.communicate = AsyncMock(return_value=(b"boom", b""))

        with patch(
            "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec",
            new=AsyncMock(return_value=mock_proc),
        ), patch.dict(os.environ, validation_env, clear=False):
            result = await sup._run_validation_command("test", "pnpm test")

        assert result["exitCode"] == 1
        assert "boom" in result["outputTail"]

    @pytest.mark.asyncio
    async def test_timeout_kills_process_group(self, validation_env, tmp_path):
        """On timeout, SIGKILL the whole process group (not just bash) and bound
        the post-kill drain so an orphan holding stdout can't block forever."""
        sup = _make_supervisor(validation_env)
        sup.repo_path = tmp_path

        mock_proc = MagicMock()
        mock_proc.pid = 4242
        mock_proc.returncode = None
        mock_proc.communicate = AsyncMock(side_effect=TimeoutError())
        mock_proc.stdout = MagicMock()
        mock_proc.stdout.read = AsyncMock(return_value=b"partial output")
        mock_proc.wait = AsyncMock(return_value=None)

        with patch(
            "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec",
            new=AsyncMock(return_value=mock_proc),
        ), patch(
            "agent_coordinator_sandbox_runtime.entrypoint.os.getpgid",
            return_value=4242,
        ) as mock_getpgid, patch(
            "agent_coordinator_sandbox_runtime.entrypoint.os.killpg",
        ) as mock_killpg, patch.dict(
            os.environ, validation_env, clear=False
        ):
            result = await sup._run_validation_command("test", "pnpm test")

        mock_getpgid.assert_called_once_with(4242)
        mock_killpg.assert_called_once()
        assert mock_killpg.call_args.args[0] == 4242
        assert result["exitCode"] == 124
        assert "partial output" in result["outputTail"]

    @pytest.mark.asyncio
    async def test_timeout_starts_new_session(self, validation_env, tmp_path):
        """The child is spawned in its own session so the group kill can reach it."""
        sup = _make_supervisor(validation_env)
        sup.repo_path = tmp_path

        mock_proc = MagicMock()
        mock_proc.returncode = 0
        mock_proc.communicate = AsyncMock(return_value=(b"ok", b""))

        exec_mock = AsyncMock(return_value=mock_proc)
        with patch(
            "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec",
            new=exec_mock,
        ), patch.dict(os.environ, validation_env, clear=False):
            await sup._run_validation_command("test", "pnpm test")

        assert exec_mock.call_args.kwargs.get("start_new_session") is True


class TestValidationRedaction:
    """_validation_redact masks secret-shaped env values and inline creds."""

    def test_masks_secret_named_env_value(self, validation_env):
        env = {**validation_env, "NPM_TOKEN": "supersecrettoken123"}
        sup = _make_supervisor(env)
        with patch.dict(os.environ, env, clear=False):
            out = sup._validation_redact("leaked supersecrettoken123 here")
        assert "supersecrettoken123" not in out
        assert "***" in out

    def test_masks_inline_url_credentials(self, validation_env):
        sup = _make_supervisor(validation_env)
        with patch.dict(os.environ, validation_env, clear=False):
            out = sup._validation_redact("cloning https://x-access-token:abc@github.com/a/b.git")
        assert "x-access-token:abc@" not in out
        assert "***@github.com" in out

    def test_does_not_mask_short_or_nonsecret(self, validation_env):
        env = {**validation_env, "PUBLIC_HOST": "example.com"}
        sup = _make_supervisor(env)
        with patch.dict(os.environ, env, clear=False):
            out = sup._validation_redact("connecting to example.com")
        assert "example.com" in out  # not a secret-named var → untouched
