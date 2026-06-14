/**
 * Environment Detective — the autodiscovery brain (design pack §06,
 * `docs/design/background-agent-platform/06-environments-and-docker/environment-autodiscovery.md`).
 *
 * Given a repo's key files, infer the package manager + install / setup / test /
 * lint / build / start commands, services, and required secrets — the fields a
 * user otherwise hand-supplies to `POST /api/environments`. This is the
 * `Environment Detective` step; the `Builder`/`Verifier` (clean-sandbox
 * validation via Modal `api_validate_environment`) already exist.
 *
 * PURE + DETERMINISTIC: no I/O, no GitHub, no Modal, no clock. A separate fetch
 * layer supplies the files; the detect route returns this as a SUGGESTION the
 * user reviews before creating a profile (the design's human-approval gate —
 * detection never auto-creates, auto-validates, or injects secrets).
 *
 * Output maps onto `EnvironmentProfileInput` (`./environment-repo`): the route
 * JSON-stringifies `services` into `servicesJson` and passes `requiredSecrets`
 * through; `baseImage` is advisory.
 */

/** Files the Detective inspects. The fetch layer should request these. */
export const DETECTION_FILES: readonly string[] = [
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "pyproject.toml",
  "requirements.txt",
  "requirements-dev.txt",
  "dev-requirements.txt",
  "setup.py",
  "setup.cfg",
  "uv.lock",
  "poetry.lock",
  "tox.ini",
  "pytest.ini",
  "Makefile",
  "justfile",
  "Justfile",
  ".justfile",
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "go.sum",
  "Gemfile",
  "Gemfile.lock",
  "Rakefile",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "gradlew",
  "mix.exs",
  "mix.lock",
  "composer.json",
  "composer.lock",
  "phpunit.xml",
  "phpunit.xml.dist",
  "Package.swift",
  "build.sbt",
  "pubspec.yaml",
  "global.json",
  "Taskfile.yml",
  "Taskfile.yaml",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  ".env.example",
  ".env.sample",
  ".env.template",
];

export interface DetectInput {
  /** path -> text content for the files that could be read (presence + content). */
  files: Record<string, string>;
  /** Extra known paths whose content was not fetched (presence-only, e.g. a dir listing). */
  paths?: readonly string[];
}

export interface DetectedEnvironment {
  packageManager: string | null;
  installCommands: string[];
  setupCommands: string[];
  testCommands: string[];
  lintCommands: string[];
  buildCommands: string[];
  startCommands: string[];
  /** Service names detected from a compose file. */
  services: string[];
  /** Secret keys the repo expects (from .env.example and friends). */
  requiredSecrets: string[];
  /** Advisory base image from a Dockerfile `FROM`. */
  baseImage: string | null;
  /** Ecosystems detected (e.g. ["node"], ["node","python"]). */
  ecosystems: string[];
  /** Per-field provenance for the human-approval review (field -> source notes). */
  sources: Record<string, string[]>;
  /** 0..1 signal strength — lockfile + a test command + a known PM scores high. */
  confidence: number;
}

interface EcosystemResult {
  packageManager: string | null;
  install: string[];
  setup: string[];
  test: string[];
  lint: string[];
  build: string[];
  start: string[];
}

function emptyResult(): EcosystemResult {
  return { packageManager: null, install: [], setup: [], test: [], lint: [], build: [], start: [] };
}

/** Detect a repo's runnable environment from its key files. Pure. */
export function detectEnvironment(input: DetectInput): DetectedEnvironment {
  const files = input.files ?? {};
  const extra = input.paths ?? [];
  const has = (p: string): boolean =>
    Object.prototype.hasOwnProperty.call(files, p) || extra.includes(p);
  const read = (p: string): string | undefined => files[p];
  const allPaths = [...Object.keys(files), ...extra];
  const anyPath = (pred: (p: string) => boolean): boolean => allPaths.some(pred);

  const sources: Record<string, string[]> = {};
  const note = (field: string, src: string): void => {
    (sources[field] ??= []).push(src);
  };

  const ecosystems: string[] = [];
  const node = detectNode(has, read, note);
  if (node) ecosystems.push("node");
  const python = detectPython(has, read, note);
  if (python) ecosystems.push("python");
  const rust = detectRust(has, read, note);
  if (rust) ecosystems.push("rust");
  const go = detectGo(has, read, note);
  if (go) ecosystems.push("go");
  const ruby = detectRuby(has, read, note);
  if (ruby) ecosystems.push("ruby");
  const java = detectJava(has, read, note);
  if (java) ecosystems.push("java");
  const elixir = detectElixir(has, read, note);
  if (elixir) ecosystems.push("elixir");
  const php = detectPhp(has, read, note);
  if (php) ecosystems.push("php");
  const swift = detectSwift(has, read, note);
  if (swift) ecosystems.push("swift");
  const scala = detectScala(has, read, note);
  if (scala) ecosystems.push("scala");
  const dart = detectDart(has, read, note);
  if (dart) ecosystems.push("dart");
  const dotnet = detectDotnet(anyPath, has, note);
  if (dotnet) ecosystems.push("dotnet");
  const just = detectJust(read, note);
  if (just) ecosystems.push("just");
  const task = detectTask(read, note);
  if (task) ecosystems.push("task");
  const make = detectMake(read, note);
  if (make) ecosystems.push("make");

  // Language detectors in priority order; task runners (just, task, then Makefile)
  // are the cross-language fallback whose recipes/targets only fill a category no
  // language did.
  const langResults = [node, python, rust, go, ruby, java, elixir, php, swift, scala, dart, dotnet].filter(
    (r): r is EcosystemResult => r !== null,
  );
  const taskRunners = [just, task, make].filter((r): r is EcosystemResult => r !== null);

  // install: every detected language installs (polyglot installs each); a task
  // runner's install/bootstrap recipe only fills in when no language did.
  const installCommands = langResults.flatMap((r) => r.install);
  if (installCommands.length === 0) {
    for (const tr of taskRunners) {
      if (tr.install.length > 0) {
        installCommands.push(...tr.install);
        break;
      }
    }
  }

  // For the remaining categories, the first provider with a command wins
  // (language-specific over task runners), but the language signal is the
  // canonical interface when present.
  const providers = [...langResults, ...taskRunners];
  const firstOf = (key: "setup" | "test" | "lint" | "build" | "start"): string[] => {
    for (const p of providers) if (p[key].length > 0) return p[key];
    return [];
  };

  const packageManager = langResults.find((r) => r.packageManager !== null)?.packageManager ?? null;
  const services = detectServices(has, read, note);
  const requiredSecrets = detectRequiredSecrets(has, read, note);
  const baseImage = detectBaseImage(read, note);

  const testCommands = firstOf("test");
  const detected: DetectedEnvironment = {
    packageManager,
    installCommands,
    setupCommands: firstOf("setup"),
    testCommands,
    lintCommands: firstOf("lint"),
    buildCommands: firstOf("build"),
    startCommands: firstOf("start"),
    services,
    requiredSecrets,
    baseImage,
    ecosystems,
    sources,
    confidence: 0,
  };

  detected.confidence = scoreConfidence({
    hasLockOrManifest:
      has("package-lock.json") ||
      has("yarn.lock") ||
      has("pnpm-lock.yaml") ||
      has("bun.lockb") ||
      has("uv.lock") ||
      has("poetry.lock") ||
      has("requirements.txt") ||
      has("pyproject.toml") ||
      has("Cargo.toml") ||
      has("go.mod") ||
      has("Gemfile") ||
      has("pom.xml") ||
      has("build.gradle") ||
      has("build.gradle.kts") ||
      has("mix.exs") ||
      has("composer.json") ||
      has("Package.swift") ||
      has("build.sbt") ||
      has("pubspec.yaml") ||
      has("global.json") ||
      anyPath((p) => /\.(csproj|fsproj|vbproj|sln)$/i.test(p)),
    hasPackageManager: packageManager !== null,
    hasTest: testCommands.length > 0,
    hasBuildOrLint: detected.buildCommands.length > 0 || detected.lintCommands.length > 0,
    anyEcosystem: ecosystems.length > 0,
  });

  return detected;
}

// ── Node ─────────────────────────────────────────────────────────────────────

function detectNode(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const pkgRaw = read("package.json");
  if (pkgRaw === undefined && !has("package.json")) return null;

  const result = emptyResult();
  let scripts: Record<string, string> = {};
  let pmField: string | undefined;
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string>; packageManager?: string };
      if (pkg.scripts && typeof pkg.scripts === "object") scripts = pkg.scripts;
      if (typeof pkg.packageManager === "string") pmField = pkg.packageManager;
    } catch {
      // Malformed package.json — still a node repo; fall back to lockfile signals.
      note("packageManager", "package.json present but unparseable");
    }
  }

  // Package manager: explicit corepack field > lockfile > default npm.
  let pm = "npm";
  if (pmField) {
    pm = pmField.split("@")[0].trim() || "npm";
    note("packageManager", `package.json packageManager field (${pmField})`);
  } else if (has("pnpm-lock.yaml")) {
    pm = "pnpm";
    note("packageManager", "pnpm-lock.yaml");
  } else if (has("yarn.lock")) {
    pm = "yarn";
    note("packageManager", "yarn.lock");
  } else if (has("bun.lockb")) {
    pm = "bun";
    note("packageManager", "bun.lockb");
  } else if (has("package-lock.json") || has("npm-shrinkwrap.json")) {
    pm = "npm";
    note("packageManager", "package-lock.json");
  } else {
    note("packageManager", "package.json present, no lockfile — defaulting to npm");
  }
  result.packageManager = pm;

  result.install.push(`${pm} install`);
  note("installCommands", `${pm} (package.json)`);

  const runScript = (name: string): string => {
    if (pm === "npm") return name === "test" || name === "start" ? `npm ${name}` : `npm run ${name}`;
    if (pm === "yarn") return `yarn ${name}`;
    return `${pm} run ${name}`; // pnpm, bun
  };
  const isRealScript = (v: string | undefined): v is string =>
    typeof v === "string" && v.trim().length > 0 && !/no test specified/i.test(v);

  if (isRealScript(scripts.test)) {
    result.test.push(runScript("test"));
    note("testCommands", "package.json scripts.test");
  }
  if (isRealScript(scripts.build)) {
    result.build.push(runScript("build"));
    note("buildCommands", "package.json scripts.build");
  }
  if (isRealScript(scripts.lint)) {
    result.lint.push(runScript("lint"));
    note("lintCommands", "package.json scripts.lint");
  }
  const startName = isRealScript(scripts.start) ? "start" : isRealScript(scripts.dev) ? "dev" : null;
  if (startName) {
    result.start.push(runScript(startName));
    note("startCommands", `package.json scripts.${startName}`);
  }
  const setupName = isRealScript(scripts.setup) ? "setup" : isRealScript(scripts.bootstrap) ? "bootstrap" : null;
  if (setupName) {
    result.setup.push(runScript(setupName));
    note("setupCommands", `package.json scripts.${setupName}`);
  }
  return result;
}

// ── Python ─────────────────────────────────────────────────────────────────

function detectPython(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const pyproject = read("pyproject.toml");
  const isPython =
    pyproject !== undefined ||
    has("pyproject.toml") ||
    has("requirements.txt") ||
    has("setup.py") ||
    has("setup.cfg") ||
    has("tox.ini");
  if (!isPython) return null;

  const result = emptyResult();
  const py = pyproject ?? "";

  if (py.includes("[tool.poetry]")) {
    result.packageManager = "poetry";
    result.install.push("poetry install");
    note("packageManager", "pyproject.toml [tool.poetry]");
    note("installCommands", "poetry (pyproject.toml)");
  } else if (has("uv.lock") || py.includes("[tool.uv]")) {
    result.packageManager = "uv";
    result.install.push("uv sync");
    note("packageManager", has("uv.lock") ? "uv.lock" : "pyproject.toml [tool.uv]");
    note("installCommands", "uv (lockfile/pyproject.toml)");
  } else if (py.includes("[tool.pdm]")) {
    result.packageManager = "pdm";
    result.install.push("pdm install");
    note("packageManager", "pyproject.toml [tool.pdm]");
    note("installCommands", "pdm (pyproject.toml)");
  } else if (has("requirements.txt")) {
    result.packageManager = "pip";
    result.install.push("pip install -r requirements.txt");
    note("packageManager", "requirements.txt");
    note("installCommands", "pip (requirements.txt)");
    for (const dev of ["requirements-dev.txt", "dev-requirements.txt"]) {
      if (has(dev)) {
        result.install.push(`pip install -r ${dev}`);
        note("installCommands", `pip (${dev})`);
      }
    }
  } else if (has("setup.py") || has("setup.cfg") || py.includes("[project]")) {
    result.packageManager = "pip";
    result.install.push("pip install -e .");
    note("packageManager", has("setup.py") ? "setup.py" : py.includes("[project]") ? "pyproject.toml [project]" : "setup.cfg");
    note("installCommands", "pip editable install");
  }

  // test: pytest when configured/declared, else tox, else unittest discover.
  const pytestSignal =
    py.includes("[tool.pytest") ||
    has("pytest.ini") ||
    /(^|\s|=)pytest(\b|[<>=!~])/.test(read("requirements.txt") ?? "") ||
    /(^|\s)pytest(\b|[<>=!~])/.test(read("requirements-dev.txt") ?? "") ||
    py.includes("pytest");
  if (pytestSignal) {
    result.test.push("pytest");
    note("testCommands", "pytest (config/declared)");
  } else if (has("tox.ini")) {
    result.test.push("tox");
    note("testCommands", "tox.ini");
  }
  return result;
}

// ── Makefile ─────────────────────────────────────────────────────────────────

function detectMake(
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const mk = read("Makefile");
  if (mk === undefined) return null;

  const targets = new Set<string>();
  for (const line of mk.split("\n")) {
    // A target line: `name:` (optionally with deps) at column 0, not a variable
    // assignment (`name :=`) and not a `.PHONY`-style comment.
    const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/.exec(line);
    if (m) targets.add(m[1]);
  }
  if (targets.size === 0) return null;

  const result = emptyResult();
  const pick = (
    field: "install" | "setup" | "test" | "lint" | "build" | "start",
    candidates: string[],
    sourceField: string,
  ): void => {
    for (const t of candidates) {
      if (targets.has(t)) {
        result[field].push(`make ${t}`);
        note(sourceField, `Makefile target '${t}'`);
        return;
      }
    }
  };
  pick("install", ["install", "deps", "bootstrap"], "installCommands");
  pick("setup", ["setup", "init"], "setupCommands");
  pick("test", ["test", "tests", "check"], "testCommands");
  pick("lint", ["lint", "fmt", "format"], "lintCommands");
  pick("build", ["build", "compile", "all"], "buildCommands");
  pick("start", ["start", "run", "serve", "dev"], "startCommands");
  return result;
}

// ── Just (task runner) ───────────────────────────────────────────────────────

function detectJust(
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const jf = read("justfile") ?? read("Justfile") ?? read(".justfile");
  if (jf === undefined) return null;

  const recipes = new Set<string>();
  for (const line of jf.split("\n")) {
    // A recipe header: `name:` / `name params:` / `name: deps` at column 0, not a
    // variable assignment (`name := …`) and not a comment.
    const m = /^([a-zA-Z_][a-zA-Z0-9_-]*)(?:\s+[^:=#\n]*)?:(?!=)/.exec(line);
    if (m) recipes.add(m[1]);
  }
  if (recipes.size === 0) return null;

  const result = emptyResult();
  const pick = (
    field: "install" | "setup" | "test" | "lint" | "build" | "start",
    candidates: string[],
    sourceField: string,
  ): void => {
    for (const r of candidates) {
      if (recipes.has(r)) {
        result[field].push(`just ${r}`);
        note(sourceField, `justfile recipe '${r}'`);
        return;
      }
    }
  };
  pick("install", ["install", "deps", "bootstrap"], "installCommands");
  pick("setup", ["setup", "init"], "setupCommands");
  pick("test", ["test", "tests", "check"], "testCommands");
  pick("lint", ["lint", "fmt", "format"], "lintCommands");
  pick("build", ["build", "compile", "all"], "buildCommands");
  pick("start", ["start", "run", "serve", "dev"], "startCommands");
  return result;
}

// ── Elixir ───────────────────────────────────────────────────────────────────

function detectElixir(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  if (read("mix.exs") === undefined && !has("mix.exs")) return null;
  const result = emptyResult();
  result.packageManager = "mix";
  note("packageManager", "mix.exs");
  result.install.push("mix deps.get");
  note("installCommands", "mix (mix.exs)");
  result.build.push("mix compile");
  note("buildCommands", "mix compile");
  result.test.push("mix test");
  note("testCommands", "mix test");
  return result;
}

// ── PHP ──────────────────────────────────────────────────────────────────────

function detectPhp(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const composerRaw = read("composer.json");
  if (composerRaw === undefined && !has("composer.json")) return null;
  const result = emptyResult();
  result.packageManager = "composer";
  note("packageManager", "composer.json");
  result.install.push("composer install");
  note("installCommands", "composer (composer.json)");
  let hasTestScript = false;
  if (composerRaw) {
    try {
      const c = JSON.parse(composerRaw) as { scripts?: Record<string, unknown> };
      hasTestScript = !!c.scripts && typeof c.scripts === "object" && "test" in c.scripts;
    } catch {
      note("packageManager", "composer.json present but unparseable");
    }
  }
  if (hasTestScript) {
    result.test.push("composer test");
    note("testCommands", "composer.json scripts.test");
  } else if (has("phpunit.xml") || has("phpunit.xml.dist")) {
    result.test.push("vendor/bin/phpunit");
    note("testCommands", "phpunit config");
  }
  return result;
}

// ── Swift (SwiftPM) ──────────────────────────────────────────────────────────

function detectSwift(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  if (read("Package.swift") === undefined && !has("Package.swift")) return null;
  const result = emptyResult();
  result.packageManager = "swift";
  note("packageManager", "Package.swift");
  result.install.push("swift package resolve");
  note("installCommands", "swift (Package.swift)");
  result.build.push("swift build");
  note("buildCommands", "swift build");
  result.test.push("swift test");
  note("testCommands", "swift test");
  return result;
}

// ── Scala (sbt) ──────────────────────────────────────────────────────────────

function detectScala(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  if (read("build.sbt") === undefined && !has("build.sbt")) return null;
  const result = emptyResult();
  result.packageManager = "sbt";
  note("packageManager", "build.sbt");
  result.install.push("sbt update");
  note("installCommands", "sbt (build.sbt)");
  result.build.push("sbt compile");
  note("buildCommands", "sbt compile");
  result.test.push("sbt test");
  note("testCommands", "sbt test");
  return result;
}

// ── Dart / Flutter ───────────────────────────────────────────────────────────

function detectDart(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const pubspec = read("pubspec.yaml");
  if (pubspec === undefined && !has("pubspec.yaml")) return null;
  const text = pubspec ?? "";
  const flutter = /(^|\n)\s*flutter\s*:/.test(text) || text.includes("sdk: flutter");
  const tool = flutter ? "flutter" : "dart";
  const result = emptyResult();
  result.packageManager = tool;
  note("packageManager", flutter ? "pubspec.yaml (flutter)" : "pubspec.yaml");
  result.install.push(`${tool} pub get`);
  note("installCommands", `${tool} (pubspec.yaml)`);
  result.test.push(`${tool} test`);
  note("testCommands", `${tool} test`);
  return result;
}

// ── .NET ─────────────────────────────────────────────────────────────────────

function detectDotnet(
  anyPath: (pred: (p: string) => boolean) => boolean,
  has: (p: string) => boolean,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const hasProject = anyPath((p) => /\.(csproj|fsproj|vbproj|sln)$/i.test(p));
  if (!hasProject && !has("global.json")) return null;
  const result = emptyResult();
  result.packageManager = "dotnet";
  note("packageManager", hasProject ? "project/solution file" : "global.json");
  result.install.push("dotnet restore");
  note("installCommands", "dotnet (project/solution)");
  result.build.push("dotnet build");
  note("buildCommands", "dotnet build");
  result.test.push("dotnet test");
  note("testCommands", "dotnet test");
  return result;
}

// ── Task (go-task) ───────────────────────────────────────────────────────────

function detectTask(
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const tf =
    read("Taskfile.yml") ?? read("Taskfile.yaml") ?? read("taskfile.yml") ?? read("taskfile.yaml");
  if (tf === undefined) return null;

  // Task names are the keys one indent (2 spaces) under the top-level `tasks:`
  // map; deeper keys (cmds/desc/deps) sit at 4+ spaces and are skipped.
  const tasks = new Set<string>();
  let inTasks = false;
  for (const line of tf.split("\n")) {
    if (/^tasks\s*:/.test(line)) {
      inTasks = true;
      continue;
    }
    if (!inTasks) continue;
    if (/^\S/.test(line)) {
      inTasks = false; // dedented back to a top-level key
      continue;
    }
    const m = /^ {2}([A-Za-z0-9_-]+)\s*:/.exec(line);
    if (m) tasks.add(m[1]);
  }
  if (tasks.size === 0) return null;

  const result = emptyResult();
  const pick = (
    field: "install" | "setup" | "test" | "lint" | "build" | "start",
    candidates: string[],
    sourceField: string,
  ): void => {
    for (const t of candidates) {
      if (tasks.has(t)) {
        result[field].push(`task ${t}`);
        note(sourceField, `Taskfile task '${t}'`);
        return;
      }
    }
  };
  pick("install", ["install", "deps", "bootstrap"], "installCommands");
  pick("setup", ["setup", "init"], "setupCommands");
  pick("test", ["test", "tests", "check"], "testCommands");
  pick("lint", ["lint", "fmt", "format"], "lintCommands");
  pick("build", ["build", "compile", "all"], "buildCommands");
  pick("start", ["start", "run", "serve", "dev"], "startCommands");
  return result;
}

// ── Rust ─────────────────────────────────────────────────────────────────────

function detectRust(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  if (read("Cargo.toml") === undefined && !has("Cargo.toml")) return null;
  const result = emptyResult();
  result.packageManager = "cargo";
  note("packageManager", "Cargo.toml");
  result.install.push("cargo fetch");
  note("installCommands", "cargo (Cargo.toml)");
  result.build.push("cargo build");
  note("buildCommands", "cargo build");
  result.test.push("cargo test");
  note("testCommands", "cargo test");
  return result;
}

// ── Go ───────────────────────────────────────────────────────────────────────

function detectGo(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  if (read("go.mod") === undefined && !has("go.mod")) return null;
  const result = emptyResult();
  result.packageManager = "go";
  note("packageManager", "go.mod");
  result.install.push("go mod download");
  note("installCommands", "go modules (go.mod)");
  result.build.push("go build ./...");
  note("buildCommands", "go build");
  result.test.push("go test ./...");
  note("testCommands", "go test");
  return result;
}

// ── Ruby ─────────────────────────────────────────────────────────────────────

function detectRuby(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const gemfile = read("Gemfile");
  if (gemfile === undefined && !has("Gemfile")) return null;
  const result = emptyResult();
  result.packageManager = "bundler";
  note("packageManager", "Gemfile");
  result.install.push("bundle install");
  note("installCommands", "bundler (Gemfile)");
  if (/['"]rspec/.test(gemfile ?? "")) {
    result.test.push("bundle exec rspec");
    note("testCommands", "rspec (Gemfile)");
  } else if (has("Rakefile")) {
    result.test.push("bundle exec rake");
    note("testCommands", "Rakefile");
  }
  return result;
}

// ── Java / JVM (Maven + Gradle) ──────────────────────────────────────────────

function detectJava(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): EcosystemResult | null {
  const maven = read("pom.xml") !== undefined || has("pom.xml");
  const gradle = has("build.gradle") || has("build.gradle.kts");
  if (!maven && !gradle) return null;
  const result = emptyResult();
  if (maven) {
    result.packageManager = "maven";
    note("packageManager", "pom.xml");
    result.install.push("mvn install -DskipTests");
    note("installCommands", "maven (pom.xml)");
    result.test.push("mvn test");
    note("testCommands", "mvn test");
    result.build.push("mvn package -DskipTests");
    note("buildCommands", "mvn package");
  } else {
    const g = has("gradlew") ? "./gradlew" : "gradle";
    result.packageManager = "gradle";
    note("packageManager", has("build.gradle.kts") ? "build.gradle.kts" : "build.gradle");
    result.install.push(`${g} dependencies`);
    note("installCommands", `gradle (${has("gradlew") ? "gradlew" : "gradle"})`);
    result.test.push(`${g} test`);
    note("testCommands", `${g} test`);
    result.build.push(`${g} build -x test`);
    note("buildCommands", `${g} build`);
  }
  return result;
}

// ── Services (compose) ─────────────────────────────────────────────────────

const COMPOSE_FILES = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];

function detectServices(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): string[] {
  const file = COMPOSE_FILES.find((f) => has(f));
  if (!file) return [];
  const content = read(file);
  if (!content) return [];

  const lines = content.split("\n");
  const servicesIdx = lines.findIndex((l) => /^services\s*:/.test(l));
  if (servicesIdx === -1) return [];

  const services: string[] = [];
  let childIndent: number | null = null;
  for (let i = servicesIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const indent = line.length - line.replace(/^\s+/, "").length;
    if (indent === 0) break; // dedented to a new top-level key — services block ended
    if (childIndent === null) childIndent = indent;
    if (indent !== childIndent) continue; // deeper config under a service
    const m = /^\s+([A-Za-z0-9._-]+)\s*:/.exec(line);
    if (m) services.push(m[1]);
  }
  if (services.length > 0) note("services", `${file} services`);
  return services;
}

// ── Required secrets (.env.example) ─────────────────────────────────────────

const ENV_EXAMPLE_FILES = [".env.example", ".env.sample", ".env.template"];

function detectRequiredSecrets(
  has: (p: string) => boolean,
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): string[] {
  const file = ENV_EXAMPLE_FILES.find((f) => has(f));
  if (!file) return [];
  const content = read(file);
  if (!content) return [];

  const keys: string[] = [];
  const seen = new Set<string>();
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      keys.push(m[1]);
    }
  }
  if (keys.length > 0) note("requiredSecrets", `${file}`);
  return keys;
}

// ── Base image (Dockerfile) ─────────────────────────────────────────────────

function detectBaseImage(
  read: (p: string) => string | undefined,
  note: (field: string, src: string) => void,
): string | null {
  const df = read("Dockerfile");
  if (df === undefined) return null;
  for (const raw of df.split("\n")) {
    const m = /^\s*FROM\s+(\S+)/i.exec(raw);
    if (m && m[1].toLowerCase() !== "scratch") {
      note("baseImage", "Dockerfile FROM");
      return m[1];
    }
  }
  return null;
}

// ── Confidence ───────────────────────────────────────────────────────────────

function scoreConfidence(signals: {
  hasLockOrManifest: boolean;
  hasPackageManager: boolean;
  hasTest: boolean;
  hasBuildOrLint: boolean;
  anyEcosystem: boolean;
}): number {
  if (!signals.anyEcosystem) return 0;
  let score = 0;
  if (signals.hasLockOrManifest) score += 0.4;
  if (signals.hasPackageManager) score += 0.2;
  if (signals.hasTest) score += 0.3;
  if (signals.hasBuildOrLint) score += 0.1;
  return Math.min(1, Math.round(score * 100) / 100);
}
