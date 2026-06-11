import type { Env } from "../../env";
import {
  GatewayUnsupportedError,
  type CreateGroupInput,
  type CreateTenantInput,
  type GatewayCapabilities,
  type MintedRunKey,
  type ModelGateway,
  type ProviderKeyInput,
  type RunKeyInput,
} from "./types";

/**
 * DirectProviderGateway (MODEL_GATEWAY=direct) — the BYOK-direct adapter: there is
 * NO managed gateway. The tenant's own provider key (an encrypted tenant secret,
 * e.g. ANTHROPIC_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY) is injected into the
 * sandbox and used directly against the provider's API.
 *
 * This is the zero-infrastructure model path: no LiteLLM (whose key-minting +
 * org/team management is Enterprise-gated), no self-hosted gateway to run. It is
 * the right choice until a managed gateway is chosen, and the reference template
 * for adding one (implement ModelGateway, register in selectModelGateway, pass the
 * conformance test).
 *
 * Capabilities:
 * - mintsKeys=false → the control plane neither mints nor revokes a key; the spawn
 *   path leaves the tenant's raw provider key in place (passthrough). It only
 *   injects OPENAI_BASE_URL when MODEL_PROVIDER_BASE_URL is set (for OpenAI-
 *   compatible providers like OpenRouter); otherwise the provider default is used.
 * - byok=false → there is no gateway to register a provider key WITH, so
 *   registerProviderKey is unsupported (the key is used directly, not registered).
 *
 * The key-management methods (mint/createTenant/createGroup/registerProviderKey)
 * fail closed with GatewayUnsupportedError: with mintsKeys=false the spawn path
 * never calls mintRunKey, so reaching one of these is a wiring bug, not a runtime
 * fallback.
 */
export class DirectProviderGateway implements ModelGateway {
  readonly name = "direct";
  readonly capabilities: GatewayCapabilities = { byok: false, mintsKeys: false };

  constructor(private readonly env: Env) {}

  /** Always available — direct/BYOK needs no gateway service to be reachable. */
  isConfigured(): boolean {
    return true;
  }

  /**
   * Optional OpenAI-compatible base URL (e.g. https://openrouter.ai/api/v1).
   * Null → no OPENAI_BASE_URL is injected and the provider's own default endpoint
   * is used (the common case for direct Anthropic/OpenAI keys).
   */
  sandboxBaseUrl(): string | null {
    const base = this.env.MODEL_PROVIDER_BASE_URL?.trim();
    return base ? base : null;
  }

  async mintRunKey(_input: RunKeyInput): Promise<MintedRunKey> {
    throw new GatewayUnsupportedError(this.name, "mintRunKey (direct/BYOK uses the tenant key directly)");
  }

  /** No managed key exists, so there is nothing to revoke — a harmless no-op. */
  async revokeKey(_ref: string): Promise<boolean> {
    return true;
  }

  async createTenant(_input: CreateTenantInput): Promise<string> {
    throw new GatewayUnsupportedError(this.name, "createTenant");
  }

  async createGroup(_input: CreateGroupInput): Promise<string> {
    throw new GatewayUnsupportedError(this.name, "createGroup");
  }

  async registerProviderKey(_input: ProviderKeyInput): Promise<string> {
    throw new GatewayUnsupportedError(this.name, "registerProviderKey");
  }
}
