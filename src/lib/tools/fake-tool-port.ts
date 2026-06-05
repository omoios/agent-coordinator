import type { ToolPort, ToolSpec, ToolResult } from "./tool-port";

type ToolFn = (tenantId: string, args: Readonly<Record<string, unknown>>) => unknown;

interface FakeToolPortOptions {
  /** Keyed by tool name. The value is a function that receives tenantId and the caller's args. */
  tools?: Readonly<Record<string, ToolFn>>;
  /** Optional timeout (ms) per tool invocation. Not enforced by the default fake. */
  timeoutMs?: number;
}

/**
 * In-memory FakeToolPort for tests and the all-Fakes walking skeleton.
 *
 * - `list()` returns every tool registered via the constructor.
 * - `call()` dispatches to the registered function; a missing tool returns a typed
 *   `{ ok: false, error }` — never a throw.
 * - A tool function that throws is caught and returned as `{ ok: false, error }`.
 * - `call()` **throws** (rejects) when invoked before `initialize()` or after `shutdown()`.
 *
 * DI: constructor accepts an optional `{ tools, timeoutMs }` overrides.
 */
export class FakeToolPort implements ToolPort {
  readonly name = "fake";

  readonly #tools: Readonly<Record<string, ToolFn>>;
  readonly #timeoutMs: number | undefined;
  #initialized = false;
  #shutdown = false;

  constructor(opts?: FakeToolPortOptions) {
    this.#tools = opts?.tools ?? {};
    this.#timeoutMs = opts?.timeoutMs;
  }

  async initialize(): Promise<void> {
    this.#initialized = true;
  }

  async list(): Promise<ToolSpec[]> {
    return Object.keys(this.#tools).map((name) => ({
      name,
      description: `Fake tool: ${name}`,
    }));
  }

  async call(
    tenantId: string,
    name: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<ToolResult> {
    if (!this.#initialized) {
      throw new Error("FakeToolPort.call() — not initialized (call initialize() first)");
    }
    if (this.#shutdown) {
      throw new Error("FakeToolPort.call() — already shut down");
    }

    const fn = this.#tools[name];
    if (!fn) {
      return { ok: false, error: `Unknown tool: ${name}` };
    }

    try {
      const output = await fn(tenantId, args);
      return { ok: true, output };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async shutdown(): Promise<void> {
    this.#shutdown = true;
  }
}
