import type { SecretSummary } from "@agent-coordinator/sdk";

function createSecretKey(seed?: string): string {
  return seed
    ? `SECRET_${seed}`
    : `SECRET_KEY_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export function fakeSecret(overrides?: Partial<SecretSummary>): SecretSummary {
  const now = new Date().toISOString();
  const createdAt = new Date(Date.now() - 86_400_000).toISOString();

  return {
    key: createSecretKey(),
    createdAt,
    updatedAt: now,
    repoOwner: null,
    repoName: null,
    excludedRepos: null,
    ...overrides,
  };
}

export function fakeSecrets(count = 3, overrides?: Partial<SecretSummary>): SecretSummary[] {
  return Array.from({ length: count }, (_, index) =>
    fakeSecret({
      ...overrides,
      key: overrides?.key ?? createSecretKey(String(index)),
    }),
  );
}
