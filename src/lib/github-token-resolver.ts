/**
 * GitHub App Installation Token Resolver
 * 
 * Resolves server-side installation tokens for clone/push operations.
 * Implements safe TTL caching with a 5-minute safety margin before expiry.
 * 
 * Security: Never uses user OAuth tokens for git operations.
 */

// ── Constants ────────────────────────────────────────────────────────────────

/** Safety margin before token expiry (5 minutes in milliseconds) */
const SAFETY_MARGIN_MS = 5 * 60 * 1000;

/** GitHub App JWT expiration (10 minutes max, we use 9 for buffer) */
const JWT_EXPIRATION_MINUTES = 9;

/** Cache entry structure for installation tokens */
interface TokenCacheEntry {
  token: string;
  expiresAt: number; // Unix timestamp in milliseconds
  repository: string;
  owner: string;
}

/** GitHub API response for installation token */
interface InstallationTokenResponse {
  token: string;
  expires_at: string;
  permissions: Record<string, string>;
  repository_selection: string;
}

// ── In-memory cache (per-isolate, DO-hibernation safe) ─────────────────────────

const tokenCache = new Map<string, TokenCacheEntry>();

// ── Types ────────────────────────────────────────────────────────────────────

export interface GitHubAppCredentials {
  appId: string;
  privateKey: string; // PEM format
}

export interface TokenResolutionContext {
  owner: string;
  repo: string;
  installationId?: number;
}

export interface ResolvedToken {
  token: string;
  expiresAt: number;
  cached: boolean;
}

// ── JWT Generation ────────────────────────────────────────────────────────────

/**
 * Generate a GitHub App JWT from app credentials.
 * 
 * The JWT is used to authenticate as the GitHub App itself,
 * which can then request installation tokens.
 */
export async function generateAppJwt(credentials: GitHubAppCredentials): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const expiration = now + JWT_EXPIRATION_MINUTES * 60;

  const header = {
    alg: "RS256",
    typ: "JWT",
  };

  const payload = {
    iat: now,
    exp: expiration,
    iss: credentials.appId,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signature = await signWithPrivateKey(signingInput, credentials.privateKey);
  const encodedSignature = base64UrlEncodeArrayBuffer(signature);

  return `${signingInput}.${encodedSignature}`;
}

async function signWithPrivateKey(data: string, privateKeyPem: string): Promise<ArrayBuffer> {
  // Remove PEM headers and whitespace
  const pemContent = privateKeyPem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/-----BEGIN RSA PRIVATE KEY-----/g, "")
    .replace(/-----END RSA PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");

  const keyData = base64ToArrayBuffer(pemContent);

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyData,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const encoder = new TextEncoder();
  return crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    encoder.encode(data)
  );
}

function base64UrlEncode(str: string): string {
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  let base64 = btoa(String.fromCharCode(...data));
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function base64UrlEncodeArrayBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let base64 = btoa(String.fromCharCode(...bytes));
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  // Add padding if needed
  const padding = 4 - (base64.length % 4);
  if (padding !== 4) {
    base64 += "=".repeat(padding);
  }
  
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

// ── Cache Key Generation ──────────────────────────────────────────────────────

function generateCacheKey(owner: string, repo: string, installationId?: number): string {
  // Installation tokens are installation-scoped, so the installation id is the
  // correct cache identity. Include owner/repo for the repo-restricted token case.
  return `${installationId ?? "byrepo"}:${owner}/${repo}`;
}

// ── Token Resolution ──────────────────────────────────────────────────────────

/**
 * Resolve a GitHub App installation token for the given repository context.
 * 
 * This function:
 * 1. Checks the cache for a valid token (with safety margin)
 * 2. If cached token is valid, returns it
 * 3. Otherwise, fetches a new installation token from GitHub API
 * 4. Caches the new token with expiry time minus safety margin
 * 
 * @param credentials - GitHub App credentials (appId, privateKey)
 * @param context - Repository context (owner, repo, optional installationId)
 * @returns Resolved token with expiry information
 */
export async function resolveInstallationToken(
  credentials: GitHubAppCredentials,
  context: TokenResolutionContext,
): Promise<ResolvedToken> {
  const cacheKey = generateCacheKey(context.owner, context.repo, context.installationId);
  const now = Date.now();

  // Check cache first
  const cached = tokenCache.get(cacheKey);
  if (cached && isTokenValid(cached, now)) {
    return {
      token: cached.token,
      expiresAt: cached.expiresAt,
      cached: true,
    };
  }

  // Fetch new token from GitHub API
  const resolved = await fetchInstallationToken(credentials, context);

  // Cache with safety margin applied
  const cacheExpiresAt = resolved.expiresAt - SAFETY_MARGIN_MS;
  tokenCache.set(cacheKey, {
    token: resolved.token,
    expiresAt: cacheExpiresAt,
    repository: context.repo,
    owner: context.owner,
  });

  return {
    token: resolved.token,
    expiresAt: resolved.expiresAt,
    cached: false,
  };
}

/**
 * Check if a cached token is still valid (with safety margin).
 */
function isTokenValid(entry: TokenCacheEntry, now: number): boolean {
  // Token is valid if current time is before the cached expiry
  // (which already has safety margin applied)
  return now < entry.expiresAt;
}

/**
 * Fetch a new installation token from GitHub API.
 */
async function fetchInstallationToken(
  credentials: GitHubAppCredentials,
  context: TokenResolutionContext,
): Promise<{ token: string; expiresAt: number }> {
  const jwt = await generateAppJwt(credentials);

  // Determine the installation endpoint
  // If installationId is provided, use it directly
  // Otherwise, we need to look it up by repository
  let installationUrl: string;
  
  if (context.installationId) {
    installationUrl = `https://api.github.com/app/installations/${context.installationId}/access_tokens`;
  } else {
    // Look up installation by repository
    installationUrl = `https://api.github.com/repos/${context.owner}/${context.repo}/installation`;
    
    const lookupResponse = await fetch(installationUrl, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${jwt}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "agent-coordinator",
      },
    });

    if (!lookupResponse.ok) {
      const error = await lookupResponse.text();
      throw new Error(`Failed to lookup installation: ${lookupResponse.status} ${error}`);
    }

    const installation = await lookupResponse.json<{ id: number }>();
    installationUrl = `https://api.github.com/app/installations/${installation.id}/access_tokens`;
  }

  // Request the installation token
  const tokenResponse = await fetch(installationUrl, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${jwt}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "agent-coordinator",
    },
    body: JSON.stringify({
      repositories: [context.repo],
      permissions: {
        contents: "write",
        metadata: "read",
        pull_requests: "write",
        workflows: "write",
      },
    }),
  });

  if (!tokenResponse.ok) {
    const error = await tokenResponse.text();
    throw new Error(`Failed to create installation token: ${tokenResponse.status} ${error}`);
  }

  const data = await tokenResponse.json<InstallationTokenResponse>();
  const expiresAt = new Date(data.expires_at).getTime();

  return {
    token: data.token,
    expiresAt,
  };
}

// ── Cache Management ─────────────────────────────────────────────────────────

/**
 * Clear the token cache for a specific repository or all repositories.
 * 
 * @param owner - Optional owner to clear cache for
 * @param repo - Optional repo to clear cache for
 */
export function clearTokenCache(owner?: string, repo?: string): void {
  if (owner && repo) {
    const cacheKey = generateCacheKey(owner, repo);
    tokenCache.delete(cacheKey);
  } else {
    tokenCache.clear();
  }
}

/**
 * Get cache statistics for monitoring/debugging.
 */
export function getCacheStats(): {
  size: number;
  entries: Array<{ owner: string; repo: string; expiresAt: number; isValid: boolean }>;
} {
  const now = Date.now();
  const entries = Array.from(tokenCache.entries()).map(([key, entry]) => ({
    owner: entry.owner,
    repo: entry.repository,
    expiresAt: entry.expiresAt,
    isValid: isTokenValid(entry, now),
  }));

  return {
    size: tokenCache.size,
    entries,
  };
}

/**
 * Pre-warm the cache with a token for a specific repository.
 * Useful when you know a token will be needed soon.
 */
export async function prewarmTokenCache(
  credentials: GitHubAppCredentials,
  context: TokenResolutionContext,
): Promise<void> {
  await resolveInstallationToken(credentials, context);
}
