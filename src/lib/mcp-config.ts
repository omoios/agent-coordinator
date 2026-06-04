/**
 * MCP Server Configuration Validation
 *
 * Validates MCP server configurations before they are persisted or
 * passed to the sandbox runtime. Implements security checks to prevent
 * command injection and path traversal attacks.
 *
 * Security constraints:
 * - Rejects shell metacharacters: ; | & $ ` < >
 * - Rejects path traversal: ../ ..
 * - Rejects absolute paths starting with /
 * - Validates npm package names against strict regex
 * - Restricts remote server URLs to the http/https scheme
 *
 * WIRING STATUS: this module is the DESIGNATED validator for user-supplied MCP
 * server configs, but the spawn path (`src/do/session-do.ts` doSpawn /
 * buildSandboxEnvVars) does not yet accept any MCP-config input — the Modal
 * create-sandbox config carries no `mcp_servers` field today. It therefore has
 * no caller on purpose. When an MCP-config input is added to the spawn path (or
 * to a persistence route), call `validateMcpServers()` here BEFORE the config
 * reaches the sandbox runtime, and drop the `rejected` entries. This is the
 * single chokepoint; do not re-implement these checks at the call site.
 */

// ── Types ────────────────────────────────────────────────────────────────────

export interface McpServerConfig {
  id?: string;
  name: string;
  type: "local" | "remote";
  command?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  repoScopes?: string[];
  enabled?: boolean;
}

export interface ValidatedMcpConfig {
  servers: McpServerConfig[];
  rejected: RejectedServer[];
}

export interface RejectedServer {
  name: string;
  reason: string;
  command?: string[];
}

export interface McpValidationError {
  code: string;
  message: string;
  serverName: string;
  details?: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

/** Shell metacharacters that could enable command injection */
const SHELL_METACHARACTERS = /[;|&$`<>]/;

/** Path traversal patterns */
const PATH_TRAVERSAL = /\.\.\//;

/** Double-dot pattern for parent directory traversal */
const PARENT_DIR = /\.\.$/;

/** Absolute path pattern */
const ABSOLUTE_PATH = /^\//;

/** Allowed URL schemes for remote MCP servers (case-insensitive). */
const ALLOWED_URL_SCHEMES = new Set(["http:", "https:"]);

/**
 * Valid npm package name regex
 * Matches: @scope/package, package-name, @scope/pkg@version, etc.
 * Rejects: path traversal, shell metacharacters, spaces
 */
const NPM_PKG_RE =
  /^(?:@[a-zA-Z0-9_-]+\/)?[a-zA-Z0-9_.-]+(?:@[a-zA-Z0-9_.-]+)?$/;

// ── Validation Functions ────────────────────────────────────────────────────

/**
 * Check if a string contains shell metacharacters
 */
function containsShellMetacharacters(value: string): boolean {
  return SHELL_METACHARACTERS.test(value);
}

/**
 * Check if a string contains path traversal patterns
 */
function containsPathTraversal(value: string): boolean {
  return PATH_TRAVERSAL.test(value) || PARENT_DIR.test(value);
}

/**
 * Check if a string is an absolute path
 */
function isAbsolutePath(value: string): boolean {
  return ABSOLUTE_PATH.test(value);
}

/**
 * Validate a single command argument
 * Returns null if valid, error message if invalid
 */
function validateCommandArg(arg: string): string | null {
  if (containsShellMetacharacters(arg)) {
    return `Shell metacharacters detected: ${arg}`;
  }
  if (containsPathTraversal(arg)) {
    return `Path traversal detected: ${arg}`;
  }
  if (isAbsolutePath(arg)) {
    return `Absolute path not allowed: ${arg}`;
  }
  return null;
}

/**
 * Validate an npm package name extracted from npx command
 */
function validateNpmPackageName(pkg: string): string | null {
  if (!NPM_PKG_RE.test(pkg)) {
    return `Invalid npm package name: ${pkg}`;
  }
  if (containsShellMetacharacters(pkg)) {
    return `Shell metacharacters in package name: ${pkg}`;
  }
  if (containsPathTraversal(pkg)) {
    return `Path traversal in package name: ${pkg}`;
  }
  return null;
}

/** npx flags that consume the FOLLOWING token as the package to install. */
const NPX_PACKAGE_FLAGS = new Set(["-p", "--package"]);

/**
 * Extract the npm package name from npx command arguments. The package — not
 * the trailing binary name — is the security-relevant token (it is what npm
 * resolves and installs), so `-p`/`--package <pkg>` is honored explicitly:
 * the token after the flag is the package, even when a separate binary name
 * trails it (`npx -p @scope/pkg binary-name`).
 *
 * Handles: `npx -y @scope/pkg`, `npx -p @scope/pkg binary`,
 * `npx --package @scope/pkg binary`, `npx pkg`.
 */
function extractNpmPackage(command: string[]): string | null {
  if (command.length < 2) return null;
  if (command[0] !== "npx") return null;

  for (let i = 1; i < command.length; i++) {
    const arg = command[i];
    // `-p @scope/pkg` / `--package @scope/pkg`: the NEXT token is the package.
    if (NPX_PACKAGE_FLAGS.has(arg)) {
      const pkg = command[i + 1];
      return pkg !== undefined && !pkg.startsWith("-") ? pkg : null;
    }
    // Skip any other flag (e.g. -y, --yes).
    if (arg.startsWith("-")) continue;
    // First bare token with no package flag = the package itself.
    return arg;
  }
  return null;
}

/**
 * Validate a local MCP server configuration
 */
function validateLocalServer(
  server: McpServerConfig,
): McpValidationError | null {
  if (!server.command || server.command.length === 0) {
    return {
      code: "MISSING_COMMAND",
      message: "Local MCP server must have a command array",
      serverName: server.name,
    };
  }

  // Validate each command argument
  for (const arg of server.command) {
    const error = validateCommandArg(arg);
    if (error) {
      return {
        code: "UNSAFE_COMMAND",
        message: error,
        serverName: server.name,
        details: `Command: ${server.command.join(" ")}`,
      };
    }
  }

  // If using npx, validate the package name
  if (server.command[0] === "npx") {
    const pkg = extractNpmPackage(server.command);
    if (pkg) {
      const pkgError = validateNpmPackageName(pkg);
      if (pkgError) {
        return {
          code: "INVALID_PACKAGE",
          message: pkgError,
          serverName: server.name,
          details: `Package: ${pkg}`,
        };
      }
    }
  }

  return null;
}

/**
 * Validate a remote MCP server configuration
 */
function validateRemoteServer(
  server: McpServerConfig,
): McpValidationError | null {
  if (!server.url) {
    return {
      code: "MISSING_URL",
      message: "Remote MCP server must have a URL",
      serverName: server.name,
    };
  }

  // Validate URL doesn't contain shell metacharacters
  if (containsShellMetacharacters(server.url)) {
    return {
      code: "UNSAFE_URL",
      message: `Shell metacharacters detected in URL: ${server.url}`,
      serverName: server.name,
    };
  }

  // Restrict the scheme to http/https. Rejects file:, data:, javascript:,
  // ftp:, ssh:, etc., and any malformed URL that cannot be parsed.
  let parsed: URL;
  try {
    parsed = new URL(server.url);
  } catch {
    return {
      code: "UNSAFE_URL",
      message: `Malformed URL: ${server.url}`,
      serverName: server.name,
    };
  }
  if (!ALLOWED_URL_SCHEMES.has(parsed.protocol.toLowerCase())) {
    return {
      code: "UNSAFE_URL",
      message: `Disallowed URL scheme "${parsed.protocol}" (only http/https): ${server.url}`,
      serverName: server.name,
    };
  }

  return null;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Validate a single MCP server configuration
 * Returns null if valid, error object if invalid
 */
export function validateMcpServer(
  server: McpServerConfig,
): McpValidationError | null {
  // Name is required
  if (!server.name || server.name.trim() === "") {
    return {
      code: "MISSING_NAME",
      message: "MCP server must have a name",
      serverName: "<unnamed>",
    };
  }

  // Validate name itself
  if (containsShellMetacharacters(server.name)) {
    return {
      code: "UNSAFE_NAME",
      message: `Shell metacharacters detected in server name: ${server.name}`,
      serverName: server.name,
    };
  }

  // Type-specific validation
  switch (server.type) {
    case "local":
      return validateLocalServer(server);
    case "remote":
      return validateRemoteServer(server);
    default:
      return {
        code: "INVALID_TYPE",
        message: `Invalid server type: ${server.type}. Must be "local" or "remote"`,
        serverName: server.name,
      };
  }
}

/**
 * Validate an array of MCP server configurations
 * Returns validated config with accepted and rejected servers
 */
export function validateMcpServers(
  servers: unknown[],
): ValidatedMcpConfig {
  const validServers: McpServerConfig[] = [];
  const rejected: RejectedServer[] = [];

  for (const server of servers) {
    // Basic type check
    if (!server || typeof server !== "object") {
      rejected.push({
        name: "<invalid>",
        reason: "Server config must be an object",
      });
      continue;
    }

    const s = server as McpServerConfig;

    // Run validation
    const error = validateMcpServer(s);
    if (error) {
      rejected.push({
        name: s.name || "<unnamed>",
        reason: error.message,
        command: s.command,
      });
    } else {
      validServers.push(s);
    }
  }

  return { servers: validServers, rejected };
}

/**
 * Check if a value is a valid MCP server configuration
 * Type guard function
 */
export function isMcpServerConfig(value: unknown): value is McpServerConfig {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.name === "string" &&
    (s.type === "local" || s.type === "remote") &&
    (s.command === undefined || Array.isArray(s.command)) &&
    (s.url === undefined || typeof s.url === "string")
  );
}

/**
 * Serialize MCP config for SESSION_CONFIG env var
 * Returns JSON string ready to be passed to sandbox runtime
 */
export function serializeMcpConfig(
  servers: McpServerConfig[],
): string {
  return JSON.stringify({ mcp_servers: servers });
}

/**
 * Build complete session config with MCP servers
 * This is the format expected by the sandbox runtime
 */
export function buildSessionConfig(options: {
  sessionId: string;
  repoOwner: string;
  repoName: string;
  branch?: string;
  baseSha?: string;
  opencodeSessionId?: string;
  provider?: string;
  model?: string;
  mcpServers?: McpServerConfig[];
}): Record<string, unknown> {
  return {
    session_id: options.sessionId,
    repo_owner: options.repoOwner,
    repo_name: options.repoName,
    branch: options.branch ?? null,
    base_sha: options.baseSha ?? null,
    opencode_session_id: options.opencodeSessionId ?? null,
    provider: options.provider ?? null,
    model: options.model ?? null,
    mcp_servers: options.mcpServers ?? [],
  };
}
