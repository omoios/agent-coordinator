import type { AgentCoordinator } from "./client.js";
import type { SecretSummary } from "./types.js";

/** Non-repo, non-org scope types for scoped secrets. */
export type SecretScope = "team" | "environment" | "user";

/** Lifecycle status reachable via the enable/disable endpoint. */
export type SecretStatus = "active" | "disabled";

/**
 * Query options for listing secrets.
 *
 * - Omit everything → org-level secrets.
 * - `repo` → repo-scoped secrets (mutually exclusive with `scope`).
 * - `scope: "org" | "repo"` → that scope, no id needed.
 * - `scope: "team" | "environment" | "user"` → REQUIRES the matching id
 *   (`teamId` / `environmentProfileId` / `userId`); the backend returns 400
 *   without it.
 */
export interface ListSecretsOptions {
  repo?: string;
  scope?: "org" | "repo" | SecretScope;
  /** Required when `scope === "team"`. */
  teamId?: string;
  /** Required when `scope === "environment"`. */
  environmentProfileId?: string;
  /** Required when `scope === "user"`. */
  userId?: string;
}

export interface SetSecretOptions {
  excluded_repos?: string[];
}

/**
 * Scope targeting for set()/delete(). `repo` is mutually exclusive with
 * `scope`. For `scope: "team" | "environment" | "user"` the matching id is
 * required; the SDK maps it to the backend's generic `scope_id` query param.
 */
export interface SecretScopeOptions {
  repo?: string;
  scope?: SecretScope;
  /** Required when `scope === "team"`. */
  teamId?: string;
  /** Required when `scope === "environment"`. */
  environmentProfileId?: string;
  /** Required when `scope === "user"`. */
  userId?: string;
}

/** Resolve the scope id for set()/delete() from the typed option fields. */
function scopeIdFor(options: SecretScopeOptions): string | undefined {
  switch (options.scope) {
    case "team":
      return options.teamId;
    case "environment":
      return options.environmentProfileId;
    case "user":
      return options.userId;
    default:
      return undefined;
  }
}

/**
 * Build the query string for set()/delete(). The backend reads `scope_id`
 * (generic) for the non-repo scopes — see src/index.ts PUT/DELETE handlers.
 */
function buildScopeQuery(options?: SecretScopeOptions): string {
  if (!options) return "";
  const params = new URLSearchParams();
  if (options.repo) {
    params.set("repo", options.repo);
  } else if (options.scope) {
    params.set("scope", options.scope);
    const scopeId = scopeIdFor(options);
    if (!scopeId) {
      throw new Error(
        `secrets: scope="${options.scope}" requires a matching ` +
          `${options.scope === "team" ? "teamId" : options.scope === "environment" ? "environmentProfileId" : "userId"}`,
      );
    }
    params.set("scope_id", scopeId);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export class SecretsResource {
  constructor(private client: AgentCoordinator) {}

  async list(options?: ListSecretsOptions): Promise<SecretSummary[]> {
    const params = new URLSearchParams();
    if (options?.repo) params.set("repo", options.repo);
    if (options?.scope) params.set("scope", options.scope);
    // The list endpoint reads the per-scope id param names (not scope_id).
    if (options?.teamId) params.set("teamId", options.teamId);
    if (options?.environmentProfileId) {
      params.set("environmentProfileId", options.environmentProfileId);
    }
    if (options?.userId) params.set("userId", options.userId);
    const qs = params.toString();
    return this.client._call<SecretSummary[]>(
      `/api/secrets${qs ? `?${qs}` : ""}`,
    );
  }

  async set(
    key: string,
    value: string,
    options?: SecretScopeOptions & SetSecretOptions,
  ): Promise<void> {
    const qs = buildScopeQuery(options);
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

  async delete(key: string, options?: SecretScopeOptions): Promise<boolean> {
    const qs = buildScopeQuery(options);
    try {
      await this.client._call(`/api/secrets/${encodeURIComponent(key)}${qs}`, {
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

  /**
   * Flip a secret's lifecycle status between active and disabled WITHOUT
   * deleting it. A disabled secret is excluded from value reads (it stops being
   * injected into runs) but its row and version history are preserved, so it can
   * be re-enabled. Scope targeting matches set()/delete(). Revoke is a separate,
   * non-reversible op and is intentionally not reachable here.
   */
  async setStatus(
    key: string,
    status: SecretStatus,
    options?: SecretScopeOptions,
  ): Promise<void> {
    const qs = buildScopeQuery(options);
    await this.client._call(
      `/api/secrets/${encodeURIComponent(key)}/status${qs}`,
      {
        method: "PUT",
        body: JSON.stringify({ status }),
      },
    );
  }

  /** Disable a secret (excluded from value reads; re-enable with enable()). */
  disable(key: string, options?: SecretScopeOptions): Promise<void> {
    return this.setStatus(key, "disabled", options);
  }

  /** Re-enable a previously disabled secret. */
  enable(key: string, options?: SecretScopeOptions): Promise<void> {
    return this.setStatus(key, "active", options);
  }
}
