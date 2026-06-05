"""Tests for _install_tools() and _install_bin_scripts() in SandboxSupervisor."""

import json
from contextlib import ExitStack, contextmanager
from pathlib import Path
from unittest.mock import patch

from agent_coordinator_sandbox_runtime.entrypoint import SandboxSupervisor


def _make_supervisor() -> SandboxSupervisor:
    """Create a SandboxSupervisor with default test config."""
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


@contextmanager
def _patch_paths(
    legacy: Path | str,
    tools: Path | str,
    skills: Path | str = "/nonexistent",
    bin_src: Path | str = "/nonexistent",
    bin_dest: Path | str = "/nonexistent",
    deps_cache: Path | str = "/nonexistent",
):
    """Redirect the entrypoint's runtime paths to test fixtures.

    The entrypoint now derives every bundled-asset path from the module-level
    ``_RUNTIME_DIR`` / ``_OPENCODE_DEPS_DIR`` constants (gap: modal-hardcoded-path),
    so this helper symlinks the caller-supplied fixtures into the subpaths the
    entrypoint expects (``plugins/inspect-plugin.js``, ``tools/``, ``skills/``,
    ``bin/``) under a single temp runtime root, then patches the constants.
    The bin install destination (``/usr/local/bin``) is still a literal path,
    so it is redirected by intercepting ``Path()``.
    """
    import tempfile

    with ExitStack() as stack:
        runtime_root = Path(stack.enter_context(tempfile.TemporaryDirectory()))

        def _link(target: Path | str, name: str) -> None:
            target_path = Path(target)
            if target_path.exists():
                (runtime_root / name).symlink_to(target_path)

        # plugins/ holds inspect-plugin.js; link the supplied file into it.
        plugins_dir = runtime_root / "plugins"
        plugins_dir.mkdir(exist_ok=True)
        legacy_path = Path(legacy)
        if legacy_path.exists():
            (plugins_dir / "inspect-plugin.js").symlink_to(legacy_path)
        _link(tools, "tools")
        _link(skills, "skills")
        _link(bin_src, "bin")

        stack.enter_context(
            patch(
                "agent_coordinator_sandbox_runtime.entrypoint._RUNTIME_DIR",
                runtime_root,
            )
        )
        stack.enter_context(
            patch(
                "agent_coordinator_sandbox_runtime.entrypoint._OPENCODE_DEPS_DIR",
                Path(deps_cache),
            )
        )

        MockPath = stack.enter_context(
            patch("agent_coordinator_sandbox_runtime.entrypoint.Path")
        )
        MockPath.side_effect = lambda p: Path(str(p).replace("/usr/local/bin", str(bin_dest)))
        yield


class TestInstallTools:
    """Cases for _install_tools() tool installation."""

    def test_legacy_tool_copied(self, tmp_path):
        """inspect-plugin.js should be copied as create-pull-request.js."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        legacy_tool = tmp_path / "app" / "sandbox" / "inspect-plugin.js"
        legacy_tool.parent.mkdir(parents=True)
        legacy_tool.write_text("// legacy tool")

        with _patch_paths(legacy=legacy_tool, tools=tmp_path / "no-tools"):
            sup._install_tools(workdir)

        dest = workdir / ".opencode" / "tool" / "create-pull-request.js"
        assert dest.exists()
        assert dest.read_text() == "// legacy tool"

    def test_tools_dir_files_copied(self, tmp_path):
        """All .js files from tools/ directory should be copied."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        tools_dir = tmp_path / "app" / "sandbox" / "tools"
        tools_dir.mkdir(parents=True)
        (tools_dir / "_bridge-client.js").write_text("// bridge client")
        (tools_dir / "spawn-task.js").write_text("// spawn task")
        (tools_dir / "get-task-status.js").write_text("// get status")
        (tools_dir / "cancel-task.js").write_text("// cancel task")

        with _patch_paths(legacy=tmp_path / "no-legacy", tools=tools_dir):
            sup._install_tools(workdir)

        tool_dest = workdir / ".opencode" / "tool"
        assert (tool_dest / "_bridge-client.js").exists()
        assert (tool_dest / "spawn-task.js").exists()
        assert (tool_dest / "get-task-status.js").exists()
        assert (tool_dest / "cancel-task.js").exists()
        assert (tool_dest / "_bridge-client.js").read_text() == "// bridge client"

    def test_non_js_files_skipped(self, tmp_path):
        """Non-.js files in tools/ directory should not be copied."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        tools_dir = tmp_path / "app" / "sandbox" / "tools"
        tools_dir.mkdir(parents=True)
        (tools_dir / "spawn-task.js").write_text("// tool")
        (tools_dir / "README.md").write_text("# docs")
        (tools_dir / "helper.py").write_text("# python")

        with _patch_paths(legacy=tmp_path / "no-legacy", tools=tools_dir):
            sup._install_tools(workdir)

        tool_dest = workdir / ".opencode" / "tool"
        assert (tool_dest / "spawn-task.js").exists()
        assert not (tool_dest / "README.md").exists()
        assert not (tool_dest / "helper.py").exists()

    def test_graceful_without_tools_dir(self, tmp_path):
        """Only legacy tool should be copied when tools/ doesn't exist."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        legacy_tool = tmp_path / "app" / "sandbox" / "inspect-plugin.js"
        legacy_tool.parent.mkdir(parents=True)
        legacy_tool.write_text("// legacy")

        with _patch_paths(legacy=legacy_tool, tools=tmp_path / "no-tools"):
            sup._install_tools(workdir)

        tool_dest = workdir / ".opencode" / "tool"
        assert (tool_dest / "create-pull-request.js").exists()
        js_files = list(tool_dest.glob("*.js"))
        assert len(js_files) == 1

    def test_no_tools_at_all(self, tmp_path):
        """Should be a no-op when neither legacy tool nor tools/ exist."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        with _patch_paths(legacy=tmp_path / "no-legacy", tools=tmp_path / "no-tools"):
            sup._install_tools(workdir)

        assert not (workdir / ".opencode").exists()

    def test_copies_prebuilt_deps_from_cache(self, tmp_path):
        """Should copy package.json, package-lock.json, and node_modules from image cache."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        legacy_tool = tmp_path / "app" / "sandbox" / "inspect-plugin.js"
        legacy_tool.parent.mkdir(parents=True)
        legacy_tool.write_text("// tool")

        # Build a fake deps cache mimicking /app/opencode-deps
        deps_cache = tmp_path / "opencode-deps"
        deps_cache.mkdir()
        pkg_content = {
            "name": "opencode-tools",
            "type": "module",
            "dependencies": {"@opencode-ai/plugin": "*"},
        }
        (deps_cache / "package.json").write_text(json.dumps(pkg_content))
        (deps_cache / "package-lock.json").write_text('{"lockfileVersion": 3}')
        nm = deps_cache / "node_modules" / "@opencode-ai" / "plugin"
        nm.mkdir(parents=True)
        (nm / "index.js").write_text("module.exports = {}")

        with _patch_paths(legacy=legacy_tool, tools=tmp_path / "no-tools", deps_cache=deps_cache):
            sup._install_tools(workdir)

        opencode_dir = workdir / ".opencode"
        # All three artefacts should be present
        assert (opencode_dir / "package.json").exists()
        assert (opencode_dir / "package-lock.json").exists()
        assert (opencode_dir / "node_modules").is_dir()

        pkg = json.loads((opencode_dir / "package.json").read_text())
        assert "@opencode-ai/plugin" in pkg["dependencies"]

    def test_does_not_overwrite_existing_files(self, tmp_path):
        """Pre-existing package.json or node_modules in .opencode/ should not be overwritten."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        legacy_tool = tmp_path / "app" / "sandbox" / "inspect-plugin.js"
        legacy_tool.parent.mkdir(parents=True)
        legacy_tool.write_text("// tool")

        # Build a fake deps cache
        deps_cache = tmp_path / "opencode-deps"
        deps_cache.mkdir()
        (deps_cache / "package.json").write_text('{"name": "cached"}')
        (deps_cache / "package-lock.json").write_text('{"lockfileVersion": 3}')
        (deps_cache / "node_modules").mkdir()

        # Pre-create .opencode/ with existing files (e.g. from snapshot restore)
        opencode_dir = workdir / ".opencode" / "tool"
        opencode_dir.mkdir(parents=True)
        existing_pkg = workdir / ".opencode" / "package.json"
        existing_pkg.write_text('{"name": "existing"}')

        with _patch_paths(legacy=legacy_tool, tools=tmp_path / "no-tools", deps_cache=deps_cache):
            sup._install_tools(workdir)

        # Existing package.json should be preserved, not overwritten by cache
        assert existing_pkg.read_text() == '{"name": "existing"}'

    def test_legacy_and_tools_dir_combined(self, tmp_path):
        """Both legacy tool and tools/ directory files should be installed together."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        legacy_tool = tmp_path / "app" / "sandbox" / "inspect-plugin.js"
        legacy_tool.parent.mkdir(parents=True)
        legacy_tool.write_text("// legacy")

        tools_dir = tmp_path / "app" / "sandbox" / "tools"
        tools_dir.mkdir(parents=True)
        (tools_dir / "spawn-task.js").write_text("// spawn")
        (tools_dir / "_bridge-client.js").write_text("// bridge")

        with _patch_paths(legacy=legacy_tool, tools=tools_dir):
            sup._install_tools(workdir)

        tool_dest = workdir / ".opencode" / "tool"
        assert (tool_dest / "create-pull-request.js").exists()
        assert (tool_dest / "spawn-task.js").exists()
        assert (tool_dest / "_bridge-client.js").exists()
        js_files = list(tool_dest.glob("*.js"))
        assert len(js_files) == 3


class TestInstallBinScripts:
    """Cases for _install_bin_scripts() standalone CLI installation."""

    def test_scripts_installed_to_bin(self, tmp_path):
        """JS scripts in bin/ should be copied to /usr/local/bin/ without .js extension."""
        sup = _make_supervisor()

        src = tmp_path / "app" / "agent_coordinator_sandbox_runtime" / "bin"
        src.mkdir(parents=True)
        (src / "upload-media.js").write_text("#!/usr/bin/env node\n// upload cli")

        dest = tmp_path / "usr-local-bin"
        dest.mkdir()

        with _patch_paths(
            legacy=tmp_path / "no-legacy", tools=tmp_path / "no-tools", bin_src=src, bin_dest=dest
        ):
            sup._install_bin_scripts()

        installed = dest / "upload-media"
        assert installed.exists()
        assert installed.read_text() == "#!/usr/bin/env node\n// upload cli"
        assert installed.stat().st_mode & 0o755

    def test_non_js_files_skipped(self, tmp_path):
        """Non-.js files in bin/ should not be installed."""
        sup = _make_supervisor()

        src = tmp_path / "app" / "agent_coordinator_sandbox_runtime" / "bin"
        src.mkdir(parents=True)
        (src / "upload-media.js").write_text("// cli")
        (src / "README.md").write_text("# docs")

        dest = tmp_path / "usr-local-bin"
        dest.mkdir()

        with _patch_paths(
            legacy=tmp_path / "no-legacy", tools=tmp_path / "no-tools", bin_src=src, bin_dest=dest
        ):
            sup._install_bin_scripts()

        assert (dest / "upload-media").exists()
        assert not (dest / "README").exists()

    def test_noop_when_bin_dir_missing(self, tmp_path):
        """Should be a no-op when bin/ directory doesn't exist."""
        sup = _make_supervisor()

        dest = tmp_path / "usr-local-bin"
        dest.mkdir()

        with _patch_paths(
            legacy=tmp_path / "no-legacy",
            tools=tmp_path / "no-tools",
            bin_src=tmp_path / "no-bin",
            bin_dest=dest,
        ):
            sup._install_bin_scripts()

        assert list(dest.iterdir()) == []


class TestInstallSkills:
    """Cases for _install_skills() bundled Skill installation."""

    def test_skills_dir_files_copied(self, tmp_path):
        """Bundled Skills should be copied into .opencode/skills."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        skills_dir = tmp_path / "app" / "sandbox" / "skills"
        agent_browser_dir = skills_dir / "agent-browser"
        agent_browser_dir.mkdir(parents=True)
        (agent_browser_dir / "SKILL.md").write_text("# agent-browser")

        with _patch_paths(
            legacy=tmp_path / "no-legacy",
            tools=tmp_path / "no-tools",
            skills=skills_dir,
        ):
            sup._install_skills(workdir)

        skill_dest = workdir / ".opencode" / "skills" / "agent-browser" / "SKILL.md"
        assert skill_dest.exists()
        assert skill_dest.read_text() == "# agent-browser"

    def test_skills_dir_non_directory_is_ignored(self, tmp_path):
        """A non-directory skills path should not raise or copy files."""
        sup = _make_supervisor()
        workdir = tmp_path / "workspace"
        workdir.mkdir()

        skills_file = tmp_path / "app" / "sandbox" / "skills"
        skills_file.parent.mkdir(parents=True)
        skills_file.write_text("not a directory")

        with _patch_paths(
            legacy=tmp_path / "no-legacy",
            tools=tmp_path / "no-tools",
            skills=skills_file,
        ):
            sup._install_skills(workdir)

        assert not (workdir / ".opencode" / "skills").exists()
