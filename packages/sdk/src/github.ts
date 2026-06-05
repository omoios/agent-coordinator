import type { AgentCoordinator } from "./client.js";

/** Summary of the org's GitHub App installation (control-plane's own record). */
export interface GithubInstallationSummary {
  installationId: number;
  accountLogin: string;
  repositorySelection: string;
  repoCount: number;
}

/** Result of `GET /api/me/github` — the caller's GitHub connection status. */
export interface GithubStatus {
  linked: boolean;
  accountId?: string;
  scope?: string | null;
  expiresAt?: string | null;
  installation?: GithubInstallationSummary | null;
}

/** A repository as returned by the GitHub repo listing/creation endpoints. */
export interface GithubRepo {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  htmlUrl: string;
  description: string | null;
  defaultBranch: string;
  updatedAt: string | null;
  [k: string]: unknown;
}

export interface CreateGithubRepoInput {
  name: string;
  private?: boolean;
  description?: string;
}

/**
 * GitHub connection helpers (`GET/POST /api/me/github/*`). The repo and token
 * endpoints are browser-session only on the backend — an api-key principal is
 * refused with 403.
 */
export class GithubResource {
  constructor(private client: AgentCoordinator) {}

  /** Connection status + org installation summary (`GET /api/me/github`). */
  async status(): Promise<GithubStatus> {
    return this.client._call<GithubStatus>("/api/me/github");
  }

  /** The org's GitHub App installations (`GET /api/me/github/installations`). */
  async installations(): Promise<{ installations: unknown[] }> {
    return this.client._call<{ installations: unknown[] }>(
      "/api/me/github/installations",
    );
  }

  /** Decrypted GitHub token (`GET /api/me/github/token`). Browser-session only. */
  async token(): Promise<{ accessToken: string; expiresAt: string | null }> {
    return this.client._call<{ accessToken: string; expiresAt: string | null }>(
      "/api/me/github/token",
    );
  }

  /** List the signed-in user's repos (`GET /api/me/github/repos`). */
  async listRepos(): Promise<{ repos: GithubRepo[] }> {
    return this.client._call<{ repos: GithubRepo[] }>("/api/me/github/repos");
  }

  /** Create a repo for the signed-in user (`POST /api/me/github/repos`). */
  async createRepo(input: CreateGithubRepoInput): Promise<{ repo: GithubRepo }> {
    return this.client._call<{ repo: GithubRepo }>("/api/me/github/repos", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }
}
