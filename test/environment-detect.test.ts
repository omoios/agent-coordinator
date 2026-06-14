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

describe("detectEnvironment — Rust / Go / Ruby / Java", () => {
  it("Rust via Cargo.toml → cargo fetch/build/test", () => {
    const d = detectEnvironment({ files: { "Cargo.toml": '[package]\nname = "x"\n' }, paths: ["Cargo.lock"] });
    expect(d.ecosystems).toEqual(["rust"]);
    expect(d.packageManager).toBe("cargo");
    expect(d.installCommands).toEqual(["cargo fetch"]);
    expect(d.buildCommands).toEqual(["cargo build"]);
    expect(d.testCommands).toEqual(["cargo test"]);
    expect(d.confidence).toBeGreaterThan(0);
  });

  it("Go via go.mod → go mod download / build / test ./...", () => {
    const d = detectEnvironment({ files: { "go.mod": "module example.com/x\n\ngo 1.22\n" } });
    expect(d.ecosystems).toEqual(["go"]);
    expect(d.packageManager).toBe("go");
    expect(d.installCommands).toEqual(["go mod download"]);
    expect(d.buildCommands).toEqual(["go build ./..."]);
    expect(d.testCommands).toEqual(["go test ./..."]);
  });

  it("Ruby via Gemfile → bundle install; rspec when declared", () => {
    const d = detectEnvironment({ files: { Gemfile: "source 'https://rubygems.org'\ngem 'rspec'\n" } });
    expect(d.ecosystems).toEqual(["ruby"]);
    expect(d.packageManager).toBe("bundler");
    expect(d.installCommands).toEqual(["bundle install"]);
    expect(d.testCommands).toEqual(["bundle exec rspec"]);
  });

  it("Ruby falls back to rake when a Rakefile is present and no rspec", () => {
    const d = detectEnvironment({ files: { Gemfile: "source 'https://rubygems.org'\n" }, paths: ["Rakefile"] });
    expect(d.testCommands).toEqual(["bundle exec rake"]);
  });

  it("Java via Maven (pom.xml) → mvn install/test/package", () => {
    const d = detectEnvironment({ files: { "pom.xml": "<project></project>" } });
    expect(d.ecosystems).toEqual(["java"]);
    expect(d.packageManager).toBe("maven");
    expect(d.installCommands).toEqual(["mvn install -DskipTests"]);
    expect(d.testCommands).toEqual(["mvn test"]);
    expect(d.buildCommands).toEqual(["mvn package -DskipTests"]);
  });

  it("Java via Gradle prefers the wrapper when gradlew is present", () => {
    const d = detectEnvironment({ files: { "build.gradle": "plugins { id 'java' }" }, paths: ["gradlew"] });
    expect(d.packageManager).toBe("gradle");
    expect(d.installCommands).toEqual(["./gradlew dependencies"]);
    expect(d.testCommands).toEqual(["./gradlew test"]);
    expect(d.buildCommands).toEqual(["./gradlew build -x test"]);
  });

  it("polyglot Go + Node installs both, Node wins single-pick categories", () => {
    const d = detectEnvironment({
      files: {
        "package.json": JSON.stringify({ scripts: { test: "vitest" } }),
        "package-lock.json": "{}",
        "go.mod": "module x\n",
      },
    });
    expect(d.ecosystems).toEqual(["node", "go"]);
    expect(d.installCommands).toEqual(["npm install", "go mod download"]);
    expect(d.testCommands).toEqual(["npm test"]);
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

describe("detectEnvironment — Justfile", () => {
  it("maps recipes to just commands when no language signal", () => {
    const d = detectEnvironment({
      files: { justfile: "install:\n    uv sync\n\ntest:\n    pytest\n\nbuild target:\n    cargo build\n\nlint:\n    ruff\n" },
    });
    expect(d.ecosystems).toEqual(["just"]);
    expect(d.installCommands).toEqual(["just install"]);
    expect(d.testCommands).toEqual(["just test"]);
    expect(d.buildCommands).toEqual(["just build"]); // recipe with params still matched by name
    expect(d.lintCommands).toEqual(["just lint"]);
  });

  it("ignores := assignments and reads the Justfile casing", () => {
    const d = detectEnvironment({
      files: { Justfile: 'tag := "1"\ncheck:\n    pytest\nserve:\n    ./run\n' },
    });
    expect(d.ecosystems).toEqual(["just"]);
    expect(d.testCommands).toEqual(["just check"]);
    expect(d.startCommands).toEqual(["just serve"]);
  });

  it("a language wins single-pick categories over a justfile", () => {
    const d = detectEnvironment({
      files: {
        "package.json": JSON.stringify({ scripts: { test: "vitest" } }),
        "package-lock.json": "{}",
        justfile: "test:\n    just-test\n",
      },
    });
    expect(d.testCommands).toEqual(["npm test"]);
    expect(d.installCommands).toEqual(["npm install"]);
  });

  it("just is preferred over make as the install fallback when both exist", () => {
    const d = detectEnvironment({
      files: {
        justfile: "install:\n    just-install\n",
        Makefile: "install:\n\tmake-install\n",
      },
    });
    expect(d.ecosystems).toEqual(["just", "make"]);
    expect(d.installCommands).toEqual(["just install"]);
  });
});

describe("detectEnvironment — Elixir / PHP / Swift / Scala / Dart / .NET / Taskfile", () => {
  it("Elixir via mix.exs", () => {
    const d = detectEnvironment({ files: { "mix.exs": "defmodule X.MixProject do\nend\n" }, paths: ["mix.lock"] });
    expect(d.ecosystems).toEqual(["elixir"]);
    expect(d.packageManager).toBe("mix");
    expect(d.installCommands).toEqual(["mix deps.get"]);
    expect(d.testCommands).toEqual(["mix test"]);
    expect(d.buildCommands).toEqual(["mix compile"]);
  });

  it("PHP via composer.json with a test script", () => {
    const d = detectEnvironment({ files: { "composer.json": JSON.stringify({ scripts: { test: "phpunit" } }) } });
    expect(d.ecosystems).toEqual(["php"]);
    expect(d.packageManager).toBe("composer");
    expect(d.installCommands).toEqual(["composer install"]);
    expect(d.testCommands).toEqual(["composer test"]);
  });

  it("PHP falls back to phpunit when composer has no test script", () => {
    const d = detectEnvironment({ files: { "composer.json": "{}" }, paths: ["phpunit.xml"] });
    expect(d.testCommands).toEqual(["vendor/bin/phpunit"]);
  });

  it("Swift via Package.swift", () => {
    const d = detectEnvironment({ files: { "Package.swift": "// swift-tools-version:5.9\n" } });
    expect(d.ecosystems).toEqual(["swift"]);
    expect(d.installCommands).toEqual(["swift package resolve"]);
    expect(d.buildCommands).toEqual(["swift build"]);
    expect(d.testCommands).toEqual(["swift test"]);
  });

  it("Scala via build.sbt", () => {
    const d = detectEnvironment({ files: { "build.sbt": 'name := "x"\n' } });
    expect(d.ecosystems).toEqual(["scala"]);
    expect(d.packageManager).toBe("sbt");
    expect(d.testCommands).toEqual(["sbt test"]);
  });

  it("Dart vs Flutter from pubspec.yaml", () => {
    const dart = detectEnvironment({ files: { "pubspec.yaml": "name: x\nenvironment:\n  sdk: '>=3.0.0'\n" } });
    expect(dart.packageManager).toBe("dart");
    expect(dart.installCommands).toEqual(["dart pub get"]);
    const flutter = detectEnvironment({ files: { "pubspec.yaml": "name: x\ndependencies:\n  flutter:\n    sdk: flutter\n" } });
    expect(flutter.packageManager).toBe("flutter");
    expect(flutter.installCommands).toEqual(["flutter pub get"]);
  });

  it(".NET via a *.csproj surfaced by the root listing (paths)", () => {
    const d = detectEnvironment({ files: {}, paths: ["App.csproj", "Program.cs"] });
    expect(d.ecosystems).toEqual(["dotnet"]);
    expect(d.packageManager).toBe("dotnet");
    expect(d.installCommands).toEqual(["dotnet restore"]);
    expect(d.buildCommands).toEqual(["dotnet build"]);
    expect(d.testCommands).toEqual(["dotnet test"]);
  });

  it(".NET via a .sln file", () => {
    const d = detectEnvironment({ files: {}, paths: ["MyApp.sln"] });
    expect(d.ecosystems).toEqual(["dotnet"]);
  });

  it("Taskfile.yml maps tasks to `task <name>`", () => {
    const d = detectEnvironment({
      files: { "Taskfile.yml": "version: '3'\ntasks:\n  install:\n    cmds:\n      - npm ci\n  test:\n    cmds:\n      - npm test\n  build:\n    cmds:\n      - tsc\n" },
    });
    expect(d.ecosystems).toEqual(["task"]);
    expect(d.installCommands).toEqual(["task install"]);
    expect(d.testCommands).toEqual(["task test"]);
    expect(d.buildCommands).toEqual(["task build"]);
  });

  it("polyglot Elixir + Taskfile: language install wins over the task runner", () => {
    const d = detectEnvironment({
      files: {
        "mix.exs": "defmodule X do\nend\n",
        "Taskfile.yml": "version: '3'\ntasks:\n  deploy:\n    cmds:\n      - echo hi\n",
      },
    });
    expect(d.ecosystems).toEqual(["elixir", "task"]);
    expect(d.installCommands).toEqual(["mix deps.get"]);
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
