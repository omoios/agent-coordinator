import type { AgentCoordinator } from "./client.js";
import type { SecretSummary } from "./types.js";

/**
 * Per-org tenant secrets. Encrypted server-side under the org's HKDF-derived
 * AES-GCM key — values are never returned by `list()`. The agent receives
 * decrypted values as env vars when the sandbox spawns.
 */
export class SecretsResource {
  constructor(private client: AgentCoordinator) {}

  async list(): Promise<SecretSummary[]> {
    return this.client._call<SecretSummary[]>("/api/secrets");
  }

  async set(key: string, value: string): Promise<void> {
    await this.client._call(`/api/secrets/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  }

  async delete(key: string): Promise<boolean> {
    try {
      await this.client._call(`/api/secrets/${encodeURIComponent(key)}`, {
        method: "DELETE",
      });
      return true;
    } catch (e) {
      // 404 means the key didn't exist — surface as `false` rather than throwing.
      if (e instanceof Error && "status" in e && (e as { status?: number }).status === 404) {
        return false;
      }
      throw e;
    }
  }
}
