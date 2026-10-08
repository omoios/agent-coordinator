# Repo-Scoped Secrets — Design

## Problem

Today, every sandbox gets every org-level secret. There is no way to:

- Prevent a specific repo from receiving a specific org-wide key
- Store a secret that only one repo can see
- Control which org secrets flow into which repos without flooding every sandbox

## Design Principle: Exclusion, Not Selection

Start from **"everything everywhere"** (current behavior) and carve out exceptions.
Selection (allowlists per repo) sounds cleaner but creates a maintenance burden:
every new org key requires updating every repo's manifest. Exclusion inverts the
problem — new keys flow automatically, you only block the edge cases.

**Decision:** Blocklist over allowlist. No permission system required.

---

## Schema

Add two columns to the existing `tenant_secret` table:

| Column | Type | Purpose |
|--------|------|---------|
| `repo_owner` | `TEXT` | NULL = org-level, set = repo-scoped |
| `repo_name` | `TEXT` | NULL = org-level, set = repo-scoped |
| `excluded_repos` | `TEXT` (JSON array) | Org-level secrets: repos to exclude from injection |

### Uniqueness

```
UNIQUE(organization_id, repo_owner, repo_name, key)
```

Existing rows (`repo_owner IS NULL`, `repo_name IS NULL`) satisfy
`UNIQUE(organization_id, key)` — fully backward compatible.

### Row Types

| `repo_owner` | `repo_name` | `excluded_repos` | Semantics |
|---|---|---|---|
| `NULL` | `NULL` | `NULL` | Org-level, inject into all repos (current behavior) |
| `NULL` | `NULL` | `["a/b"]` | Org-level, inject everywhere except repo a/b |
| `"acme"` | `"web-app"` | `NULL` | Repo-scoped, only visible to acme/web-app |

---

## Merge Semantics

```
effective = (orgSecrets - exclusions) + repoSecrets
```

- Org-level secrets are the default. All repos get them.
- If a repo is in a secret's `excluded_repos` list, that secret is skipped.
- Repo-level secrets are injected only for their target repo.
- Repo-level keys override org-level keys on name collision.

Example for `acme/web-app`:

```
Org secrets:    ANTHROPIC_API_KEY (no exclusions)           → injected
                FIREWORKS_API_KEY (excluded: ["acme/web-app"]) → skipped
                SENTRY_DSN (excluded: ["acme/internal-tool"]) → injected

Repo secrets:   DEPLOY_TOKEN                                 → injected
                ANTHROPIC_API_KEY (repo override)             → overrides org value

Effective:      ANTHROPIC_API_KEY = repo-value
                SENTRY_DSN = org-value
                DEPLOY_TOKEN = repo-value
```

---

## API

### PUT /api/secrets/:key

```http
# Org-level with exclusions
PUT /api/secrets/FIREWORKS_API_KEY
{"value": "fw_...", "excluded_repos": ["acme/internal-tool"]}

# Repo-scoped
PUT /api/secrets/DEPLOY_TOKEN?repo=acme/web-app
{"value": "tok_..."}

# Org-level (existing, unchanged)
PUT /api/secrets/ANTHROPIC_API_KEY
{"value": "sk-ant-..."}
```

### GET /api/secrets

```http
GET /api/secrets                              # All org-level secrets
GET /api/secrets?repo=acme/web-app            # Effective set for that repo
GET /api/secrets?repo=acme/web-app&scope=repo # Repo-scoped secrets only
```

### DELETE /api/secrets/:key

```http
DELETE /api/secrets/FIREWORKS_API_KEY              # Org-level
DELETE /api/secrets/DEPLOY_TOKEN?repo=acme/web-app # Repo-scoped
```

---

## fetchTenantSecrets Changes

Current (`session-do.ts:1192-1216`):

```typescript
private async fetchTenantSecrets(
  env: Env,
  organizationId: string,
): Promise<Record<string, string>> {
  if (!organizationId || !env.ENCRYPTION_KEY) return {};
  const secretRepo = createSecretRepo(db);
  return await secretRepo.getAllDecrypted(ctx, env.ENCRYPTION_KEY);
}
```

Updated:

```typescript
private async fetchTenantSecrets(
  env: Env,
  organizationId: string,
  repoOwner?: string,
  repoName?: string,
): Promise<Record<string, string>> {
  if (!organizationId || !env.ENCRYPTION_KEY) return {};
  const secretRepo = createSecretRepo(db);

  // 1. All org-level secrets
  const orgSecrets = await secretRepo.getAllDecrypted(ctx, env.ENCRYPTION_KEY);

  // 2. Filter by repo exclusion (only if a specific repo is targeted)
  let effective = orgSecrets;
  if (repoOwner && repoName) {
    effective = await secretRepo.getEffectiveForRepo(
      ctx, env.ENCRYPTION_KEY, repoOwner, repoName,
    );
  }

  return effective;
}
```

New `secret-repo.ts` method:

```typescript
async getEffectiveForRepo(
  ctx: AppContext,
  encryptionKey: string,
  repoOwner: string,
  repoName: string,
): Promise<Record<string, string>> {
  const allOrg = await this.getAllDecrypted(ctx, encryptionKey);
  const repoScoped = await this.getRepoScoped(ctx, encryptionKey, repoOwner, repoName);

  const result: Record<string, string> = {};
  const repoSlug = `${repoOwner}/${repoName}`;

  // Apply org-level secrets, skipping excluded repos
  for (const row of allOrgRows) {
    const exclusions: string[] = row.excluded_repos
      ? JSON.parse(row.excluded_repos)
      : [];
    if (!exclusions.includes(repoSlug)) {
      result[row.key] = decrypt(...);
    }
  }

  // Repo-scoped secrets override
  for (const [key, value] of Object.entries(repoScoped)) {
    result[key] = value;
  }

  return result;
}
```

---

## Sandbox Spawn Integration

In `doSpawn()` (`session-do.ts:1236`), the call changes from:

```typescript
const tenantSecrets = await this.fetchTenantSecrets(env, session.organization_id);
```

To:

```typescript
const tenantSecrets = await this.fetchTenantSecrets(
  env,
  session.organization_id,
  session.repo_owner,
  session.repo_name,
);
```

That's the only change needed in `session-do.ts`. The `buildSandboxEnvVars()` function
already handles the merge with system vars and reserved-key filtering — it doesn't
need to know about repo scoping.

---

## Implementation Order

| Step | Change | Files |
|------|--------|-------|
| 1 | Add `repo_owner`, `repo_name`, `excluded_repos` columns | DB migration |
| 2 | Add `getEffectiveForRepo()` and `getRepoScoped()` to secret-repo | `src/lib/secret-repo.ts` |
| 3 | Pass repo params through `fetchTenantSecrets()` | `src/do/session-do.ts` |
| 4 | Add `?repo=` query param to secret API endpoints | `src/index.ts` |
| 5 | Add `excluded_repos` field to PUT /api/secrets/:key | `src/index.ts` |

No changes needed for:
- `packages/modal-infra/` — unaware of repo scoping, receives filtered env vars
- `packages/sandbox-runtime/` — doesn't touch secrets directly
- `buildSandboxEnvVars()` — already generic over the secret map

---

## Authorization Boundaries

| Concern | Mitigation |
|---------|------------|
| User sets `excluded_repos` for another org | Impossible — org-scoped DB queries |
| User reads repo-level secret for wrong repo | `?repo=` validated against user's org + repo access |
| Repo override pollutes org-level key | Keys are separate rows; org key unchanged |
| Exclusion list grows unbounded | JSON array in TEXT column; practical limit is repo count |
| Exclusion list stale after repo rename | Repo slug is `owner/name` at creation time; rename = new slug |
