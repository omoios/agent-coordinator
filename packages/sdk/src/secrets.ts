import type { AgentCoordinator } from "./client.js";
import type { SecretSummary } from "./types.js";

export interface ListSecretsOptions {
  repo?: string;
  scope?: "org" | "repo";
}

export interface SetSecretOptions {
  excluded_repos?: string[];
}

export class SecretsResource {
  constructor(private client: AgentCoordinator) {}

  async list(options?: ListSecretsOptions): Promise<SecretSummary[]> {
    const params = new URLSearchParams();
    if (options?.repo) params.set("repo", options.repo);
    if (options?.scope) params.set("scope", options.scope);
    const qs = params.toString();
    return this.client._call<SecretSummary[]>(
      `/api/secrets${qs ? `?${qs}` : ""}`,
    );
  }

  async set(
    key: string,
    value: string,
    options?: { repo?: string } & SetSecretOptions,
  ): Promise<void> {
    const qs = options?.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
    await this.client._call(`/api/secrets/${encodeURIComponent(key)}${qs}`, {
      method: "PUT",
      body: JSON.stringify({
        value,
        ...(options?.excluded_repos
          ? { excluded_repos: options.excluded_repos }
          : {}),
      }),
    });
  }

  async delete(key: string, options?: { repo?: string }): Promise<boolean> {
    const qs = options?.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
    try {
      await this.client._call(
        `/api/secrets/${encodeURIComponent(key)}${qs}`,
        { method: "DELETE" },
      );
      return true;
    } catch (e) {
      if (
        e instanceof Error &&
        "status" in e &&
        (e as { status?: number }).status === 404
      ) {
        return false;
      }
      throw e;
    }
  }
}
