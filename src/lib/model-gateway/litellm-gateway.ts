import type { Env } from "../../env";
import {
  isGatewayConfigured,
  mintRunVirtualKey,
  revokeRunVirtualKey,
  createLiteLLMOrganization,
  createLiteLLMTeam,
} from "../litellm";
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
 * LiteLLM adapter. Thin wrapper over src/lib/litellm.ts (the run-key mint/revoke
 * and org/team helpers) onto the neutral ModelGateway contract.
 *
 * BYOK is **not** supported on the open-source build — runtime provider-key
 * registration (`/model/new`) is LiteLLM Enterprise-gated, so registerProviderKey
 * fails closed with GatewayUnsupportedError. (Confirmed against main-stable; see
 * infra/litellm/PROTOTYPING.md § BYOK.)
 */
export class LiteLLMGateway implements ModelGateway {
  readonly name = "litellm";
  readonly capabilities: GatewayCapabilities = { byok: false, mintsKeys: true };

  constructor(private readonly env: Env) {}

  isConfigured(): boolean {
    return isGatewayConfigured(this.env);
  }

  sandboxBaseUrl(): string | null {
    return this.env.LITELLM_BASE_URL ?? null;
  }

  async mintRunKey(input: RunKeyInput): Promise<MintedRunKey> {
    const key = await mintRunVirtualKey(this.env, {
      runId: input.runId,
      tenantId: input.tenantId,
      traceId: input.traceId ?? null,
      teamId: input.groupRef ?? null,
      userId: input.principalId ?? null,
      models: input.models,
    });
    // LiteLLM revokes by the key value itself, so ref === secret.
    return { secret: key, ref: key };
  }

  revokeKey(ref: string): Promise<boolean> {
    return revokeRunVirtualKey(this.env, ref);
  }

  createTenant(input: CreateTenantInput): Promise<string> {
    return createLiteLLMOrganization(this.env, {
      alias: input.name,
      models: input.models,
      maxBudget: input.maxBudget,
    });
  }

  createGroup(input: CreateGroupInput): Promise<string> {
    return createLiteLLMTeam(this.env, {
      alias: input.name,
      organizationId: input.tenantRef ?? null,
      models: input.models,
      maxBudget: input.maxBudget,
    });
  }

  registerProviderKey(_input: ProviderKeyInput): Promise<string> {
    // Fail-closed: never silently no-op a BYOK registration.
    return Promise.reject(new GatewayUnsupportedError(this.name, "BYOK provider-key registration"));
  }
}
