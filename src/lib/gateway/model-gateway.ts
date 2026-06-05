/**
 * ModelGateway — "abstract any LLM gateway" (architecture-ports.md §5).
 *
 * The gateway is OpenAI-compatible: the control plane mints a run-scoped key,
 * the sandbox calls `baseUrl/chat/completions` with it, the control plane
 * meters + revokes.
 *
 * Adapters: FakeGateway, OwnGateway (our minter + optional Portkey routing),
 * LiteLLMGateway (/key/generate + /key/info + /spend/*).
 */

export interface RunKey {
  key: string;
  baseUrl: string;
  expiresAt: number | null;
}

export interface ModelGateway {
  /** Adapter label — "fake" | "own" | "litellm" | "portkey"; never a model/provider default. */
  readonly name: string;

  /**
   * Mint a run-scoped API key with route-level access control.
   *
   * @param input.runId - Control-plane run identifier.
   * @param input.allowedRoutes - Routes the key may access (e.g. ["/chat/completions"]).
   *                              MUST NOT be empty.
   * @param input.maxSpendCents - Optional spend cap in cents.
   * @param input.ttlSeconds - Key time-to-live in seconds. When omitted the key
   *                           does not expire.
   */
  mintRunKey(input: {
    runId: string;
    allowedRoutes: string[];
    maxSpendCents?: number | null;
    ttlSeconds?: number;
  }): Promise<RunKey>;

  /** Return cumulative spend for a run. Returns { spentCents: 0, tokens: 0 } when no usage is recorded. */
  getUsage(runId: string): Promise<{ spentCents: number; tokens: number }>;

  /** Revoke a previously-minted run key. Subsequent getUsage calls still return recorded data. */
  revokeRunKey(runId: string): Promise<void>;
}
