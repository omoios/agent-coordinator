import type { AgentCoordinator } from "./client.js";

/** A model available to the org, as returned by `GET /api/models`. */
export interface ModelInfo {
  id: string;
  provider: string;
  label?: string;
}

export interface ListModelsResult {
  models: ModelInfo[];
}

/** A configured provider key (`GET /api/provider-keys`). Never returns secrets. */
export interface ProviderKeyInfo {
  provider: string;
  [k: string]: unknown;
}

export interface ListProviderKeysResult {
  providerKeys: ProviderKeyInfo[];
}

export interface CreateProviderKeyInput {
  provider: string;
  apiKey: string;
}

export interface ModelDefaults {
  defaultModel: string | null;
  [k: string]: unknown;
}

/** Provider-key management for BYOK (`/api/provider-keys`). */
export class ProviderKeysResource {
  constructor(private client: AgentCoordinator) {}

  /** List the org's configured provider keys (metadata only — never secrets). */
  async list(): Promise<ListProviderKeysResult> {
    return this.client._call<ListProviderKeysResult>("/api/provider-keys");
  }

  /** Store a provider api key for the org. */
  async create(input: CreateProviderKeyInput): Promise<ProviderKeyInfo> {
    return this.client._call<ProviderKeyInfo>("/api/provider-keys", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }
}

/** The org's default-model preference (`/api/models/defaults`). */
export class ModelDefaultsResource {
  constructor(private client: AgentCoordinator) {}

  /** Read the current default model. */
  async get(): Promise<ModelDefaults> {
    return this.client._call<ModelDefaults>("/api/models/defaults");
  }

  /** Set the default model for the org. */
  async set(defaultModel: string): Promise<ModelDefaults> {
    return this.client._call<ModelDefaults>("/api/models/defaults", {
      method: "PUT",
      body: JSON.stringify({ defaultModel }),
    });
  }
}

/**
 * Catalog of available models plus BYOK provider-key and default-model
 * management. Read access requires the caller's standard model-routing scope;
 * mutations require the org's settings capability.
 */
export class ModelsResource {
  readonly providerKeys: ProviderKeysResource;
  readonly defaults: ModelDefaultsResource;

  constructor(private client: AgentCoordinator) {
    this.providerKeys = new ProviderKeysResource(client);
    this.defaults = new ModelDefaultsResource(client);
  }

  /** List the models available to the caller's org. */
  async list(): Promise<ListModelsResult> {
    return this.client._call<ListModelsResult>("/api/models");
  }
}
