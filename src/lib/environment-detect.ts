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

  const sources: Record<string, string[]> = {};
  const note = (field: string, src: string): void => {
    (sources[field] ??= []).push(src);
  };

  const ecosystems: string[] = [];
  const node = detectNode(has, read, note);
  if (node) ecosystems.push("node");
  const python = detectPython(has, read, note);
  if (python) ecosystems.push("python");
  const make = detectMake(read, note);
  if (make) ecosystems.push("make");

  // install: every detected language installs (polyglot installs both); a
  // Makefile install/bootstrap target only fills in when no language did.
  const installCommands = [...(node?.install ?? []), ...(python?.install ?? [])];
  if (installCommands.length === 0 && make) installCommands.push(...make.install);

  // For the remaining categories, the first provider with a command wins
  // (language-specific over Makefile), but the language signal is the canonical
  // interface when present.
  const providers = [node, python, make].filter((r): r is EcosystemResult => r !== null);
  const firstOf = (key: "setup" | "test" | "lint" | "build" | "start"): string[] => {
    for (const p of providers) if (p[key].length > 0) return p[key];
    return [];
  };

  const packageManager = node?.packageManager ?? python?.packageManager ?? null;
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
      has("pyproject.toml"),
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
