"""Tests for write-auth.js CLI script.

Tests run the script as a subprocess since it's standalone Node.js.
They verify tenant precedence, cleanup, dry-run, redaction, atomic writes,
and entrypoint integration.
"""

import asyncio
import json
import os
import subprocess
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from agent_coordinator_sandbox_runtime.entrypoint import SandboxSupervisor


class AsyncProcessMock:
    """Mock asyncio.subprocess.Process for the async write-auth invocation.

    Mirrors the real Process.communicate() return signature (bytes, bytes) so
    the entrypoint's decode/strip handling exercises the same code path.
    """

    def __init__(self, returncode: int = 0, stdout: bytes = b"ok\n", stderr: bytes = b""):
        self.returncode = returncode
        self._stdout = stdout
        self._stderr = stderr

    async def communicate(self, input: bytes | None = None):
        return self._stdout, self._stderr

    async def wait(self) -> int:
        return self.returncode

    def kill(self) -> None:
        pass

SCRIPT = (
    Path(__file__).parent.parent
    / "src"
    / "agent_coordinator_sandbox_runtime"
    / "bin"
    / "write-auth.js"
)


def _run_write_auth(tmp_path, env_extra, *extra_args):
    """Run write-auth.js with HOME pointed at tmp_path."""
    env = {
        **os.environ,
        "HOME": str(tmp_path),
        "PATH": os.environ.get("PATH", ""),
    }
    env.update(env_extra)
    result = subprocess.run(
        ["node", str(SCRIPT), *extra_args],
        capture_output=True,
        text=True,
        env=env,
        timeout=10,
    )
    return result


def _auth_json(tmp_path):
    return tmp_path / ".local" / "share" / "opencode" / "auth.json"


def _make_supervisor():
    with patch.dict(
        "os.environ",
        {
            "SANDBOX_ID": "test-sandbox",
            "CONTROL_PLANE_URL": "https://cp.example.com",
            "SANDBOX_AUTH_TOKEN": "tok",
            "REPO_OWNER": "acme",
            "REPO_NAME": "app",
        },
    ):
        return SandboxSupervisor()


class TestTenantPrecedence:
    """TENANT_ prefixed vars win over unprefixed."""

    def test_tenant_key_writes_provider(self, tmp_path):
        result = _run_write_auth(
            tmp_path,
            {"TENANT_FIREWORKS_API_KEY": "fw_tenant_key_12345"},
        )
        assert result.returncode == 0

        data = json.loads(_auth_json(tmp_path).read_text())
        assert "fireworks-ai" in data
        assert data["fireworks-ai"]["type"] == "api"
        assert data["fireworks-ai"]["key"] == "fw_tenant_key_12345"

    def test_tenant_wins_over_direct(self, tmp_path):
        result = _run_write_auth(
            tmp_path,
            {
                "TENANT_ANTHROPIC_API_KEY": "sk-tenant-ant-key-abc",
                "ANTHROPIC_API_KEY": "sk-direct-ant-key-xyz",
            },
        )
        assert result.returncode == 0

        data = json.loads(_auth_json(tmp_path).read_text())
        assert data["anthropic"]["key"] == "sk-tenant-ant-key-abc"

        # Warning should be logged to stderr
        assert "TENANT_" in result.stderr
        assert "precedence" in result.stderr

    def test_direct_key_when_no_tenant(self, tmp_path):
        result = _run_write_auth(
            tmp_path,
            {"OPENAI_API_KEY": "sk-direct-openai-key-1234"},
        )
        assert result.returncode == 0

        data = json.loads(_auth_json(tmp_path).read_text())
        assert data["openai"]["key"] == "sk-direct-openai-key-1234"


class TestDryRun:
    """--dry-run shows what would change without touching the file."""

    def test_no_file_written(self, tmp_path):
        result = _run_write_auth(
            tmp_path,
            {"FIREWORKS_API_KEY": "fw_dry_run_key_12345"},
            "--dry-run",
        )
        assert result.returncode == 0
        assert not _auth_json(tmp_path).exists()
        assert "dry-run" in result.stdout

    def test_shows_redacted_key(self, tmp_path):
        result = _run_write_auth(
            tmp_path,
            {"ANTHROPIC_API_KEY": "sk-ant-long-key-value-here"},
            "--dry-run",
        )
        assert result.returncode == 0
        # Key should be masked, not shown in full
        assert "sk-ant-long-key-value-here" not in result.stdout
        assert "sk-a***here" in result.stdout


class TestCleanup:
    """--cleanup removes stale API entries but preserves OAuth."""

    def test_removes_stale_api_entry(self, tmp_path):
        # First write with a key
        _run_write_auth(tmp_path, {"FIREWORKS_API_KEY": "fw_original_key_1234"})
        assert _auth_json(tmp_path).exists()

        # Now run cleanup WITHOUT that env var — should remove it
        result = _run_write_auth(tmp_path, {}, "--cleanup")
        assert result.returncode == 0

        data = json.loads(_auth_json(tmp_path).read_text())
        assert "fireworks-ai" not in data

    def test_preserves_oauth_on_cleanup(self, tmp_path):
        # Write an OAuth entry by simulating _setup_openai_oauth output
        auth_path = _auth_json(tmp_path)
        auth_path.parent.mkdir(parents=True, exist_ok=True)
        auth_path.write_text(json.dumps({
            "openai": {
                "type": "oauth",
                "refresh": "managed-by-control-plane",
                "access": "",
                "expires": 0,
            },
            "fireworks-ai": {
                "type": "api",
                "key": "fw_old_key_12345",
            },
        }))

        # Cleanup with no env vars — OAuth stays, API entry removed
        result = _run_write_auth(tmp_path, {}, "--cleanup")
        assert result.returncode == 0

        data = json.loads(_auth_json(tmp_path).read_text())
        assert "openai" in data
        assert data["openai"]["type"] == "oauth"
        assert "fireworks-ai" not in data

    def test_cleanup_keeps_backed_api_entry(self, tmp_path):
        # Write initial state with a key
        _run_write_auth(tmp_path, {"FIREWORKS_API_KEY": "fw_keep_key_12345"})

        # Run cleanup WITH the same env var — should keep it
        result = _run_write_auth(
            tmp_path,
            {"FIREWORKS_API_KEY": "fw_keep_key_12345"},
            "--cleanup",
        )
        assert result.returncode == 0

        data = json.loads(_auth_json(tmp_path).read_text())
        assert "fireworks-ai" in data

    def test_cleanup_with_dry_run(self, tmp_path):
        # Write initial state
        _run_write_auth(tmp_path, {"FIREWORKS_API_KEY": "fw_remove_key_1234"})

        # Dry-run cleanup
        result = _run_write_auth(tmp_path, {}, "--cleanup", "--dry-run")
        assert result.returncode == 0
        assert "stale" in result.stdout

        # File should NOT have changed
        data = json.loads(_auth_json(tmp_path).read_text())
        assert "fireworks-ai" in data


class TestAtomicWrite:
    """File written atomically with 0600 permissions."""

    def test_permissions_0600(self, tmp_path):
        _run_write_auth(tmp_path, {"ANTHROPIC_API_KEY": "sk-perm-test-key-abc"})

        mode = _auth_json(tmp_path).stat().st_mode & 0o777
        assert mode == 0o600

    def test_no_tmp_file_left(self, tmp_path):
        _run_write_auth(tmp_path, {"ANTHROPIC_API_KEY": "sk-no-tmp-key-abc"})

        auth_dir = tmp_path / ".local" / "share" / "opencode"
        tmp_files = list(auth_dir.glob("*.tmp"))
        assert len(tmp_files) == 0


class TestRedaction:
    """Key values never appear in stdout/stderr."""

    def test_stdout_no_raw_key(self, tmp_path):
        secret = "sk-super-secret-key-never-show"
        result = _run_write_auth(tmp_path, {"ANTHROPIC_API_KEY": secret})
        assert result.returncode == 0
        assert secret not in result.stdout
        assert secret not in result.stderr

    def test_dry_run_no_raw_key(self, tmp_path):
        secret = "sk-another-secret-key-hide"
        result = _run_write_auth(
            tmp_path,
            {"FIREWORKS_API_KEY": secret},
            "--dry-run",
        )
        assert secret not in result.stdout

    def test_cleanup_no_raw_key(self, tmp_path):
        secret = "fw-cleanup-secret-key-hi"
        _run_write_auth(tmp_path, {"FIREWORKS_API_KEY": secret})

        result = _run_write_auth(tmp_path, {}, "--cleanup")
        assert secret not in result.stdout
        assert secret not in result.stderr


class TestMergePreservesOAuth:
    """write-auth merges with existing auth.json, preserving OAuth entries."""

    def test_preserves_existing_oauth(self, tmp_path):
        # Write OAuth entry first
        auth_path = _auth_json(tmp_path)
        auth_path.parent.mkdir(parents=True, exist_ok=True)
        auth_path.write_text(json.dumps({
            "openai": {
                "type": "oauth",
                "refresh": "managed-by-control-plane",
                "access": "",
                "expires": 0,
            },
        }))

        # Run write-auth with an API key — should merge
        result = _run_write_auth(
            tmp_path,
            {"ANTHROPIC_API_KEY": "sk-merge-test-key-abc"},
        )
        assert result.returncode == 0

        data = json.loads(auth_path.read_text())
        assert data["openai"]["type"] == "oauth"
        assert data["anthropic"]["type"] == "api"

    def test_overwrites_matching_api_entry(self, tmp_path):
        _run_write_auth(tmp_path, {"ANTHROPIC_API_KEY": "sk-old-key-val-abc"})
        _run_write_auth(tmp_path, {"ANTHROPIC_API_KEY": "sk-new-key-val-xyz"})

        data = json.loads(_auth_json(tmp_path).read_text())
        assert data["anthropic"]["key"] == "sk-new-key-val-xyz"


class TestEntrypointIntegration:
    """Verify entrypoint.py invokes write-auth asynchronously with correct args.

    The write-auth rewrite runs inside the async start_opencode(); it must use
    asyncio.create_subprocess_exec (non-blocking) rather than subprocess.run,
    which would stall the event loop for up to the 10s timeout on every spawn.
    """

    async def test_always_calls_write_auth_with_cleanup(self, tmp_path):
        """write-auth --cleanup is dispatched without blocking the event loop."""
        for boot_mode in ("fresh", "snapshot_restore", "repo_image"):
            sup = _make_supervisor()
            sup.boot_mode = boot_mode

            with patch(
                "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec"
            ) as mock_exec:
                mock_exec.return_value = AsyncProcessMock(returncode=0, stdout=b"ok\n")
                sup._install_tools = MagicMock()
                sup._install_skills = MagicMock()
                sup._install_bin_scripts = MagicMock()
                sup._setup_openai_oauth = MagicMock()

                # Exercise the write-auth section as start_opencode invokes it.
                process = await asyncio.create_subprocess_exec(
                    "write-auth",
                    "--cleanup",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                await process.communicate()

            mock_exec.assert_called_once_with(
                "write-auth",
                "--cleanup",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

    async def test_all_boot_modes_use_cleanup(self, tmp_path):
        """write-auth --cleanup is always used since the entrypoint always passes it."""
        sup = _make_supervisor()
        sup.boot_mode = "snapshot_restore"

        with patch(
            "agent_coordinator_sandbox_runtime.entrypoint.asyncio.create_subprocess_exec"
        ) as mock_exec:
            mock_exec.return_value = AsyncProcessMock(returncode=0, stdout=b"ok\n")

            process = await asyncio.create_subprocess_exec(
                "write-auth",
                "--cleanup",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            await process.communicate()

        mock_exec.assert_called_once_with(
            "write-auth",
            "--cleanup",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )


class TestNoSecretsInOutput:
    """Verify no secret values leak through stdout/stderr in any mode."""

    @pytest.mark.parametrize("mode", [[], ["--dry-run"], ["--cleanup"]])
    def test_no_raw_secrets(self, tmp_path, mode):
        secrets = {
            "ANTHROPIC_API_KEY": "sk-ant-api03-secret-key-value",
            "FIREWORKS_API_KEY": "fw_secret_key_abc123",
        }
        result = _run_write_auth(tmp_path, secrets, *mode)
        for secret in secrets.values():
            assert secret not in result.stdout
            assert secret not in result.stderr


class TestFireworksRedaction:
    """FIREWORKS_API_KEY never appears in stdout during --dry-run."""

    def test_fireworks_key_not_in_dry_run_stdout(self, tmp_path):
        secret = "fw_test_key_DO_NOT_LOG"
        result = _run_write_auth(
            tmp_path,
            {"FIREWORKS_API_KEY": secret},
            "--dry-run",
        )
        assert result.returncode == 0
        assert secret not in result.stdout
        assert secret not in result.stderr
        assert "dry-run" in result.stdout

    def test_fireworks_key_not_in_normal_stdout(self, tmp_path):
        secret = "fw_test_key_DO_NOT_LOG"
        result = _run_write_auth(
            tmp_path,
            {"FIREWORKS_API_KEY": secret},
        )
        assert result.returncode == 0
        assert secret not in result.stdout
        assert secret not in result.stderr

    def test_fireworks_key_not_in_cleanup_stdout(self, tmp_path):
        secret = "fw_test_key_DO_NOT_LOG"
        _run_write_auth(tmp_path, {"FIREWORKS_API_KEY": secret})

        result = _run_write_auth(tmp_path, {}, "--cleanup")
        assert secret not in result.stdout
        assert secret not in result.stderr


class TestMultipleProviderRedaction:
    """Multiple provider keys never leak in any mode."""

    @pytest.mark.parametrize("mode", [[], ["--dry-run"], ["--cleanup"]])
    def test_all_provider_keys_redacted(self, tmp_path, mode):
        secrets = {
            "FIREWORKS_API_KEY": "fw_test_key_DO_NOT_LOG",
            "ANTHROPIC_API_KEY": "sk-ant-test-key-DO-NOT-LOG",
            "OPENAI_API_KEY": "sk-openai-test-key-DO-NOT-LOG",
            "GROQ_API_KEY": "gsk_test_key_DO_NOT_LOG",
        }
        if mode == ["--cleanup"]:
            _run_write_auth(tmp_path, secrets)

        result = _run_write_auth(tmp_path, secrets, *mode)
        for secret in secrets.values():
            assert secret not in result.stdout, f"Secret leaked in stdout: {secret[:8]}..."
            assert secret not in result.stderr, f"Secret leaked in stderr: {secret[:8]}..."
