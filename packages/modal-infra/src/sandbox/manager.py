"""
Sandbox lifecycle management for Open-Inspect.

This module handles:
- Creating sandboxes from filesystem snapshots
- Pre-warming sandboxes for faster startup
- Taking snapshots for session persistence
- Managing sandbox pools for high-volume repos

Updated: 2026-01-15 to fix Sandbox.create API
"""

import asyncio
import json
import os
import re
import secrets
import time
from dataclasses import dataclass
from typing import Any

import modal

from sandbox_runtime.constants import CODE_SERVER_PORT, TTYD_PROXY_PORT
from sandbox_runtime.log_config import get_logger
from sandbox_runtime.types import SandboxStatus, SessionConfig

from ..app import app
from ..images.base import SANDBOX_RUNTIME_DIR
from ..images.base import base_image
from ..images.base import base_image as base_image_def

log = get_logger("manager")

# Provider API key names that are tenant-specific.
# These come from D1 (user_env_vars) and MUST NOT be silently
# overridden by the shared llm-secrets Modal secret. The shared
# secret acts only as a platform fallback when a tenant hasn't
# provided their own key for a given provider.
PROVIDER_FALLBACK_KEYS = [
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "ZAI_CODING_PLAN",
    "FIREWORKS_API_KEY",
    "GROQ_API_KEY",
    "GEMINI_API_KEY",
    "OPENROUTER_API_KEY",
    "DEEPSEEK_API_KEY",
    "TOGETHER_API_KEY",
    "OLLAMA_API_KEY",
]

DEFAULT_SANDBOX_TIMEOUT_SECONDS = 7200  # 2 hours
MAX_TUNNEL_PORTS = 10


@dataclass
class SandboxConfig:
    """Configuration for creating a sandbox."""

    repo_owner: str
    repo_name: str
    sandbox_id: str | None = None  # Expected sandbox ID from control plane
    snapshot_id: str | None = None
    session_config: SessionConfig | None = None
    control_plane_url: str = ""
    sandbox_auth_token: str = ""
    timeout_seconds: int = DEFAULT_SANDBOX_TIMEOUT_SECONDS
    clone_token: str | None = None  # VCS clone token for git operations
    user_env_vars: dict[str, str] | None = None  # User-provided env vars (repo secrets)
    trace_id: str | None = None  # Whole-stack trace ID, surfaced as TRACE_ID in the sandbox
    repo_image_id: str | None = None  # Pre-built repo image ID from provider
    repo_image_sha: str | None = None  # Git SHA the repo image was built from
    # Verified environment-profile spawn fields (Phase 5). Only ever populated by
    # the control plane for a session bound to a VERIFIED profile.
    environment_base_image: str | None = None  # Custom base image from the profile
    environment_setup_commands: list[str] | None = None  # Extra setup commands to run
    code_server_enabled: bool = False  # Whether to start code-server in the sandbox
    settings: dict[str, Any] | None = (
        None  # Sandbox settings (tunnelPorts, etc.) from control plane
    )


@dataclass
class SandboxHandle:
    """Handle to a running or warm sandbox."""

    sandbox_id: str
    modal_sandbox: modal.Sandbox
    status: SandboxStatus
    created_at: float
    snapshot_id: str | None = None
    modal_object_id: str | None = None  # Modal's internal sandbox ID for API calls
    code_server_url: str | None = None
    code_server_password: str | None = None
    ttyd_url: str | None = None  # proxy tunnel URL (not ttyd directly)
    tunnel_urls: dict[int, str] | None = None  # port -> tunnel URL mapping for extra ports

    def get_logs(self) -> str:
        """Get sandbox logs."""
        return self.modal_sandbox.stdout.read() if self.modal_sandbox.stdout else ""

    async def terminate(self) -> None:
        """Terminate the sandbox."""
        self.modal_sandbox.terminate()


class SandboxManager:
    """
    Manages sandbox lifecycle for Open-Inspect sessions.

    Responsibilities:
    - Create sandboxes from snapshots or fresh images
    - Warm sandboxes proactively when user starts typing
    - Take snapshots for session persistence
    - Maintain warm pools for high-volume repos
    """

    def __init__(self) -> None:
        self._warm_pools: dict[str, list[SandboxHandle]] = {}

    def _get_repo_key(self, repo_owner: str, repo_name: str) -> str:
        """Get unique key for a repository."""
        return f"{repo_owner}/{repo_name}"

    @staticmethod
    def _generate_code_server_password() -> str:
        """Generate a random code-server password."""
        return secrets.token_urlsafe(16)

    # A verified-profile base image reference is a plain registry image path
    # (host[:port]/repo[:tag][@sha256:digest]). The safety contract is: no shell
    # metacharacters, no whitespace, no URL scheme — it is fed to
    # modal.Image.from_registry, so it must be an image reference and nothing
    # that could be abused. We assert the allowed character set positively (which
    # excludes every shell metacharacter and whitespace) and reject any scheme.
    _SAFE_REGISTRY_IMAGE_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._:/@\-]*$")

    @classmethod
    def _is_safe_registry_image(cls, image_ref: str | None) -> bool:
        """True only for a syntactically-safe, non-empty registry image reference.

        Phase 5: a verified environment profile may supply a custom base image.
        We honor it only when it is a plain registry reference; anything with
        shell metacharacters, whitespace, or a scheme is rejected (the caller
        falls back to the default base image rather than failing the spawn).
        """
        if not image_ref or not isinstance(image_ref, str):
            return False
        if len(image_ref) > 256:
            return False
        if "://" in image_ref:  # reject any URL scheme (http://, etc.)
            return False
        return bool(cls._SAFE_REGISTRY_IMAGE_RE.match(image_ref))

    @staticmethod
    def _inject_fallback_secrets(env_vars: dict[str, str]) -> None:
        """Inject shared provider API keys as fallback when tenant hasn't set them.

        Tenant-owned provider keys are provided via user_env_vars (from D1)
        and already populate env_vars at this point. For any key that is still
        missing, we check os.environ (which reads from Modal secrets bound to
        the calling function — llm-secrets in web_api.py). If found, we inject
        it and log that a shared fallback was used so operators can audit which
        tenants are relying on the platform default rather than their own key.

        This is opt-in: tenant-set keys always win. The shared secret
        (llm-secrets) is never passed to Sandbox.create() directly;
        it's only available via os.environ on the caller side.
        """
        for key in PROVIDER_FALLBACK_KEYS:
            if key not in env_vars:
                value = os.environ.get(key)
                if value:
                    env_vars[key] = value
                    log.warn(
                        "secrets.fallback_used",
                        key=key,
                        detail=f"Tenant did not provide {key}; injected shared fallback",
                    )

    @staticmethod
    async def _resolve_tunnels(
        sandbox: modal.Sandbox,
        sandbox_id: str,
        ports: list[int],
        retries: int = 3,
        backoff: float = 1.0,
    ) -> dict[int, str]:
        """Resolve tunnel URLs for the given ports from Modal, retrying on failure."""
        resolved: dict[int, str] = {}
        for attempt in range(retries):
            try:
                loop = asyncio.get_running_loop()
                tunnels = await loop.run_in_executor(None, sandbox.tunnels)
                for port in ports:
                    if port in tunnels and port not in resolved:
                        resolved[port] = tunnels[port].url
                        log.info(
                            "tunnel.resolved",
                            sandbox_id=sandbox_id,
                            port=port,
                            url=tunnels[port].url,
                        )
                if len(resolved) == len(ports):
                    return resolved
            except Exception as e:
                log.warn(
                    "tunnel.resolve_error",
                    sandbox_id=sandbox_id,
                    attempt=attempt + 1,
                    retries=retries,
                    error=type(e).__name__,
                    exc=e,
                )
            if attempt < retries - 1:
                await asyncio.sleep(backoff * (attempt + 1))
        return resolved

    @staticmethod
    def _validate_ports(raw: list) -> list[int]:
        """Validate and sanitize tunnel ports: must be int, 1-65535, max MAX_TUNNEL_PORTS."""
        ports: list[int] = []
        for p in raw:
            if isinstance(p, int) and 1 <= p <= 65535:
                ports.append(p)
            if len(ports) >= MAX_TUNNEL_PORTS:
                break
        return ports

    @staticmethod
    def _collect_exposed_ports(
        code_server_enabled: bool,
        terminal_enabled: bool,
        settings: dict[str, Any] | None,
    ) -> tuple[list[int], list[int]]:
        """Return (all_exposed_ports, extra_tunnel_ports) from settings and feature flags."""
        reserved: set[int] = set()
        exposed: list[int] = []
        if code_server_enabled:
            exposed.append(CODE_SERVER_PORT)
            reserved.add(CODE_SERVER_PORT)
        if terminal_enabled:
            exposed.append(TTYD_PROXY_PORT)
            reserved.add(TTYD_PROXY_PORT)

        raw_ports = (settings or {}).get("tunnelPorts", [])
        tunnel_ports = SandboxManager._validate_ports(raw_ports) if raw_ports else []
        # Remove reserved ports from tunnel_ports to avoid duplicates
        tunnel_ports = [p for p in tunnel_ports if p not in reserved]
        exposed.extend(tunnel_ports)
        return exposed, tunnel_ports

    @staticmethod
    async def _resolve_and_setup_tunnels(
        sandbox: modal.Sandbox,
        sandbox_id: str,
        code_server_enabled: bool,
        terminal_enabled: bool,
        extra_ports: list[int],
    ) -> tuple[str | None, str | None, dict[int, str] | None]:
        """Resolve all tunnels in a single pass. Returns (code_server_url, ttyd_url, extra_urls)."""
        all_ports: list[int] = []
        if code_server_enabled:
            all_ports.append(CODE_SERVER_PORT)
        if terminal_enabled:
            all_ports.append(TTYD_PROXY_PORT)
        all_ports.extend(extra_ports)

        if not all_ports:
            return None, None, None

        resolved = await SandboxManager._resolve_tunnels(sandbox, sandbox_id, all_ports)

        code_server_url = resolved.pop(CODE_SERVER_PORT, None)
        ttyd_url = resolved.pop(TTYD_PROXY_PORT, None)
        extra_urls = resolved if resolved else None

        return code_server_url, ttyd_url, extra_urls

    @staticmethod
    def _inject_vcs_env_vars(env_vars: dict[str, str], clone_token: str | None) -> None:
        """Inject VCS-neutral env vars based on SCM_PROVIDER."""
        scm_provider = os.environ.get("SCM_PROVIDER", "github")
        if scm_provider == "bitbucket":
            env_vars["VCS_HOST"] = "bitbucket.org"
            env_vars["VCS_CLONE_USERNAME"] = "x-token-auth"
        elif scm_provider == "gitlab":
            env_vars["VCS_HOST"] = "gitlab.com"
            env_vars["VCS_CLONE_USERNAME"] = "oauth2"
        else:
            env_vars["VCS_HOST"] = "github.com"
            env_vars["VCS_CLONE_USERNAME"] = "x-access-token"

        if clone_token:
            env_vars["VCS_CLONE_TOKEN"] = clone_token
            if scm_provider == "github":
                # Required by gh CLI and git push operations in the sandbox
                env_vars["GITHUB_APP_TOKEN"] = clone_token
                env_vars["GITHUB_TOKEN"] = clone_token

    async def create_sandbox(
        self,
        config: SandboxConfig,
    ) -> SandboxHandle:
        """
        Create a new sandbox for a session.

        If a snapshot_id is provided, restores from that snapshot.
        Otherwise, creates from the latest image for the repo.

        Args:
            config: Sandbox configuration including repo info and session config

        Returns:
            SandboxHandle with the running sandbox
        """
        start_time = time.time()

        # Use provided sandbox_id from control plane, or generate one
        if config.sandbox_id:
            sandbox_id = config.sandbox_id
        else:
            sandbox_id = f"sandbox-{config.repo_owner}-{config.repo_name}-{int(time.time() * 1000)}"

        # Prepare environment variables (user vars first, system vars override)
        env_vars: dict[str, str] = {}

        if config.user_env_vars:
            env_vars.update(config.user_env_vars)

        env_vars.update(
            {
                "PYTHONUNBUFFERED": "1",  # Ensure logs are flushed immediately
                "SANDBOX_ID": sandbox_id,
                "CONTROL_PLANE_URL": config.control_plane_url,
                "SANDBOX_AUTH_TOKEN": config.sandbox_auth_token,
                "REPO_OWNER": config.repo_owner,
                "REPO_NAME": config.repo_name,
            }
        )

        # Whole-stack tracing: surface the spawn's trace_id so the supervisor and
        # bridge log under it and re-emit it on the control-plane WS handshake.
        if config.trace_id:
            env_vars["TRACE_ID"] = config.trace_id

        self._inject_vcs_env_vars(env_vars, config.clone_token)

        code_server_password: str | None = None
        if config.code_server_enabled:
            code_server_password = self._generate_code_server_password()
            env_vars["CODE_SERVER_PASSWORD"] = code_server_password

        terminal_enabled = bool((config.settings or {}).get("terminalEnabled", False))
        if terminal_enabled:
            env_vars["TERMINAL_ENABLED"] = "true"

        if config.session_config:
            env_vars["SESSION_CONFIG"] = config.session_config.model_dump_json()

        # Verified environment-profile setup commands (Phase 5). Thread them to
        # the entrypoint as a JSON-encoded list so the supervisor runs them
        # additively, AFTER the repo .openinspect/setup.sh hook. Only present for
        # a session bound to a verified profile; absent otherwise.
        #
        # Defense-in-depth: the verified-profile config field is the SOLE
        # authority for this key. Drop any user-supplied ENVIRONMENT_SETUP_COMMANDS
        # (it is not a worker-side RESERVED_SYSTEM_KEY, so a same-tenant secret of
        # that name would otherwise survive the user_env_vars merge above and
        # execute via bash -lc) and set it only from config.
        env_vars.pop("ENVIRONMENT_SETUP_COMMANDS", None)
        if config.environment_setup_commands:
            safe_commands = [
                c for c in config.environment_setup_commands if isinstance(c, str) and c.strip()
            ]
            if safe_commands:
                env_vars["ENVIRONMENT_SETUP_COMMANDS"] = json.dumps(safe_commands)

        # Inject shared provider keys as fallback only when tenant hasn't set them.
        # This runs AFTER user_env_vars (tenant keys) and system vars are merged,
        # so tenant-owned keys always win. The fallback reads from Modal secrets
        # bound to the calling function (llm-secrets on web_api.py handlers).
        # We do NOT pass llm_secrets to Sandbox.create() directly — Modal's
        # infrastructure-level secrets injection would unconditionally shadow
        # env vars with the same name.
        try:
            self._inject_fallback_secrets(env_vars)
        except Exception:
            log.warn("secrets.fallback_failed", detail="Fallback injection failed; continuing without shared secrets")

        # Determine image to use (priority: session snapshot > repo image >
        # verified-profile base image > base image)
        if config.snapshot_id:
            image = modal.Image.from_registry(f"open-inspect-snapshot:{config.snapshot_id}")
        elif config.repo_image_id:
            image = modal.Image.from_id(config.repo_image_id)
            env_vars["FROM_REPO_IMAGE"] = "true"
            env_vars["REPO_IMAGE_SHA"] = config.repo_image_sha or ""
        elif self._is_safe_registry_image(config.environment_base_image):
            # Verified environment profile supplied a custom base image. V1 only
            # honors a syntactically-safe registry reference; the setup commands
            # ride alongside via ENVIRONMENT_SETUP_COMMANDS so a profile that only
            # customizes setup still works on the default base.
            image = modal.Image.from_registry(config.environment_base_image)
            log.info(
                "environment.base_image_applied",
                sandbox_id=sandbox_id,
                base_image=config.environment_base_image,
            )
        else:
            if config.environment_base_image:
                # A base image was requested but rejected by the safety check —
                # fall back to the default base rather than fail the spawn.
                log.warn(
                    "environment.base_image_rejected",
                    sandbox_id=sandbox_id,
                    base_image=config.environment_base_image,
                )
            image = base_image

        # Create the sandbox
        # The entrypoint command is passed as positional args
        create_kwargs: dict = {
            "image": image,
            "app": app,
            "secrets": [],
            "timeout": config.timeout_seconds,
            "workdir": "/workspace",
            "env": env_vars,
        }
        exposed_ports, tunnel_ports = self._collect_exposed_ports(
            config.code_server_enabled, terminal_enabled, config.settings
        )
        if exposed_ports:
            create_kwargs["encrypted_ports"] = exposed_ports

        sandbox = await modal.Sandbox.create.aio(
            "python",
            "-m",
            "sandbox_runtime.entrypoint",  # Run the supervisor entrypoint
            **create_kwargs,
        )

        modal_object_id = sandbox.object_id
        code_server_url, ttyd_url, extra_tunnel_urls = await self._resolve_and_setup_tunnels(
            sandbox, sandbox_id, config.code_server_enabled, terminal_enabled, tunnel_ports
        )

        duration_ms = int((time.time() - start_time) * 1000)
        log.info(
            "sandbox.create",
            sandbox_id=sandbox_id,
            modal_object_id=modal_object_id,
            repo_owner=config.repo_owner,
            repo_name=config.repo_name,
            duration_ms=duration_ms,
            outcome="success",
        )

        return SandboxHandle(
            sandbox_id=sandbox_id,
            modal_sandbox=sandbox,
            status=SandboxStatus.WARMING,
            created_at=time.time(),
            snapshot_id=config.snapshot_id,
            modal_object_id=modal_object_id,
            code_server_url=code_server_url,
            code_server_password=code_server_password,
            ttyd_url=ttyd_url,
            tunnel_urls=extra_tunnel_urls,
        )

    async def create_build_sandbox(
        self,
        repo_owner: str,
        repo_name: str,
        default_branch: str = "main",
        clone_token: str = "",
        user_env_vars: dict[str, str] | None = None,
        base_image: str | None = None,  # Custom registry image ref for composite builds
    ) -> SandboxHandle:
        """
        Create a sandbox specifically for image building.

        Like create_sandbox() but:
        - Sets IMAGE_BUILD_MODE=true (exits after setup, no OpenCode/bridge)
        - No SANDBOX_AUTH_TOKEN, CONTROL_PLANE_URL, or LLM secrets
        - Shorter timeout (30 min vs 2 hours)
        - Always uses base_image (builds start from the universal base)

        Note: MCP servers are not available during image builds (no session config).
        MCP packages are installed at first use via npx instead.
        """
        BUILD_TIMEOUT_SECONDS = 1800

        start_time = time.time()
        sandbox_id = f"build-{repo_owner}-{repo_name}-{int(time.time() * 1000)}"

        # Prepare environment variables (user vars first, system vars override)
        env_vars: dict[str, str] = {}

        if user_env_vars:
            env_vars.update(user_env_vars)

        env_vars.update(
            {
                "PYTHONUNBUFFERED": "1",
                "SANDBOX_ID": sandbox_id,
                "REPO_OWNER": repo_owner,
                "REPO_NAME": repo_name,
                "IMAGE_BUILD_MODE": "true",
                "SESSION_CONFIG": json.dumps({"branch": default_branch}),
            }
        )

        self._inject_vcs_env_vars(env_vars, clone_token or None)

        # Select image: composite (user base + sandbox_runtime layer) or default.
        if base_image and self._is_safe_registry_image(base_image):
            # Composite: user registry image + agent runtime layer (sandbox_runtime only).
            # Does NOT install OpenCode CLI, Node, Chrome — those are the user's responsibility.
            selected_image = (
                modal.Image.from_registry(base_image)
                .add_local_dir(
                    str(SANDBOX_RUNTIME_DIR),
                    remote_path="/app/agent_coordinator_sandbox_runtime",
                    copy=True,
                )
                .run_commands(
                    "ln -sf /app/agent_coordinator_sandbox_runtime /app/sandbox_runtime",
                )
            )
            log.info("build_sandbox.composite_image", base_image=base_image)
        else:
            selected_image = base_image_def
            if base_image:
                log.warn("build_sandbox.base_image_rejected", base_image=base_image)

        sandbox = await modal.Sandbox.create.aio(
            "python",
            "-m",
            "sandbox_runtime.entrypoint",
            image=selected_image,
            app=app,
            secrets=[],
            timeout=BUILD_TIMEOUT_SECONDS,
            workdir="/workspace",
            env=env_vars,
        )

        modal_object_id = sandbox.object_id
        duration_ms = int((time.time() - start_time) * 1000)
        log.info(
            "sandbox.create_build",
            sandbox_id=sandbox_id,
            modal_object_id=modal_object_id,
            repo_owner=repo_owner,
            repo_name=repo_name,
            duration_ms=duration_ms,
            outcome="success",
        )

        return SandboxHandle(
            sandbox_id=sandbox_id,
            modal_sandbox=sandbox,
            status=SandboxStatus.WARMING,
            created_at=time.time(),
            modal_object_id=modal_object_id,
        )

    async def create_validation_sandbox(
        self,
        repo_owner: str,
        repo_name: str,
        branch: str | None = None,
        clone_token: str = "",
        install_commands: list[str] | None = None,
        setup_commands: list[str] | None = None,
        test_commands: list[str] | None = None,
        lint_commands: list[str] | None = None,
        build_commands: list[str] | None = None,
        present_secrets: list[str] | None = None,
        missing_secrets: list[str] | None = None,
        base_image: str | None = None,
        sandbox_id: str | None = None,
    ) -> SandboxHandle:
        """
        Create a clean sandbox for environment validation.

        Like create_build_sandbox() but:
        - Sets VALIDATION_MODE=true (runs every command phase, then waits)
        - Carries the per-phase command lists as JSON env vars the entrypoint reads
        - No SANDBOX_AUTH_TOKEN, CONTROL_PLANE_URL, or agent/bridge
        - Always uses base_image for V1 — custom base_image is a follow-up
          (see note below); the value is recorded in the env for visibility only

        V1 scope: secret VALUES are NOT injected. The worker is the secret
        authority; present_secrets/missing_secrets are passed only so the
        sandbox can echo them back in its report (the worker re-echoes them too).
        Unlike create_sandbox/create_build_sandbox, this path deliberately takes
        no user_env_vars so the no-secret-values invariant is enforced here, not
        merely by the calling control plane omitting the field.
        """
        VALIDATION_TIMEOUT_SECONDS = 1800

        start_time = time.time()
        if not sandbox_id:
            sandbox_id = f"validate-{repo_owner}-{repo_name}-{int(time.time() * 1000)}"

        # Prepare environment variables. No user_env_vars merge: only the
        # validation system vars below are injected (V1 no-secret-values scope).
        env_vars: dict[str, str] = {}

        env_vars.update(
            {
                "PYTHONUNBUFFERED": "1",
                "SANDBOX_ID": sandbox_id,
                "REPO_OWNER": repo_owner,
                "REPO_NAME": repo_name,
                "VALIDATION_MODE": "true",
                "SESSION_CONFIG": json.dumps({"branch": branch} if branch else {}),
                "VALIDATION_INSTALL_COMMANDS": json.dumps(install_commands or []),
                "VALIDATION_SETUP_COMMANDS": json.dumps(setup_commands or []),
                "VALIDATION_TEST_COMMANDS": json.dumps(test_commands or []),
                "VALIDATION_LINT_COMMANDS": json.dumps(lint_commands or []),
                "VALIDATION_BUILD_COMMANDS": json.dumps(build_commands or []),
                "VALIDATION_PRESENT_SECRETS": json.dumps(present_secrets or []),
                "VALIDATION_MISSING_SECRETS": json.dumps(missing_secrets or []),
            }
        )

        # V1 restricts validation to the universal base image. A custom
        # base_image (a pre-built repo image) is a follow-up; record the
        # requested value so operators can see it was ignored.
        if base_image:
            env_vars["VALIDATION_REQUESTED_BASE_IMAGE"] = base_image
            log.info(
                "sandbox.validate_custom_base_ignored",
                sandbox_id=sandbox_id,
                requested_base_image=base_image,
                detail="custom base_image not supported in V1; using base_image",
            )

        self._inject_vcs_env_vars(env_vars, clone_token or None)

        sandbox = await modal.Sandbox.create.aio(
            "python",
            "-m",
            "sandbox_runtime.entrypoint",
            image=base_image_def,
            app=app,
            secrets=[],
            timeout=VALIDATION_TIMEOUT_SECONDS,
            workdir="/workspace",
            env=env_vars,
        )

        modal_object_id = sandbox.object_id
        duration_ms = int((time.time() - start_time) * 1000)
        log.info(
            "sandbox.create_validation",
            sandbox_id=sandbox_id,
            modal_object_id=modal_object_id,
            repo_owner=repo_owner,
            repo_name=repo_name,
            duration_ms=duration_ms,
            outcome="success",
        )

        return SandboxHandle(
            sandbox_id=sandbox_id,
            modal_sandbox=sandbox,
            status=SandboxStatus.WARMING,
            created_at=time.time(),
            modal_object_id=modal_object_id,
        )

    async def warm_sandbox(
        self,
        repo_owner: str,
        repo_name: str,
        control_plane_url: str = "",
    ) -> SandboxHandle:
        """
        Pre-warm a sandbox for a repository.

        Called when user starts typing to reduce latency. The sandbox
        begins syncing with the latest code immediately.

        Args:
            repo_owner: GitHub repository owner
            repo_name: GitHub repository name
            control_plane_url: URL for the control plane WebSocket

        Returns:
            SandboxHandle for the warming sandbox
        """
        repo_key = self._get_repo_key(repo_owner, repo_name)

        # Check if we have a warm sandbox in the pool
        if self._warm_pools.get(repo_key):
            return self._warm_pools[repo_key].pop(0)

        # Create a new warming sandbox
        config = SandboxConfig(
            repo_owner=repo_owner,
            repo_name=repo_name,
            control_plane_url=control_plane_url,
        )

        return await self.create_sandbox(config)

    def take_snapshot(
        self,
        handle: SandboxHandle,
    ) -> str:
        """
        Take a filesystem snapshot of a sandbox using Modal's native API.

        Uses Modal's snapshot_filesystem() which:
        - Creates a copy of the Sandbox's filesystem at a given point in time
        - Returns an Image that can be used to create new Sandboxes
        - Is optimized for performance - calculated as difference from base image
        - Snapshots persist indefinitely

        Captures the full state including:
        - Repository with uncommitted changes
        - OpenCode session state
        - Any cached artifacts

        Args:
            handle: Handle to the sandbox to snapshot

        Returns:
            Image ID that can be used to restore the sandbox later
        """
        start_time = time.time()
        snapshot_id = f"snap-{handle.sandbox_id}-{int(time.time() * 1000)}"

        # Use Modal's native snapshot_filesystem() API
        # This returns an Image directly (not async)
        image = handle.modal_sandbox.snapshot_filesystem()

        # The image object_id is the unique identifier for this snapshot
        # Modal automatically stores the image and it persists indefinitely
        image_id = image.object_id

        duration_ms = int((time.time() - start_time) * 1000)
        log.info(
            "sandbox.snapshot",
            sandbox_id=handle.sandbox_id,
            snapshot_id=snapshot_id,
            image_id=image_id,
            duration_ms=duration_ms,
            outcome="success",
        )

        return image_id

    async def get_sandbox_by_id(self, sandbox_id: str, modal_object_id: str | None = None) -> SandboxHandle | None:
        """
        Get a sandbox handle by its ID.

        Uses Modal's Sandbox.from_id() to retrieve an existing sandbox.
        Modal's API requires the modal_object_id (not our internal sandbox_id).

        Args:
            sandbox_id: Our internal sandbox ID (for logging/reporting)
            modal_object_id: Modal's internal sandbox ID (for API lookups)

        Returns:
            SandboxHandle if found, None otherwise
        """
        lookup_id = modal_object_id or sandbox_id
        try:
            modal_sandbox = modal.Sandbox.from_id(lookup_id)
            return SandboxHandle(
                sandbox_id=sandbox_id,
                modal_sandbox=modal_sandbox,
                modal_object_id=modal_object_id or lookup_id,
                status=SandboxStatus.READY,  # Assume ready if we can retrieve it
                created_at=time.time(),
            )
        except Exception as e:
            log.warn("sandbox.lookup_error", sandbox_id=sandbox_id, modal_object_id=modal_object_id, exc=e)
            return None

    async def restore_from_snapshot(
        self,
        snapshot_image_id: str,
        session_config: SessionConfig | dict,
        sandbox_id: str | None = None,
        control_plane_url: str = "",
        sandbox_auth_token: str = "",
        clone_token: str | None = None,
        user_env_vars: dict[str, str] | None = None,
        timeout_seconds: int = DEFAULT_SANDBOX_TIMEOUT_SECONDS,
        code_server_enabled: bool = False,
        settings: dict[str, Any] | None = None,
    ) -> SandboxHandle:
        """
        Create a new sandbox from a filesystem snapshot Image.

        The OpenCode session resumes with full workspace state intact.
        Git clone is skipped since the workspace already has all changes.

        Args:
            snapshot_image_id: Modal Image ID from snapshot_filesystem()
            session_config: Session configuration (SessionConfig or dict)
            sandbox_id: Optional sandbox ID (generated if not provided)
            control_plane_url: URL for the control plane
            sandbox_auth_token: Auth token for the sandbox
            clone_token: VCS clone token for git operations

        Returns:
            SandboxHandle for the restored sandbox
        """
        start_time = time.time()

        # Handle both SessionConfig and dict
        if isinstance(session_config, dict):
            repo_owner = session_config.get("repo_owner", "")
            repo_name = session_config.get("repo_name", "")
            session_config_json = json.dumps(session_config)
        else:
            repo_owner = session_config.repo_owner
            repo_name = session_config.repo_name
            session_config_json = session_config.model_dump_json()

        # Use provided sandbox_id or generate one
        if not sandbox_id:
            sandbox_id = f"sandbox-{repo_owner}-{repo_name}-{int(time.time() * 1000)}"

        # Lookup the image by ID
        image = modal.Image.from_id(snapshot_image_id)

        # Prepare environment variables (user vars first, system vars override)
        env_vars: dict[str, str] = {}

        if user_env_vars:
            env_vars.update(user_env_vars)

        env_vars.update(
            {
                "PYTHONUNBUFFERED": "1",
                "SANDBOX_ID": sandbox_id,
                "CONTROL_PLANE_URL": control_plane_url,
                "SANDBOX_AUTH_TOKEN": sandbox_auth_token,
                "REPO_OWNER": repo_owner,
                "REPO_NAME": repo_name,
                "RESTORED_FROM_SNAPSHOT": "true",  # Signal to skip git clone
                "SESSION_CONFIG": session_config_json,
            }
        )

        self._inject_vcs_env_vars(env_vars, clone_token)

        # Inject shared provider keys as fallback only when tenant hasn't set them.
        # Same logic as create_sandbox — tenant keys from user_env_vars win.
        self._inject_fallback_secrets(env_vars)

        code_server_password: str | None = None
        if code_server_enabled:
            code_server_password = self._generate_code_server_password()
            env_vars["CODE_SERVER_PASSWORD"] = code_server_password

        terminal_enabled = bool((settings or {}).get("terminalEnabled", False))
        if terminal_enabled:
            env_vars["TERMINAL_ENABLED"] = "true"

        # Create the sandbox from the snapshot image
        create_kwargs: dict = {
            "image": image,  # Use the snapshot image directly
            "app": app,
            "secrets": [],
            "timeout": timeout_seconds,
            "workdir": "/workspace",
            "env": env_vars,
        }
        exposed_ports, tunnel_ports = self._collect_exposed_ports(
            code_server_enabled, terminal_enabled, settings
        )
        if exposed_ports:
            create_kwargs["encrypted_ports"] = exposed_ports

        sandbox = await modal.Sandbox.create.aio(
            "python",
            "-m",
            "sandbox_runtime.entrypoint",
            **create_kwargs,
        )

        modal_object_id = sandbox.object_id
        code_server_url, ttyd_url, extra_tunnel_urls = await self._resolve_and_setup_tunnels(
            sandbox, sandbox_id, code_server_enabled, terminal_enabled, tunnel_ports
        )

        duration_ms = int((time.time() - start_time) * 1000)
        log.info(
            "sandbox.restore",
            sandbox_id=sandbox_id,
            modal_object_id=modal_object_id,
            snapshot_image_id=snapshot_image_id,
            repo_owner=repo_owner,
            repo_name=repo_name,
            duration_ms=duration_ms,
            outcome="success",
        )

        return SandboxHandle(
            sandbox_id=sandbox_id,
            modal_sandbox=sandbox,
            status=SandboxStatus.WARMING,
            created_at=time.time(),
            snapshot_id=snapshot_image_id,
            modal_object_id=modal_object_id,
            code_server_url=code_server_url,
            code_server_password=code_server_password,
            ttyd_url=ttyd_url,
            tunnel_urls=extra_tunnel_urls,
        )

    async def maintain_warm_pool(
        self,
        repo_owner: str,
        repo_name: str,
        pool_size: int = 2,
    ) -> None:
        """
        Maintain a pool of warm sandboxes for a high-volume repo.

        Args:
            repo_owner: GitHub repository owner
            repo_name: GitHub repository name
            pool_size: Number of warm sandboxes to maintain
        """
        repo_key = self._get_repo_key(repo_owner, repo_name)

        if repo_key not in self._warm_pools:
            self._warm_pools[repo_key] = []

        current_size = len(self._warm_pools[repo_key])

        # Create additional warm sandboxes if needed
        for _ in range(pool_size - current_size):
            handle = await self.warm_sandbox(repo_owner, repo_name)
            self._warm_pools[repo_key].append(handle)

    async def cleanup_stale_pools(
        self,
        max_age_seconds: float = 1800,  # 30 minutes
    ) -> None:
        """
        Clean up stale sandboxes from warm pools.

        Sandboxes older than max_age_seconds are terminated
        to prevent using outdated code.

        Args:
            max_age_seconds: Maximum age before sandbox is considered stale
        """
        now = time.time()

        for repo_key, pool in self._warm_pools.items():
            fresh_sandboxes = []
            for handle in pool:
                if now - handle.created_at > max_age_seconds:
                    await handle.terminate()
                else:
                    fresh_sandboxes.append(handle)
            self._warm_pools[repo_key] = fresh_sandboxes


# Global sandbox manager instance
sandbox_manager = SandboxManager()
