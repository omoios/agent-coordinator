import type { Env } from "../../env";
import {
  type CreateGroupInput,
  type CreateTenantInput,
  type GatewayCapabilities,
  type MintedRunKey,
  type ModelGateway,
  type ProviderKeyInput,
  type RunKeyInput,
} from "./types";

/**
 * Bifrost adapter (maximhq/bifrost). Implements the neutral contract against
 * Bifrost's governance API — the customer → team → virtual-key hierarchy and
 * runtime BYOK provider-key registration, all in the Apache-2.0 core. Wire shape
 * confirmed by infra/bifrost/probe.sh.
 *
 * BYOK **is** supported here (the reason Bifrost is a first-class adapter): a
 * tenant's provider key is registered via /api/providers/{provider}/keys and
 * bound to a virtual key's provider_configs.
 */
export class BifrostGateway implements ModelGateway {
  readonly name = "bifrost";
  readonly capabilities: GatewayCapabilities = { byok: true, mintsKeys: true };

  constructor(private readonly env: Env) {}

  private base(): string | null {
    const base = this.env.BIFROST_BASE_URL?.replace(/\/+$/, "");
    return base || null;
  }

  isConfigured(): boolean {
    return this.base() !== null;
  }

  sandboxBaseUrl(): string | null {
    return this.base();
  }

  /** Bifrost governance/provider API call. Throws on non-2xx; returns parsed JSON. */
  private async call<T>(path: string, method: string, body?: unknown): Promise<T> {
    const base = this.base();
    if (!base) throw new Error("Bifrost gateway not configured");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.env.BIFROST_API_KEY) headers.Authorization = `Bearer ${this.env.BIFROST_API_KEY}`;
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`Bifrost ${method} ${path} failed: ${res.status}`);
    return (await res.json()) as T;
  }

  async mintRunKey(input: RunKeyInput): Promise<MintedRunKey> {
    const body: Record<string, unknown> = {
      name: `run-${input.runId}`,
      is_active: true,
      // Run/tenant attribution rides on the description (Bifrost VKs have no
      // free-form metadata field); spend rolls up via team_id → customer.
      description: JSON.stringify({
        run_id: input.runId,
        tenant_id: input.tenantId,
        trace_id: input.traceId ?? null,
        principal_id: input.principalId ?? null,
      }),
      ...(input.groupRef ? { team_id: input.groupRef } : {}),
    };
    const out = await this.call<{ virtual_key?: { id?: string; value?: string } }>(
      "/api/governance/virtual-keys",
      "POST",
      body,
    );
    const vk = out.virtual_key;
    if (!vk?.value || !vk?.id) throw new Error("Bifrost virtual-key create returned no id/value");
    // secret = the sk-bf-… value the run uses; ref = the VK id needed to revoke.
    return { secret: vk.value, ref: vk.id };
  }

  async revokeKey(ref: string): Promise<boolean> {
    if (!ref) return false;
    try {
      await this.call(`/api/governance/virtual-keys/${ref}`, "DELETE");
      return true;
    } catch {
      return false;
    }
  }

  async createTenant(input: CreateTenantInput): Promise<string> {
    const out = await this.call<{ customer?: { id?: string } }>(
      "/api/governance/customers",
      "POST",
      { name: input.name, ...budget(input.maxBudget) },
    );
    const id = out.customer?.id;
    if (!id) throw new Error("Bifrost customer create returned no id");
    return id;
  }

  async createGroup(input: CreateGroupInput): Promise<string> {
    const out = await this.call<{ team?: { id?: string } }>("/api/governance/teams", "POST", {
      name: input.name,
      ...(input.tenantRef ? { customer_id: input.tenantRef } : {}),
      ...budget(input.maxBudget),
    });
    const id = out.team?.id;
    if (!id) throw new Error("Bifrost team create returned no id");
    return id;
  }

  async registerProviderKey(input: ProviderKeyInput): Promise<string> {
    // Ensure the provider exists (best-effort — already-exists is fine), then add
    // the key. The key POST is the authoritative call that returns the id.
    try {
      await this.call("/api/providers", "POST", {
        provider: input.provider,
        concurrency_and_buffer_size: { concurrency: 10, buffer_size: 100 },
      });
    } catch {
      // provider already configured — ignore.
    }
    const out = await this.call<{ id?: string }>(
      `/api/providers/${input.provider}/keys`,
      "POST",
      {
        ...(input.name ? { name: input.name } : {}),
        value: input.secret,
        ...(input.models ? { models: [...input.models] } : {}),
        weight: 1.0,
      },
    );
    if (!out.id) throw new Error("Bifrost provider-key create returned no id");
    return out.id;
  }
}

/** maxBudget → Bifrost budget block (monthly reset), or nothing when absent. */
function budget(maxBudget?: number): Record<string, unknown> {
  return maxBudget != null ? { budget: { max_limit: maxBudget, reset_duration: "1M" } } : {};
}
