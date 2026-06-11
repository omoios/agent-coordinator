/**
 * Neutral model-gateway contract — the swappable layer in front of providers.
 *
 * The control plane talks to *this* interface, never to LiteLLM or Bifrost
 * directly, so the gateway is a replaceable layer. Both gateways are 3-level and
 * budget-cascading; only the vocabulary differs, which the adapters hide:
 *
 *   neutral   Tenant ──→ Group ──→ run key   (+ registerProviderKey for BYOK)
 *   LiteLLM   Organization → Team → Key       BYOK = ❌ (Enterprise)
 *   Bifrost   Customer    → Team → VirtualKey  BYOK = ✅ (OSS)
 *
 * See infra/bifrost/README.md and infra/litellm/PROTOTYPING.md § Multi-tenant.
 */

/** Capabilities a caller can branch on before relying on an optional feature. */
export interface GatewayCapabilities {
  /** True if the gateway can register a tenant's own provider key at runtime. */
  readonly byok: boolean;
  /**
   * True if the gateway mints run-scoped keys the sandbox uses (litellm/bifrost).
   * False for direct/BYOK passthrough, where the tenant's own provider key is used
   * as-is and the control plane neither mints nor revokes a key.
   */
  readonly mintsKeys: boolean;
}

/** Scope for a run-scoped key. Group/principal/models omitted → unscoped key. */
export interface RunKeyInput {
  /** = run/session id, carried in key metadata for attribution. */
  readonly runId: string;
  /** organization_id — the tenant the spend belongs to. */
  readonly tenantId: string;
  /** Whole-stack trace id, to join gateway spend to the run trace. */
  readonly traceId?: string | null;
  /** Gateway group handle (LiteLLM team_id / Bifrost team id) the key rolls up to. */
  readonly groupRef?: string | null;
  /** Acting person (Better-Auth user id / email) for per-person attribution. */
  readonly principalId?: string | null;
  /** Allow-list of model aliases the key may call. Omitted → inherit the group's. */
  readonly models?: readonly string[];
}

/**
 * A minted run key. `secret` is what the run uses as `OPENAI_API_KEY`; `ref` is
 * the opaque handle for revoke (LiteLLM: equal to secret; Bifrost: the VK id,
 * which differs from the `sk-bf-…` value).
 */
export interface MintedRunKey {
  readonly secret: string;
  readonly ref: string;
}

export interface CreateTenantInput {
  readonly name: string;
  readonly models?: readonly string[];
  readonly maxBudget?: number;
}

export interface CreateGroupInput {
  readonly name: string;
  /** Parent tenant handle (LiteLLM organization_id / Bifrost customer id). */
  readonly tenantRef?: string | null;
  readonly models?: readonly string[];
  readonly maxBudget?: number;
}

export interface ProviderKeyInput {
  /** Provider id understood by the gateway, e.g. "openai", "anthropic". */
  readonly provider: string;
  /** The tenant's raw provider secret. Adapters store it; never logged. */
  readonly secret: string;
  /** Model aliases this key serves. */
  readonly models?: readonly string[];
  /** Human-readable label (e.g. the tenant key display name). */
  readonly name?: string;
}

/** Thrown by registerProviderKey on gateways without BYOK (e.g. LiteLLM OSS). */
export class GatewayUnsupportedError extends Error {
  constructor(gateway: string, feature: string) {
    super(`${gateway} gateway does not support ${feature}`);
    this.name = "GatewayUnsupportedError";
  }
}

export interface ModelGateway {
  /** Stable adapter id, e.g. "litellm" | "bifrost". */
  readonly name: string;
  readonly capabilities: GatewayCapabilities;
  /** True when this gateway is configured for the current deployment. */
  isConfigured(): boolean;
  /**
   * The base URL the sandbox uses as `OPENAI_BASE_URL` (gateway-specific), or
   * null when unconfigured. The run key from mintRunKey authenticates against it.
   */
  sandboxBaseUrl(): string | null;
  /** Mint a run-scoped key. Throws (fail-closed) on any failure. */
  mintRunKey(input: RunKeyInput): Promise<MintedRunKey>;
  /** Best-effort revoke by `ref`. Returns false (never throws) on failure. */
  revokeKey(ref: string): Promise<boolean>;
  /** Create a tenant (org/customer). Returns its gateway handle. Throws on failure. */
  createTenant(input: CreateTenantInput): Promise<string>;
  /** Create a group (team) under a tenant. Returns its handle. Throws on failure. */
  createGroup(input: CreateGroupInput): Promise<string>;
  /**
   * Register a tenant's own provider key (BYOK). Returns the gateway key ref.
   * Throws GatewayUnsupportedError when capabilities.byok is false.
   */
  registerProviderKey(input: ProviderKeyInput): Promise<string>;
}
