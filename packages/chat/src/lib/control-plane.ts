// Thin, dependency-free client for the agent-coordinator control plane's auth
// surface. We talk to Better Auth's REST endpoints (`/api/auth/*`) and the
// account helpers (`/api/me/github*`) directly with `credentials: "include"`
// so the session cookie rides along cross-origin (dev: chat :5174 → worker
// :8789). Deliberately not the better-auth React client — keeping this as plain
// fetch avoids adding a dependency to the chat package for this first pass.

import type {
  SecretSummary,
  ModelInfo,
  ProviderKeyInfo,
  ModelDefaults,
} from "@agent-coordinator/sdk";

/** Resolve the control-plane worker origin. Override with VITE_BASE_URL. */
export function controlPlaneUrl(): string {
  const fromEnv = import.meta.env.VITE_BASE_URL as string | undefined;
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  if (import.meta.env.DEV) return "http://localhost:8789";
  // Production builds MUST set VITE_BASE_URL at build time. There is no default
  // deployment — falling back to a hardcoded worker would silently send every
  // request to the wrong environment. Fail loudly instead of guessing.
  throw new Error(
    "VITE_BASE_URL is required for non-dev builds — set it to your control-plane origin at build time.",
  );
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
  defaultBranch?: string;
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

// ── GitHub App install ─────────────────────────────────────────────────────────

/** Generic install URL for the platform GitHub App. Opening this lets ANY org
 *  install (or re-configure) the app — not just omoios. After install, GitHub
 *  redirects to the app's Setup URL (`{baseUrl}/api/github/setup?installation_id=…`)
 *  which binds the installation to the user's org, then the CP redirects back to
 *  the SPA when a trusted `state` origin is supplied (see `githubInstallUrl`). */
export const GITHUB_APP_INSTALL_URL =
  "https://github.com/apps/omoios-bg-plane/installations/new";

/** Install link carrying a same-origin return URL in `state`. GitHub preserves
 *  `state` through install → the CP's Setup URL → redirect back to the SPA, so
 *  the user lands back on `returnPath` once their org is bound. */
export function githubInstallUrl(returnPath = "/onboarding/github"): string {
  // SSR-safe: `window` is undefined during the Void worker's server render (this
  // is called in JSX, not an event handler). On the server we omit the origin
  // (the CP then falls back to BETTER_AUTH_URL); the client re-render after
  // hydration supplies the real origin so the post-install redirect returns here.
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${GITHUB_APP_INSTALL_URL}?state=${encodeURIComponent(origin + returnPath)}`;
}

// ── Organization ───────────────────────────────────────────────────────────────
// Better Auth's `organization` plugin auto-mounts REST endpoints under
// `/api/auth/organization/*`. They use POST (even for reads) and accept a body.

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  createdAt: string;
  metadata?: Record<string, string> | null;
}

export interface MemberSummary {
  id: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  createdAt: string;
}

export interface TeamSummary {
  id: string;
  name: string;
  createdAt: string;
}

export interface OrgDetail {
  organization: OrganizationSummary;
  members: MemberSummary[];
  teams: TeamSummary[];
}

// Better Auth's get-full-organization returns the org fields at the top level
// with `members`/`teams`/`invitations` appended. Members carry name/email/image
// inside a nested `user` object, not flat on the member row.
interface FullOrganizationResponse extends OrganizationSummary {
  members?: Array<{
    id: string;
    userId: string;
    role: string;
    createdAt: string;
    user?: { id: string; name?: string; email?: string; image?: string | null };
  }>;
  teams?: Array<{ id: string; name: string; createdAt: string }>;
}

// Better Auth parses `metadata` to an object for us, but older/edge cases may
// still return a JSON string. Normalize so callers read `plan`/`region`
// uniformly. Never throws — malformed metadata degrades to null.
function normalizeOrgMetadata(value: unknown): Record<string, string> | null {
  if (!value) return null;
  if (typeof value === "object") return value as Record<string, string>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeOrg(org: OrganizationSummary): OrganizationSummary {
  return { ...org, metadata: normalizeOrgMetadata(org.metadata) };
}

/** Full details of the session's active org (org + members + teams). */
export async function getOrg(): Promise<OrgDetail> {
  // get-full-organization is a GET; the active org is taken from the session.
  let full = await api<FullOrganizationResponse | null>(
    "/api/auth/organization/get-full-organization",
  );
  if (!full) {
    // A fresh signup can leave the session with no activeOrganizationId, so
    // get-full-organization returns null. Mirror the server's resolveContext
    // "earliest membership" rule: adopt the first org, set it active, then
    // retry. Self-heals sessions created before an active org was ever set.
    const orgs = await api<OrganizationSummary[]>(
      "/api/auth/organization/list",
    );
    const first = Array.isArray(orgs) ? orgs[0] : undefined;
    if (first) {
      await api("/api/auth/organization/set-active", {
        method: "POST",
        body: JSON.stringify({ organizationId: first.id }),
      });
      full = await api<FullOrganizationResponse | null>(
        "/api/auth/organization/get-full-organization",
      );
    }
  }
  if (!full) throw new ApiError("No active organization for this session.", 404);

  const members: MemberSummary[] = (full.members ?? []).map((member) => ({
    id: member.id,
    userId: member.userId,
    name: member.user?.name ?? member.user?.email ?? "Member",
    email: member.user?.email ?? "",
    image: member.user?.image ?? null,
    role: member.role,
    createdAt: member.createdAt,
  }));
  const teams: TeamSummary[] = (full.teams ?? []).map((team) => ({
    id: team.id,
    name: team.name,
    createdAt: team.createdAt,
  }));

  return {
    organization: normalizeOrg({
      id: full.id,
      name: full.name,
      slug: full.slug,
      logo: full.logo ?? null,
      createdAt: full.createdAt,
      metadata: full.metadata,
    }),
    members,
    teams,
  };
}

/** Update the active org's name/logo/metadata. Returns the updated org. */
export async function updateOrg(input: {
  name?: string;
  logo?: string;
  metadata?: Record<string, string>;
}): Promise<{ organization: OrganizationSummary }> {
  // Better Auth's update endpoint takes the patch on `data` and returns the
  // updated org flat (metadata already parsed to an object).
  const org = await api<OrganizationSummary>("/api/auth/organization/update", {
    method: "POST",
    body: JSON.stringify({ data: input }),
  });
  return { organization: normalizeOrg(org) };
}

// ── API keys (Better Auth apiKey plugin — SESSION / cookie-authed) ───────────
// list + revoke require a signed-in SESSION; the SDK's x-api-key transport 401s
// against these, so the chat app must use this cookie client. The list endpoint
// returns `{ apiKeys: [...] }` (NOT a bare array, NOT `{ keys }`); revoke takes
// `{ keyId }`. Entry field names are read defensively by the store.
export interface ApiKeyRecord {
  id?: string;
  configId?: string;
  name?: string | null;
  start?: string | null;
  prefix?: string | null;
  enabled?: boolean;
  createdAt?: string | null;
  lastRequest?: string | null;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  metadata?: Record<string, unknown> | null;
}

export async function listApiKeys(): Promise<ApiKeyRecord[]> {
  const res = await api<{ apiKeys: ApiKeyRecord[] }>("/api/auth/api-key/list");
  return res.apiKeys ?? [];
}

export function revokeApiKey(keyId: string): Promise<unknown> {
  return api("/api/auth/api-key/revoke", {
    method: "POST",
    body: JSON.stringify({ keyId }),
  });
}

/** Full self-mint payload (mirrors POST /api/me/api-key). */
export interface MintApiKeyInput {
  name?: string;
  /** Seconds until expiry; `null` = never; omitted = server default (90d). */
  expiresIn?: number | null;
  restrictions?: Record<string, unknown>;
  limits?: Record<string, unknown>;
}

// Mint a key through the signed-in SESSION (cookie) — NOT the SDK's x-api-key
// transport. POST /api/me/api-key requires the `keys:mint` scope + an owner/admin
// role; a human cookie principal is full-scope, but a self-minted api-key (the
// SPA's own VITE_API_KEY) is least-privilege and lacks `keys:mint`, so minting
// via the SDK 403s `insufficient_scope`. The endpoint returns the full key string
// exactly once, so the caller MUST cache it. Returns `{ id, key }`.
export async function mintApiKey(
  input: MintApiKeyInput = {},
): Promise<{ id: string; key: string }> {
  const res = await api<{ id: string; key: string }>("/api/me/api-key", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return { id: res.id, key: res.key };
}

/** Bootstrap the SPA's own key during onboarding (cookie session). */
export function mintAppKey(): Promise<{ id: string; key: string }> {
  return mintApiKey({ name: "chat-spa" });
}

// ── Secrets + models/provider-keys (SESSION/cookie-authed) ───────────────────
// Every endpoint below requires secrets:read/secrets:write (even GET /api/models
// — models.ts:29). The SPA's own x-api-key (VITE_API_KEY) is least-privilege
// (sessions:*/runs:* only), so the SDK transport 403s `insufficient_scope` here.
// These ride the human cookie session (full-scope) like the api-key endpoints.
// Request shapes mirror the SDK resources verbatim so behavior is identical.

const secretScopeQuery = (opts?: { repo?: string }): string =>
  opts?.repo ? `?repo=${encodeURIComponent(opts.repo)}` : "";

export function listSecrets(): Promise<SecretSummary[]> {
  return api<SecretSummary[]>("/api/secrets");
}

export async function setSecret(
  key: string,
  value: string,
  opts?: { repo?: string },
): Promise<void> {
  await api(`/api/secrets/${encodeURIComponent(key)}${secretScopeQuery(opts)}`, {
    method: "PUT",
    body: JSON.stringify({ value }),
  });
}

export async function deleteSecret(
  key: string,
  opts?: { repo?: string },
): Promise<boolean> {
  try {
    await api(`/api/secrets/${encodeURIComponent(key)}${secretScopeQuery(opts)}`, {
      method: "DELETE",
    });
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return false;
    throw e;
  }
}

export async function setSecretStatus(
  key: string,
  status: "active" | "disabled",
  opts?: { repo?: string },
): Promise<void> {
  await api(
    `/api/secrets/${encodeURIComponent(key)}/status${secretScopeQuery(opts)}`,
    { method: "PUT", body: JSON.stringify({ status }) },
  );
}

export async function listModels(): Promise<ModelInfo[]> {
  const res = await api<{ models: ModelInfo[] }>("/api/models");
  return res.models ?? [];
}

export async function listProviderKeys(): Promise<ProviderKeyInfo[]> {
  const res = await api<{ providerKeys: ProviderKeyInfo[] }>("/api/provider-keys");
  return res.providerKeys ?? [];
}

export function createProviderKey(input: {
  provider: string;
  apiKey: string;
}): Promise<unknown> {
  return api("/api/provider-keys", { method: "POST", body: JSON.stringify(input) });
}

export function getDefaultModel(): Promise<ModelDefaults> {
  return api<ModelDefaults>("/api/models/defaults");
}

export function setDefaultModel(defaultModel: string): Promise<ModelDefaults> {
  return api<ModelDefaults>("/api/models/defaults", {
    method: "PUT",
    body: JSON.stringify({ defaultModel }),
  });
}

// ── Environments (autodiscovery — SESSION/cookie-authed) ─────────────────────
// POST /api/environments/detect requires environments:read; rides the human
// cookie (full-scope) like the secrets/models helpers above. The control plane
// fetches the repo's files server-side via the org's GitHub App installation.

export interface DetectedSuggestion {
  repoOwner: string | null;
  repoName: string | null;
  name: string;
  baseImage: string | null;
  packageManager: string | null;
  installCommands: string[];
  setupCommands: string[];
  testCommands: string[];
  lintCommands: string[];
  buildCommands: string[];
  servicesJson: string | null;
  requiredSecrets: string[];
}

export interface DetectResult {
  suggestion: DetectedSuggestion;
  ecosystems: string[];
  services: string[];
  confidence: number;
  source: string;
  filesDetected: string[];
}

/** Autodiscover a repo's setup (read-only suggestion). The caller decides
 *  whether to persist it as an environment profile. */
export function detectEnvironment(repoOwner: string, repoName: string): Promise<DetectResult> {
  return api<DetectResult>("/api/environments/detect", {
    method: "POST",
    body: JSON.stringify({ repoOwner, repoName }),
  });
}
