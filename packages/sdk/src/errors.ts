// Typed errors so consumers can branch with `instanceof` instead of
// parsing message strings. Every error subclasses AgentCoordinatorError
// so a generic catch still captures everything.

export class AgentCoordinatorError extends Error {
  /** HTTP status code if the error originated from an HTTP response. */
  readonly status?: number;
  /** Path the request was made to, when applicable. */
  readonly path?: string;

  constructor(message: string, options: { status?: number; path?: string } = {}) {
    super(message);
    this.name = "AgentCoordinatorError";
    this.status = options.status;
    this.path = options.path;
  }
}

/** 401 — missing/invalid api-key, expired session, etc. */
export class Unauthorized extends AgentCoordinatorError {
  constructor(message = "Unauthorized", path?: string) {
    super(message, { status: 401, path });
    this.name = "Unauthorized";
  }
}

/** 404 — session, message, or other resource doesn't exist (or doesn't belong to this org). */
export class NotFound extends AgentCoordinatorError {
  constructor(message = "Not found", path?: string) {
    super(message, { status: 404, path });
    this.name = "NotFound";
  }
}

/** 409 — sandbox isn't connected (yet). Common when calling /files or /start before /start has finished. */
export class SandboxNotConnected extends AgentCoordinatorError {
  constructor(message = "Sandbox not connected", path?: string) {
    super(message, { status: 409, path });
    this.name = "SandboxNotConnected";
  }
}

/** Local timeout — the run didn't terminate within the SDK's wait window. */
export class RunTimeout extends AgentCoordinatorError {
  constructor(message = "Run timed out") {
    super(message);
    this.name = "RunTimeout";
  }
}

/** Bridge / sandbox returned an error during execution. */
export class BridgeError extends AgentCoordinatorError {
  constructor(message: string) {
    super(message);
    this.name = "BridgeError";
  }
}

/** Build a typed error from a non-OK fetch Response. */
export async function fromResponse(
  res: Response,
  path: string,
): Promise<AgentCoordinatorError> {
  let bodyText = "";
  try {
    bodyText = await res.text();
  } catch {
    // ignore
  }
  let parsedMessage: string | undefined;
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown; message?: unknown };
    if (typeof parsed.error === "string") parsedMessage = parsed.error;
    else if (typeof parsed.message === "string") parsedMessage = parsed.message;
  } catch {
    // not JSON
  }
  const message =
    parsedMessage ?? (bodyText ? bodyText.slice(0, 200) : `${path} → ${res.status}`);

  if (res.status === 401) return new Unauthorized(message, path);
  if (res.status === 404) return new NotFound(message, path);
  if (res.status === 409) return new SandboxNotConnected(message, path);
  return new AgentCoordinatorError(message, { status: res.status, path });
}
