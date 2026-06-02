/**
 * GitHub REST helpers that act *on behalf of a signed-in user*, using that
 * user's stored OAuth token (decrypted via `auth.api.getAccessToken`).
 *
 * This is distinct from `github-app-client.ts` / `github-token-resolver.ts`,
 * which use the GitHub *App* installation token for clone/push. Those are the
 * data-plane credentials; the helpers here are the "let me see/create my own
 * repos right after signing in" path the account UI calls.
 */

const GITHUB_API = "https://api.github.com";

export interface UserRepo {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  htmlUrl: string;
  description: string | null;
  defaultBranch: string;
  updatedAt: string | null;
}

interface GithubRepoPayload {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  description: string | null;
  default_branch: string;
  updated_at: string | null;
}

function mapRepo(r: GithubRepoPayload): UserRepo {
  return {
    id: r.id,
    name: r.name,
    fullName: r.full_name,
    private: r.private,
    htmlUrl: r.html_url,
    description: r.description,
    defaultBranch: r.default_branch,
    updatedAt: r.updated_at,
  };
}

function headers(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "agent-coordinator",
  };
}

/** A GitHub API error surfaced with the upstream status so callers can map it. */
export class GithubApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GithubApiError";
  }
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string };
    return body.message ?? res.statusText;
  } catch {
    return res.statusText;
  }
}

/** List repos the user owns, most-recently-updated first (max 100). */
export async function listUserRepos(token: string): Promise<UserRepo[]> {
  const res = await fetch(
    `${GITHUB_API}/user/repos?per_page=100&sort=updated&affiliation=owner`,
    { headers: headers(token) },
  );
  if (!res.ok) {
    throw new GithubApiError(`GitHub list repos failed: ${await readError(res)}`, res.status);
  }
  const body = (await res.json()) as GithubRepoPayload[];
  return body.map(mapRepo);
}

export interface CreateRepoInput {
  name: string;
  private?: boolean;
  description?: string;
  /** Seed with an initial commit so the repo is immediately cloneable. */
  autoInit?: boolean;
}

/** Create a repo owned by the authenticated user. */
export async function createUserRepo(token: string, input: CreateRepoInput): Promise<UserRepo> {
  const res = await fetch(`${GITHUB_API}/user/repos`, {
    method: "POST",
    headers: { ...headers(token), "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      private: input.private ?? true,
      description: input.description,
      auto_init: input.autoInit ?? true,
    }),
  });
  if (!res.ok) {
    throw new GithubApiError(`GitHub create repo failed: ${await readError(res)}`, res.status);
  }
  return mapRepo((await res.json()) as GithubRepoPayload);
}
