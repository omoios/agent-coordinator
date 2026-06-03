"""Tests for SandboxManager.create_validation_sandbox()."""

import json

import pytest

from src.sandbox.manager import SandboxManager


def _fake_sandbox_create(captured):
    """Return a fake Sandbox.create that supports .aio and captures kwargs."""

    async def fake_create_aio(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        captured["env"] = kwargs.get("env")
        captured["timeout"] = kwargs.get("timeout")
        captured["secrets"] = kwargs.get("secrets")
        captured["image"] = kwargs.get("image")

        class FakeSandbox:
            object_id = "obj-validate-123"
            stdout = None

        return FakeSandbox()

    fake_create_aio.aio = fake_create_aio
    return fake_create_aio


@pytest.mark.asyncio
async def test_sets_validation_mode(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(repo_owner="acme", repo_name="my-repo")

    env = captured["env"]
    assert env["VALIDATION_MODE"] == "true"
    assert env["REPO_OWNER"] == "acme"
    assert env["REPO_NAME"] == "my-repo"
    assert env["SANDBOX_ID"].startswith("validate-acme-my-repo-")


@pytest.mark.asyncio
async def test_command_lists_serialized_in_env(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(
        repo_owner="acme",
        repo_name="my-repo",
        install_commands=["pnpm install"],
        setup_commands=["./setup.sh"],
        test_commands=["pnpm test"],
        lint_commands=["pnpm lint"],
        build_commands=["pnpm build"],
        present_secrets=["DATABASE_URL"],
        missing_secrets=["STRIPE_KEY"],
    )

    env = captured["env"]
    assert json.loads(env["VALIDATION_INSTALL_COMMANDS"]) == ["pnpm install"]
    assert json.loads(env["VALIDATION_SETUP_COMMANDS"]) == ["./setup.sh"]
    assert json.loads(env["VALIDATION_TEST_COMMANDS"]) == ["pnpm test"]
    assert json.loads(env["VALIDATION_LINT_COMMANDS"]) == ["pnpm lint"]
    assert json.loads(env["VALIDATION_BUILD_COMMANDS"]) == ["pnpm build"]
    assert json.loads(env["VALIDATION_PRESENT_SECRETS"]) == ["DATABASE_URL"]
    assert json.loads(env["VALIDATION_MISSING_SECRETS"]) == ["STRIPE_KEY"]


@pytest.mark.asyncio
async def test_empty_command_lists_default_to_empty_json(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(repo_owner="acme", repo_name="my-repo")

    env = captured["env"]
    assert json.loads(env["VALIDATION_INSTALL_COMMANDS"]) == []
    assert json.loads(env["VALIDATION_TEST_COMMANDS"]) == []
    assert json.loads(env["VALIDATION_PRESENT_SECRETS"]) == []


@pytest.mark.asyncio
async def test_no_control_plane_or_auth_vars(monkeypatch):
    """Validation is a clean sandbox: no control-plane URL, auth token, or LLM keys."""
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(repo_owner="acme", repo_name="my-repo")

    env = captured["env"]
    assert "CONTROL_PLANE_URL" not in env
    assert "SANDBOX_AUTH_TOKEN" not in env
    assert "ANTHROPIC_API_KEY" not in env


@pytest.mark.asyncio
async def test_no_secrets_passed_to_create(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(repo_owner="acme", repo_name="my-repo")

    assert captured["secrets"] == []


@pytest.mark.asyncio
async def test_timeout_is_1800(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(repo_owner="acme", repo_name="my-repo")

    assert captured["timeout"] == 1800


@pytest.mark.asyncio
async def test_branch_set_in_session_config(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(
        repo_owner="acme", repo_name="my-repo", branch="develop"
    )

    env = captured["env"]
    assert json.loads(env["SESSION_CONFIG"])["branch"] == "develop"


@pytest.mark.asyncio
async def test_null_branch_yields_empty_session_config(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(repo_owner="acme", repo_name="my-repo", branch=None)

    env = captured["env"]
    assert json.loads(env["SESSION_CONFIG"]) == {}


@pytest.mark.asyncio
async def test_custom_base_image_recorded_but_not_used(monkeypatch):
    """V1 ignores a custom base_image but records the requested value for visibility."""
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    await manager.create_validation_sandbox(
        repo_owner="acme", repo_name="my-repo", base_image="im-custom-123"
    )

    env = captured["env"]
    assert env["VALIDATION_REQUESTED_BASE_IMAGE"] == "im-custom-123"
    # The actual image passed to Modal is the default base image object (not the string).
    assert captured["image"] is not None
    assert not isinstance(captured["image"], str)


@pytest.mark.asyncio
async def test_vcs_token_injected(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))
    monkeypatch.delenv("SCM_PROVIDER", raising=False)

    manager = SandboxManager()
    await manager.create_validation_sandbox(
        repo_owner="acme", repo_name="my-repo", clone_token="ghp_test"
    )

    env = captured["env"]
    assert env["VCS_CLONE_TOKEN"] == "ghp_test"
    assert env["VCS_HOST"] == "github.com"


@pytest.mark.asyncio
async def test_rejects_user_env_vars(monkeypatch):
    """V1 invariant: the validation path takes no user_env_vars, so secret
    VALUES can never reach the throwaway sandbox where repo commands run."""
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    with pytest.raises(TypeError):
        await manager.create_validation_sandbox(
            repo_owner="acme",
            repo_name="my-repo",
            user_env_vars={"DATABASE_URL": "postgres://u:pw@host/db"},
        )


@pytest.mark.asyncio
async def test_pregenerated_sandbox_id_reused(monkeypatch):
    captured = {}
    monkeypatch.setattr("src.sandbox.manager.modal.Sandbox.create", _fake_sandbox_create(captured))

    manager = SandboxManager()
    handle = await manager.create_validation_sandbox(
        repo_owner="acme", repo_name="my-repo", sandbox_id="validate-acme-my-repo-999"
    )

    assert handle.sandbox_id == "validate-acme-my-repo-999"
    assert captured["env"]["SANDBOX_ID"] == "validate-acme-my-repo-999"
