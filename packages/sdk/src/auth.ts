import type { AgentCoordinator } from "./client.js";

/**
 * Onboarding + api-key management helpers.
 *
 * Two distinct creation paths exist:
 *
 * - `apiKeys.create(...)` — Better Auth's cookie-based mint
 *   (`POST /api/auth/api-key/create`). Requires a signed-in cookie passed by
 *   the caller (the SDK doesn't manage cookies). Intended for one-time setup
 *   scripts that bootstrap a customer/org.
 * - `apiKeys.mint(...)` — the self-mint path (`POST /api/me/api-key`). Works
 *   for any authenticated principal (cookie, Bearer, or the SDK's own x-api-key)
 *   and is what an app-server / dashboard uses to issue keys on demand.
 *
 * `apiKeys.list()` and `apiKeys.revoke()` round out lifecycle management so the
 * frontend never has to hand-roll raw fetches against these routes.
 */
export class AuthResource {
  readonly apiKeys: ApiKeysResource;

  constructor(client: AgentCoordinator) {
    this.apiKeys = new ApiKeysResource(client);
  }
}

export interface CreateApiKeyInput {
  name: string;
  /** Pin the key to a specific org. Strongly recommended for multi-org users. */
  organizationId: string;
  /** Cookie header from a prior `/api/auth/sign-in/email` (or sign-up) response. */
  cookie: string;
}

export interface CreateApiKeyResult {
  key: string;
  [k: string]: unknown;
}

/** Options for the self-mint path (`POST /api/me/api-key`). */
export interface MintApiKeyInput {
  /** Human-readable label. Defaults to "self-minted" server-side. */
  name?: string;
  /** TTL in seconds. `null` = never expires. Omit for the server default. */
  expiresIn?: number | null;
  /** Permission scopes — validated against the server's scope taxonomy. */
  scopes?: string[];
  /** Key constraints (repos, environments, agentMode, …). */
  restrictions?: Record<string, unknown>;
  /** Usage caps (concurrency, perRunBudget, maxRunsPerDay). */
  limits?: Record<string, unknown>;
}

export interface MintApiKeyResult {
  id: string;
  /** The raw key — shown once. Store it now; it can't be retrieved later. */
  key: string;
  name?: string | null;
  organizationId?: string;
  scopes?: string[];
  restrictions?: Record<string, unknown>;
  limits?: Record<string, unknown>;
  [k: string]: unknown;
}

/** A single key as returned by the list endpoint (shape mirrors Better Auth). */
export interface ApiKeyListEntry {
  id?: string;
  name?: string | null;
  prefix?: string | null;
  start?: string | null;
  createdAt?: string | null;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  enabled?: boolean;
  metadata?: Record<string, unknown> | null;
  [k: string]: unknown;
}

export interface ListApiKeysResult {
  keys: ApiKeyListEntry[];
}

export class ApiKeysResource {
  constructor(private client: AgentCoordinator) {}

  /**
   * Cookie-based mint via Better Auth (`POST /api/auth/api-key/create`).
   * Requires an explicit signed-in cookie header (the SDK doesn't manage
   * cookies). For api-key/Bearer principals, prefer `mint()`.
   */
  async create(input: CreateApiKeyInput): Promise<CreateApiKeyResult> {
    const headers = new Headers({
      "Content-Type": "application/json",
      Cookie: input.cookie,
      Origin: this.client.url,
    });
    const res = await this.client._fetch(
      `${this.client.url}/api/auth/api-key/create`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: input.name,
          metadata: { organizationId: input.organizationId },
        }),
      },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`apiKeys.create → ${res.status} ${body.slice(0, 200)}`);
    }
    return (await res.json()) as CreateApiKeyResult;
  }

  /**
   * Self-mint a key for the authenticated principal (`POST /api/me/api-key`).
   * Uses the client's configured x-api-key (or cookie/Bearer if the consumer
   * routed those through). Returns the raw key once.
   */
  async mint(input: MintApiKeyInput = {}): Promise<MintApiKeyResult> {
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.expiresIn !== undefined) body.expiresIn = input.expiresIn;
    if (input.scopes !== undefined) body.scopes = input.scopes;
    if (input.restrictions !== undefined) body.restrictions = input.restrictions;
    if (input.limits !== undefined) body.limits = input.limits;

    return this.client._call<MintApiKeyResult>("/api/me/api-key", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  /** List the caller's api keys for their org (`GET /api/auth/api-key/list`). */
  async list(): Promise<ListApiKeysResult> {
    return this.client._call<ListApiKeysResult>("/api/auth/api-key/list");
  }

  /**
   * Revoke an api key by id (`POST /api/auth/api-key/revoke`). The backend
   * accepts the Better Auth `{ keyId }` shape.
   */
  async revoke(keyId: string): Promise<void> {
    await this.client._call("/api/auth/api-key/revoke", {
      method: "POST",
      body: JSON.stringify({ keyId }),
    });
  }
}
