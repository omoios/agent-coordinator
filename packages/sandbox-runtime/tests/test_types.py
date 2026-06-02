"""Tests for sandbox runtime type definitions."""

from agent_coordinator_sandbox_runtime.types import (
    GitSyncStatus,
    SandboxStatus,
    SessionConfig,
)


class TestSandboxTypes:
    """Test sandbox type definitions."""

    def test_sandbox_status_values(self):
        assert SandboxStatus.PENDING == "pending"
        assert SandboxStatus.WARMING == "warming"
        assert SandboxStatus.SYNCING == "syncing"
        assert SandboxStatus.READY == "ready"
        assert SandboxStatus.RUNNING == "running"
        assert SandboxStatus.STOPPED == "stopped"
        assert SandboxStatus.FAILED == "failed"

    def test_git_sync_status_values(self):
        assert GitSyncStatus.PENDING == "pending"
        assert GitSyncStatus.IN_PROGRESS == "in_progress"
        assert GitSyncStatus.COMPLETED == "completed"
        assert GitSyncStatus.FAILED == "failed"

    def test_session_config_defaults(self):
        config = SessionConfig(
            session_id="test-123",
            repo_owner="acme",
            repo_name="webapp",
        )

        assert config.session_id == "test-123"
        assert config.repo_owner == "acme"
        assert config.repo_name == "webapp"
        assert config.provider is None
        assert config.model is None
        assert config.branch is None

    def test_session_config_provider_neutrality(self):
        """provider/model default to None — no hardcoded Anthropic bias."""
        config = SessionConfig(
            session_id="s1",
            repo_owner="o",
            repo_name="r",
        )
        assert config.provider is None
        assert config.model is None

    def test_session_config_accepts_fireworks_model(self):
        config = SessionConfig(
            session_id="s1",
            repo_owner="o",
            repo_name="r",
            provider="fireworks-ai",
            model="fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
        )
        assert config.provider == "fireworks-ai"
        assert "fireworks-ai" in config.model

    def test_session_config_accepts_openai_model(self):
        config = SessionConfig(
            session_id="s1",
            repo_owner="o",
            repo_name="r",
            provider="openai",
            model="openai/codex-mini",
        )
        assert config.provider == "openai"
        assert config.model == "openai/codex-mini"
