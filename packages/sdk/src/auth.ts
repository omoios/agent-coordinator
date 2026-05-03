import type { AgentCoordinator } from "./client.js";

/**
 * Onboarding helpers — minting api keys etc. Most SDK consumers won't use
 * this at runtime; it's intended for one-time setup scripts that bootstrap
 * a customer/org and then store the resulting api-key elsewhere.
 *
 * Note: api-key creation requires a signed-in cookie, not another api-key.
 * The SDK doesn't manage cookies, so `apiKeys.create` accepts an explicit
 * cookie header passed by the caller (e.g., from a prior sign-in).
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

export class ApiKeysResource {
  constructor(private client: AgentCoordinator) {}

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
}
