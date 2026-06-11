import { describe, it, expect } from "vitest";
import { detectEnvironment, DETECTION_FILES } from "../src/lib/environment-detect";

// Pure-logic unit tests for the Environment Detective (autodiscovery brain).
// Behavior-focused: assert the inferred package manager + commands + services +
// secrets, plus the edge cases that distinguish a real signal from noise.

describe("detectEnvironment — Node", () => {
  it("npm via package-lock.json, maps scripts to commands", () => {
    const d = detectEnvironment({
      files: {
        "package.json": JSON.stringify({
          scripts: { test: "vitest run", build: "tsc", lint: "eslint .", dev: "vite" },
        }),
        "package-lock.json": "{}",
      },
    });
    expect(d.packageManager).toBe("npm");
    expect(d.ecosystems).toEqual(["node"]);
    expect(d.installCommands).toEqual(["npm install"]);
    expect(d.testCommands).toEqual(["npm test"]); // npm test shortcut
    expect(d.buildCommands).toEqual(["npm run build"]);
    expect(d.lintCommands).toEqual(["npm run lint"]);
    expect(d.startCommands).toEqual(["npm run dev"]); // falls back to dev when no start
    expect(d.confidence).toBeGreaterThan(0.5);
  });

  it("pnpm via lockfile uses `pnpm run <script>`", () => {
    const d = detectEnvironment({
      files: { "package.json": JSON.stringify({ scripts: { test: "jest" } }), "pnpm-lock.yaml": "" },
    });
    expect(d.packageManager).toBe("pnpm");
    expect(d.installCommands).toEqual(["pnpm install"]);
    expect(d.testCommands).toEqual(["pnpm run test"]);
  });

  it("yarn via lockfile uses `yarn <script>`", () => {
    const d = detectEnvironment({
      files: { "package.json": JSON.stringify({ scripts: { build: "webpack" } }), "yarn.lock": "" },
    });
    expect(d.packageManager).toBe("yarn");
    expect(d.buildCommands).toEqual(["yarn build"]);
  });

  it("bun via bun.lockb", () => {
    const d = detectEnvironment({
      files: { "package.json": JSON.stringify({ scripts: { start: "bun run index.ts" } }), "bun.lockb": "" },
    });
    expect(d.packageManager).toBe("bun");
    expect(d.startCommands).toEqual(["bun run start"]);
  });

  it("corepack packageManager field wins over absent lockfile", () => {
    const d = detectEnvironment({
      files: { "package.json": JSON.stringify({ packageManager: "pnpm@8.6.0", scripts: {} }) },
    });
    expect(d.packageManager).toBe("pnpm");
    expect(d.sources.packageManager?.some((s) => s.includes("packageManager field"))).toBe(true);
  });

  it("package.json with no lockfile defaults to npm", () => {
    const d = detectEnvironment({ files: { "package.json": JSON.stringify({ scripts: {} }) } });
    expect(d.packageManager).toBe("npm");
    expect(d.installCommands).toEqual(["npm install"]);
  });

  it("ignores the npm placeholder test script", () => {
    const d = detectEnvironment({
      files: {
        "package.json": JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
        "package-lock.json": "{}",
      },
    });
    expect(d.testCommands).toEqual([]);
  });

  it("malformed package.json does not throw and still detects node + lockfile PM", () => {
    const d = detectEnvironment({ files: { "package.json": "{ not json", "yarn.lock": "" } });
    expect(d.ecosystems).toContain("node");
    expect(d.packageManager).toBe("yarn");
    expect(d.testCommands).toEqual([]);
  });
});

describe("detectEnvironment — Python", () => {
  it("poetry via [tool.poetry] + pytest config", () => {
    const d = detectEnvironment({
      files: { "pyproject.toml": "[tool.poetry]\nname='x'\n[tool.pytest.ini_options]\n" },
    });
    expect(d.packageManager).toBe("poetry");
    expect(d.ecosystems).toEqual(["python"]);
    expect(d.installCommands).toEqual(["poetry install"]);
    expect(d.testCommands).toEqual(["pytest"]);
  });

  it("uv via uv.lock", () => {
    const d = detectEnvironment({ files: { "pyproject.toml": "[project]\nname='x'", "uv.lock": "" } });
    expect(d.packageManager).toBe("uv");
    expect(d.installCommands).toEqual(["uv sync"]);
  });

  it("pip via requirements.txt + dev requirements, pytest from deps", () => {
    const d = detectEnvironment({
      files: {
        "requirements.txt": "flask==3.0\npytest>=8\n",
        "requirements-dev.txt": "ruff\n",
      },
    });
    expect(d.packageManager).toBe("pip");
    expect(d.installCommands).toEqual(["pip install -r requirements.txt", "pip install -r requirements-dev.txt"]);
    expect(d.testCommands).toEqual(["pytest"]);
  });

  it("editable install when only pyproject [project] present, tox test", () => {
    const d = detectEnvironment({ files: { "pyproject.toml": "[project]\nname='x'", "tox.ini": "[tox]" } });
    expect(d.packageManager).toBe("pip");
    expect(d.installCommands).toEqual(["pip install -e ."]);
    expect(d.testCommands).toEqual(["tox"]);
  });

  it("setup.py editable install", () => {
    const d = detectEnvironment({ files: { "setup.py": "from setuptools import setup" } });
    expect(d.packageManager).toBe("pip");
    expect(d.installCommands).toEqual(["pip install -e ."]);
  });
});

describe("detectEnvironment — Makefile", () => {
  it("maps targets to make commands when no language signal", () => {
    const d = detectEnvironment({
      files: { Makefile: "install:\n\tpip install\n\ntest:\n\tpytest\n\nbuild:\n\tgo build ./...\n\nlint:\n\truff\n" },
    });
    expect(d.ecosystems).toEqual(["make"]);
    expect(d.installCommands).toEqual(["make install"]);
    expect(d.testCommands).toEqual(["make test"]);
    expect(d.buildCommands).toEqual(["make build"]);
    expect(d.lintCommands).toEqual(["make lint"]);
  });

  it("ignores variable assignments (:=) and picks target synonyms", () => {
    const d = detectEnvironment({
      files: { Makefile: "CC := gcc\ncheck:\n\tpytest\nserve:\n\t./run\n" },
    });
    expect(d.testCommands).toEqual(["make check"]);
    expect(d.startCommands).toEqual(["make serve"]);
  });

  it("Makefile fills test only when the language provided none", () => {
    // Node provides test -> Makefile test target is NOT used.
    const d = detectEnvironment({
      files: {
        "package.json": JSON.stringify({ scripts: { test: "vitest" } }),
        "package-lock.json": "{}",
        Makefile: "test:\n\tmake-test\n",
      },
    });
    expect(d.testCommands).toEqual(["npm test"]);
  });
});

describe("detectEnvironment — services, secrets, base image", () => {
  it("extracts compose service names, ignoring nested config", () => {
    const d = detectEnvironment({
      files: {
        "docker-compose.yml":
          "version: '3'\nservices:\n  db:\n    image: postgres\n    ports:\n      - 5432\n  redis:\n    image: redis\nvolumes:\n  data:\n",
      },
    });
    expect(d.services).toEqual(["db", "redis"]);
  });

  it("reads required secrets from .env.example (keys only, skips comments)", () => {
    const d = detectEnvironment({
      files: { ".env.example": "# config\nAPI_KEY=\nexport DATABASE_URL=postgres://x\n\nPORT=3000\n" },
    });
    expect(d.requiredSecrets).toEqual(["API_KEY", "DATABASE_URL", "PORT"]);
  });

  it("detects base image from Dockerfile FROM, skipping scratch", () => {
    const d = detectEnvironment({
      files: { Dockerfile: "FROM node:20-alpine\nWORKDIR /app\n" },
    });
    expect(d.baseImage).toBe("node:20-alpine");
  });
});

describe("detectEnvironment — polyglot & empty", () => {
  it("polyglot installs both languages and lists both ecosystems", () => {
    const d = detectEnvironment({
      files: {
        "package.json": JSON.stringify({ scripts: { test: "vitest" } }),
        "package-lock.json": "{}",
        "requirements.txt": "pytest\n",
      },
    });
    expect(d.ecosystems).toEqual(["node", "python"]);
    expect(d.installCommands).toEqual(["npm install", "pip install -r requirements.txt"]);
    // node wins the single-pick categories (listed first)
    expect(d.testCommands).toEqual(["npm test"]);
  });

  it("empty repo yields no detection and zero confidence", () => {
    const d = detectEnvironment({ files: { "README.md": "# hi", "LICENSE": "MIT" } });
    expect(d.ecosystems).toEqual([]);
    expect(d.packageManager).toBeNull();
    expect(d.installCommands).toEqual([]);
    expect(d.testCommands).toEqual([]);
    expect(d.confidence).toBe(0);
  });

  it("presence-only paths (no content) still detect the package manager", () => {
    const d = detectEnvironment({ files: { "package.json": "{}" }, paths: ["pnpm-lock.yaml"] });
    expect(d.packageManager).toBe("pnpm");
  });

  it("records provenance for the human-approval review", () => {
    const d = detectEnvironment({
      files: { "package.json": JSON.stringify({ scripts: { test: "vitest" } }), "package-lock.json": "{}" },
    });
    expect(d.sources.installCommands?.length).toBeGreaterThan(0);
    expect(d.sources.testCommands?.length).toBeGreaterThan(0);
  });

  it("exposes the list of files the fetch layer should request", () => {
    expect(DETECTION_FILES).toContain("package.json");
    expect(DETECTION_FILES).toContain("pyproject.toml");
    expect(DETECTION_FILES).toContain(".env.example");
  });
});
