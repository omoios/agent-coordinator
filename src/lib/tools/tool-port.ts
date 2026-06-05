/**
 * ToolPort — maps to the MCP (Model Context Protocol) tool ecosystem.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md §3 (Tool / Capability).
 * Lifecycle: initialize → (list, call)* → shutdown.
 * Every call is tenant-scoped via `tenantId: string`.
 */
export interface ToolSpec {
  name: string;
  description: string;
}

export interface ToolResult {
  ok: boolean;
  output?: unknown;
  error?: string;
}

export interface ToolPort {
  readonly name: string;

  /** Prepare the tool runtime (e.g. start MCP subprocess, load plugins). */
  initialize(): Promise<void>;

  /** Enumerate every tool this port exposes. */
  list(): Promise<ToolSpec[]>;

  /**
   * Invoke a tool by name.
   * @param tenantId — scoping context; implementations MUST NOT leak cross-tenant data.
   * @param name — tool name (returned by list()).
   * @param args — structured input, caller-supplied.
   * @returns ToolResult — typed success/failure; never throws for logical errors.
   */
  call(
    tenantId: string,
    name: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<ToolResult>;

  /** Tear down the tool runtime. */
  shutdown(): Promise<void>;
}
