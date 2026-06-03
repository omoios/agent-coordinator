// Thin, dependency-free client for the agent-coordinator control plane's auth
// surface. We talk to Better Auth's REST endpoints (`/api/auth/*`) and the
// account helpers (`/api/me/github*`) directly with `credentials: "include"`
// so the session cookie rides along cross-origin (dev: chat :5174 → worker
// :8789). Deliberately not the better-auth React client — keeping this as plain
// fetch avoids adding a dependency to the chat package for this first pass.

/** Resolve the control-plane worker origin. Override with VITE_BASE_URL. */
export function controlPlaneUrl(): string {
  const fromEnv = import.meta.env.VITE_BASE_URL as string | undefined;
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  return import.meta.env.DEV
    ? "http://localhost:8789"
    : "https://agent-coordinator.kevin-c73.workers.dev";
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${controlPlaneUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message =
      (data && (data.error || data.message)) || `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

// ── Capability probe ─────────────────────────────────────────────────────────

export interface AppConfig {
  emailPassword: boolean;
  githubConfigured: boolean;
  githubAppConfigured: boolean;
}

export function getConfig(): Promise<AppConfig> {
  return api<AppConfig>("/api/config");
}

// ── Session / auth ───────────────────────────────────────────────────────────

export interface SessionUser {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
  emailVerified?: boolean;
}

export interface SessionResponse {
  user: SessionUser;
  session: { id: string };
}

/** Current session, or null when signed out. */
export async function getSession(): Promise<SessionResponse | null> {
  try {
    const data = await api<SessionResponse | null>("/api/auth/get-session");
    return data && (data as SessionResponse).user ? (data as SessionResponse) : null;
  } catch {
    return null;
  }
}

export function signUpEmail(input: { email: string; password: string; name: string }) {
  return api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify(input) });
}

export function signInEmail(input: { email: string; password: string }) {
  return api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify(input) });
}

export function signOut() {
  return api("/api/auth/sign-out", { method: "POST", body: JSON.stringify({}) });
}

/** Begin the GitHub OAuth dance; returns the URL to redirect the browser to. */
async function socialUrl(endpoint: string, callbackURL: string): Promise<string> {
  const data = await api<{ url?: string; redirect?: boolean }>(endpoint, {
    method: "POST",
    body: JSON.stringify({ provider: "github", callbackURL }),
  });
  if (!data.url) throw new ApiError("No redirect URL returned by the server.", 502);
  return data.url;
}

/** Sign in with GitHub (creates or links per accountLinking config). */
export function signInGithubUrl(callbackURL: string) {
  return socialUrl("/api/auth/sign-in/social", callbackURL);
}

/** Link GitHub to the *already signed-in* account. */
export function linkGithubUrl(callbackURL: string) {
  return socialUrl("/api/auth/link-social", callbackURL);
}

// ── GitHub account / repos ─────────────────────────────────────────────────────

/** The org's GitHub App installation summary (control-plane source of truth, not
 *  the per-user OAuth token). Present when the org has a bound installation. */
export interface GithubInstallationSummary {
  installationId: number;
  accountLogin: string;
  repositorySelection: string;
  repoCount: number;
}

export interface GithubStatus {
  linked: boolean;
  accountId?: string;
  scope?: string | null;
  expiresAt?: string | null;
  installation?: GithubInstallationSummary | null;
}

export function getGithubStatus(): Promise<GithubStatus> {
  return api<GithubStatus>("/api/me/github");
}

export interface InstallationRepo {
  owner: string;
  name: string;
  fullName: string;
  githubRepoId: number | null;
}

export interface OrgInstallation {
  installationId: number;
  accountLogin: string;
  accountType: string;
  repositorySelection: string;
  suspended: boolean;
  repos: InstallationRepo[];
}

/** List the org's GitHub App installations and the repos they grant (seeded /
 *  webhook-materialized; no OAuth round-trip, no live GitHub call). */
export function listInstallations(): Promise<{ installations: OrgInstallation[] }> {
  return api("/api/me/github/installations");
}

export function getGithubToken(): Promise<{ accessToken: string; expiresAt: string | null }> {
  return api("/api/me/github/token");
}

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

export function listRepos(): Promise<{ repos: UserRepo[] }> {
  return api("/api/me/github/repos");
}

export function createRepo(input: {
  name: string;
  private?: boolean;
  description?: string;
}): Promise<{ repo: UserRepo }> {
  return api("/api/me/github/repos", { method: "POST", body: JSON.stringify(input) });
}
