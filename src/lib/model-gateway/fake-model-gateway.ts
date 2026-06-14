/**
 * In-memory FakeModelGateway for tests and the all-Fakes walking skeleton.
 *
 * Implements the FULL 8-method ModelGateway interface (types.ts). Mirrors the
 * old FakeGateway's style — records every invocation in `calls`, exposes test
 * helpers — but targets the current contract:
 *
 *   mintRunKey / revokeKey / createTenant / createGroup / registerProviderKey
 *   + isConfigured / sandboxBaseUrl / capabilities
 *
 * Capabilities are configurable; byok=false makes registerProviderKey throw
 * GatewayUnsupportedError, mintsKeys=false makes mintRunKey throw a clear error.
 *
 * @see src/lib/gateway/fake-gateway.ts (old 3-method fake, kept for S8 cleanup)
 */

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

interface KeyRecord {
  secret: string;
  ref: string;
  revoked: boolean;
}

interface CallRecord {
  method: string;
  args: Record<string, unknown>;
  result?: unknown;
}

/**
 * In-memory FakeModelGateway — the default adapter for tests.
 *
 * DI: constructor accepts optional overrides for capabilities, baseUrl, isConfigured.
 * Test helpers: `calls[]`, `isRevoked(ref)`, `revokedKeys`.
 */
export class FakeModelGateway implements ModelGateway {
  readonly name = "fake";
  readonly capabilities: GatewayCapabilities;

  /** Ordered log of every method invocation. Test-accessible for routing/spend assertions. */
  readonly calls: CallRecord[] = [];

  readonly #keys = new Map<string, KeyRecord>();
  readonly #nextId = { tenant: 0, group: 0, key: 0 };
  readonly #baseUrl: string;
  readonly #configured: boolean;

  constructor(opts?: {
    capabilities?: GatewayCapabilities;
    baseUrl?: string;
    isConfigured?: boolean;
  }) {
    this.capabilities = opts?.capabilities ?? { byok: true, mintsKeys: true };
    this.#baseUrl = opts?.baseUrl ?? "http://fake-gateway.invalid";
    this.#configured = opts?.isConfigured ?? true;
  }

  // ── Interface methods ─────────────────────────────────────────

  isConfigured(): boolean {
    return this.#configured;
  }

  sandboxBaseUrl(): string | null {
    return this.#baseUrl;
  }

  async mintRunKey(input: RunKeyInput): Promise<MintedRunKey> {
    if (!this.capabilities.mintsKeys) {
      const err = new GatewayUnsupportedError(this.name, "mintRunKey (mintsKeys=false)");
      this.calls.push({ method: "mintRunKey", args: input as unknown as Record<string, unknown>, result: err });
      throw err;
    }

    this.#nextId.key++;
    const secret = `sk-fake-${this.#nextId.key}`;
    const ref = `ref-fake-${this.#nextId.key}`;

    this.#keys.set(ref, { secret, ref, revoked: false });

    const result: MintedRunKey = { secret, ref };
    this.calls.push({ method: "mintRunKey", args: input as unknown as Record<string, unknown>, result });
    return result;
  }

  async revokeKey(ref: string): Promise<boolean> {
    const record = this.#keys.get(ref);
    if (!record || record.revoked) {
      this.calls.push({ method: "revokeKey", args: { ref }, result: false });
      return false;
    }
    record.revoked = true;
    this.calls.push({ method: "revokeKey", args: { ref }, result: true });
    return true;
  }

  async createTenant(input: CreateTenantInput): Promise<string> {
    this.#nextId.tenant++;
    const id = `fake-tenant-${this.#nextId.tenant}`;
    this.calls.push({ method: "createTenant", args: input as unknown as Record<string, unknown>, result: id });
    return id;
  }

  async createGroup(input: CreateGroupInput): Promise<string> {
    this.#nextId.group++;
    const id = `fake-group-${this.#nextId.group}`;
    this.calls.push({ method: "createGroup", args: input as unknown as Record<string, unknown>, result: id });
    return id;
  }

  async registerProviderKey(input: ProviderKeyInput): Promise<string> {
    if (!this.capabilities.byok) {
      const err = new GatewayUnsupportedError(this.name, "registerProviderKey (byok=false)");
      this.calls.push({ method: "registerProviderKey", args: input as unknown as Record<string, unknown>, result: err });
      throw err;
    }
    const id = `pk-fake-${input.provider}`;
    this.calls.push({ method: "registerProviderKey", args: input as unknown as Record<string, unknown>, result: id });
    return id;
  }

  // ── Test helpers ──────────────────────────────────────────────

  /** Check whether a key with the given ref has been revoked. */
  isRevoked(ref: string): boolean {
    return this.#keys.get(ref)?.revoked ?? false;
  }

  /** All refs of minted keys, for test assertions. */
  get mintedRefs(): readonly string[] {
    return [...this.#keys.keys()];
  }
}
