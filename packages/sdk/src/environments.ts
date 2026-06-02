import type { AgentCoordinator } from "./client.js";
import type {
  EnvironmentInput,
  EnvironmentProfile,
  EnvironmentSecretStatus,
} from "./types.js";

export interface ListEnvironmentsOptions {
  /** Filter to environments for a single repo, as "owner/name". */
  repo?: string;
}

export class EnvironmentsResource {
  constructor(private client: AgentCoordinator) {}

  async list(options?: ListEnvironmentsOptions): Promise<EnvironmentProfile[]> {
    const qs = options?.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
    return this.client._call<EnvironmentProfile[]>(`/api/environments${qs}`);
  }

  async get(id: string): Promise<EnvironmentProfile> {
    return this.client._call<EnvironmentProfile>(
      `/api/environments/${encodeURIComponent(id)}`,
    );
  }

  async create(input: EnvironmentInput): Promise<EnvironmentProfile> {
    return this.client._call<EnvironmentProfile>("/api/environments", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async update(
    id: string,
    patch: Partial<EnvironmentInput> & { validationStatus?: string },
  ): Promise<EnvironmentProfile> {
    return this.client._call<EnvironmentProfile>(
      `/api/environments/${encodeURIComponent(id)}`,
      { method: "PUT", body: JSON.stringify(patch) },
    );
  }

  async delete(id: string): Promise<boolean> {
    try {
      await this.client._call(`/api/environments/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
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

  /** Which of the environment's declared required_secrets are present vs missing. */
  async secretStatus(id: string): Promise<EnvironmentSecretStatus> {
    return this.client._call<EnvironmentSecretStatus>(
      `/api/environments/${encodeURIComponent(id)}/secret-status`,
    );
  }
}
