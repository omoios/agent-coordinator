/**
 * Thin GitHub App API client used by the entitlement Setup flow: read an
 * installation's metadata and enumerate the repos it grants. Reuses the App-JWT
 * machinery in github-token-resolver.ts.
 *
 * These call GitHub, so they live behind the (already-authenticated) Setup route
 * and are not on the hot spawn path.
 */
import { generateAppJwt, type GitHubAppCredentials } from "./github-token-resolver";

const GH = "https://api.github.com";
const GH_HEADERS = (auth: string) => ({
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${auth}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "agent-coordinator",
});

export interface InstallationMetadata {
  installationId: number;
  accountLogin: string;
  accountType: string; // 'Organization' | 'User'
  repositorySelection: string; // 'all' | 'selected'
  suspended: boolean;
}

export interface InstallationRepo {
  owner: string;
  name: string;
  githubRepoId: number;
  defaultBranch: string;
}

/** Read an installation's account + selection. A successful read proves the App owns it. */
export async function getInstallation(
  credentials: GitHubAppCredentials,
  installationId: number,
): Promise<InstallationMetadata> {
  const jwt = await generateAppJwt(credentials);
  const res = await fetch(`${GH}/app/installations/${installationId}`, {
    method: "GET",
    headers: GH_HEADERS(jwt),
  });
  if (!res.ok) {
    throw new Error(`getInstallation ${installationId} failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json<{
    id: number;
    account: { login: string; type: string };
    repository_selection: string;
    suspended_at: string | null;
  }>();
  return {
    installationId: data.id,
    accountLogin: data.account.login,
    accountType: data.account.type,
    repositorySelection: data.repository_selection,
    suspended: data.suspended_at != null,
  };
}

/** Mint a (full, unrestricted) installation token for the given installation. */
async function mintInstallationToken(
  credentials: GitHubAppCredentials,
  installationId: number,
): Promise<string> {
  const jwt = await generateAppJwt(credentials);
  const res = await fetch(`${GH}/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: GH_HEADERS(jwt),
  });
  if (!res.ok) {
    throw new Error(`mintInstallationToken ${installationId} failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json<{ token: string }>();
  return data.token;
}

/** List the repos an installation can access (paginated). */
export async function listInstallationRepositories(
  credentials: GitHubAppCredentials,
  installationId: number,
): Promise<InstallationRepo[]> {
  const token = await mintInstallationToken(credentials, installationId);
  const repos: InstallationRepo[] = [];
  let page = 1;
  // Bounded loop (defensive cap at 10 pages * 100 = 1000 repos).
  for (; page <= 10; page++) {
    const res = await fetch(`${GH}/installation/repositories?per_page=100&page=${page}`, {
      method: "GET",
      headers: GH_HEADERS(token),
    });
    if (!res.ok) {
      throw new Error(`listInstallationRepositories failed: ${res.status} ${await res.text()}`);
    }
    const data = await res.json<{
      total_count: number;
      repositories: Array<{
        id: number;
        name: string;
        owner: { login: string };
        default_branch?: string;
      }>;
    }>();
    for (const r of data.repositories) {
      repos.push({
        owner: r.owner.login,
        name: r.name,
        githubRepoId: r.id,
        defaultBranch: r.default_branch ?? "main",
      });
    }
    if (data.repositories.length < 100) break;
  }
  return repos;
}

/** Cap on per-file content we decode (large files are recorded present-only). */
const MAX_FETCH_FILE_BYTES = 512 * 1024;

/**
 * Discover a repo's key files via the org's installation token (Contents API).
 * Lists the repo ROOT so the Detective sees every top-level filename as presence
 * (enables extension matches like *.csproj/*.sln without enumerating each name),
 * then content-fetches the requested `paths` that exist (for parsing). Read-only,
 * best-effort: missing files are skipped; oversize/binary files are presence-only.
 *
 * SECURITY: `installationId` MUST be the caller-org's OWN installation
 * (entitlement-verified by the caller via isRepoEntitled), never a by-repo
 * lookup — minting from an arbitrary installation that happens to grant the repo
 * would let one tenant read another's repo files. Mirrors the spawn-token rule.
 */
export async function fetchRepoFiles(
  credentials: GitHubAppCredentials,
  installationId: number,
  owner: string,
  repo: string,
  paths: readonly string[],
  ref?: string,
): Promise<{ files: Record<string, string>; paths: string[] }> {
  const token = await mintInstallationToken(credentials, installationId);
  const files: Record<string, string> = {};
  const present = new Set<string>();
  const refQ = ref ? `?ref=${encodeURIComponent(ref)}` : "";

  // Root listing (best-effort): every top-level filename → presence. Lets the
  // Detective match by extension (*.csproj/*.sln, …) without naming each file.
  let rootListed = false;
  try {
    const rootRes = await fetch(`${GH}/repos/${owner}/${repo}/contents${refQ}`, {
      method: "GET",
      headers: GH_HEADERS(token),
    });
    if (rootRes.ok) {
      const entries = await rootRes.json<Array<{ name?: string; type?: string }>>();
      if (Array.isArray(entries)) {
        rootListed = true;
        for (const e of entries) if (e.type === "file" && typeof e.name === "string") present.add(e.name);
      }
    }
  } catch {
    // ignore — fall back to fetching each requested path directly
  }

  // Content-fetch the detection files we need to parse. When the root listing
  // worked, only fetch the ones that actually exist (skip 404 round-trips).
  const toFetch = rootListed ? paths.filter((p) => present.has(p)) : paths;
  await Promise.all(
    toFetch.map(async (path) => {
      const res = await fetch(`${GH}/repos/${owner}/${repo}/contents/${path}${refQ}`, {
        method: "GET",
        headers: GH_HEADERS(token),
      });
      if (!res.ok) return; // 404 (missing) or transient — best-effort skip
      const data = await res.json<{ type?: string; encoding?: string; content?: string; size?: number }>();
      if (data.type !== "file") return;
      present.add(path);
      if (data.encoding === "base64" && typeof data.content === "string" && (data.size ?? 0) <= MAX_FETCH_FILE_BYTES) {
        files[path] = Buffer.from(data.content, "base64").toString("utf-8");
      }
    }),
  );
  return { files, paths: [...present] };
}
