/**
 * DisruptingModelGateway — fault-injecting wrapper for the ModelGateway port.
 *
 * Delegates to an inner gateway but injects faults from the catalog on any seam
 * in `failOn`. Used by the fault-catalog tests (test/model-gateway/faults.test.ts)
 * to assert the gateway or its caller fails CLOSED on each catalogued failure mode.
 *
 * Mirrors DisruptingProvider (src/lib/ports/disruptor.ts) — same pattern, different
 * interface and fault granularity.
 */
import type {
  CreateGroupInput,
  CreateTenantInput,
  GatewayCapabilities,
  MintedRunKey,
  ModelGateway,
  ProviderKeyInput,
  RunKeyInput,
} from "./types";

/**
 * Named failure modes from the ModelGateway fault catalog.
 *
 * Each produces an error whose `.message` and (when applicable) a numeric
 * `.statusCode` match the fault, so the caller can distinguish them.
 */
export type NamedFault =
  | "rate-limit-429"
  | "provider-auth-401"
  | "quota-exhausted"
  | "model-not-routed"
  | "context-length-exceeded";

/** Thrown by DisruptingModelGateway on an injected fault. */
export class GatewayFaultError extends Error {
  readonly statusCode?: number;
  readonly fault: NamedFault;

  constructor(fault: NamedFault) {
    const statusCode = fault === "rate-limit-429" ? 429
      : fault === "provider-auth-401" ? 401
      : undefined;
    super(`gateway fault: ${fault}${statusCode != null ? ` (HTTP ${statusCode})` : ""}`);
    this.name = "GatewayFaultError";
    this.fault = fault;
    this.statusCode = statusCode;
  }
}

/** Seam names a DisruptingModelGateway can fail on. */
export type GatewaySeam =
  | "isConfigured"
  | "sandboxBaseUrl"
  | "mintRunKey"
  | "revokeKey"
  | "createTenant"
  | "createGroup"
  | "registerProviderKey";

/** Fault schedule: keyed by seam, valued by which fault to inject on that seam. */
export type FaultSchedule = Partial<Record<GatewaySeam, NamedFault>>;

export class DisruptingModelGateway implements ModelGateway {
  readonly name: string;
  readonly capabilities: GatewayCapabilities;
  readonly #inner: ModelGateway;
  readonly #schedule: Readonly<FaultSchedule>;

  constructor(inner: ModelGateway, schedule: FaultSchedule = {}) {
    this.#inner = inner;
    this.#schedule = schedule;
    this.name = `disrupting(${inner.name})`;
    this.capabilities = inner.capabilities;
  }

  #trip(seam: GatewaySeam): void {
    const fault = this.#schedule[seam];
    if (fault != null) {
      throw new GatewayFaultError(fault);
    }
  }

  isConfigured(): boolean {
    this.#trip("isConfigured");
    return this.#inner.isConfigured();
  }

  sandboxBaseUrl(): string | null {
    this.#trip("sandboxBaseUrl");
    return this.#inner.sandboxBaseUrl();
  }

  async mintRunKey(input: RunKeyInput): Promise<MintedRunKey> {
    this.#trip("mintRunKey");
    return this.#inner.mintRunKey(input);
  }

  async revokeKey(ref: string): Promise<boolean> {
    this.#trip("revokeKey");
    return this.#inner.revokeKey(ref);
  }

  async createTenant(input: CreateTenantInput): Promise<string> {
    this.#trip("createTenant");
    return this.#inner.createTenant(input);
  }

  async createGroup(input: CreateGroupInput): Promise<string> {
    this.#trip("createGroup");
    return this.#inner.createGroup(input);
  }

  async registerProviderKey(input: ProviderKeyInput): Promise<string> {
    this.#trip("registerProviderKey");
    return this.#inner.registerProviderKey(input);
  }
}
