# sdk-missing-features — SDK missing `environment_profile_id` and secret scope params

[Parent: 2026 sdk-missing-features](../gaps-and-issues.md#2026-sdk-missing-features--sdk-missing-environment_profile_id-and-secret-scope-params)

## Current State

Three SDK resources (`SessionsResource`, `SecretsResource`) have incomplete type/parameter surfaces that don't match what the backend already supports. The generated contracts (`packages/sdk/src/generated/contracts.ts`) define the correct shapes (`CreateSessionBody`, `SecretQuery`), but the hand-written SDK types and methods don't use them.

**Impact**: SDK consumers cannot link sessions to environment profiles, and cannot create/read/delete secrets scoped to teams, environments, or users — despite the backend fully supporting all of these.

---

## Issue 1: `environmentProfileId` missing from `CreateSessionInput`

### Backend already supports it

The backend `POST /api/sessions` accepts `environment_profile_id` as an optional field:

- **`src/contracts/session.ts` line 25**: `environment_profile_id: z.string().optional()` — schema definition
- **`src/index.ts` line 1171**: `environment_profile_id?: string;` — type annotation in the route handler
- **`src/index.ts` lines 1259/1271/1315**: Passes the value through to the DO and D1 insert

### SDK doesn't expose it

**`packages/sdk/src/types.ts` lines 25–30** — `CreateSessionInput` lacks the field:

```ts
export interface CreateSessionInput {
  title: string;
  repo?: RepoSpec;
  model?: string;
  reasoningEffort?: "low" | "medium" | "high" | "max";
  // MISSING: environmentProfileId?: string;
}
```

**`packages/sdk/src/sessions.ts` lines 37–53** — `SessionsResource.create()` never reads or sends it:

```ts
async create(input: CreateSessionInput): Promise<Session> {
  const repo = parseRepo(input.repo);
  const body: Record<string, unknown> = { title: input.title };
  if (repo) {
    body.repo_owner = repo.owner;
    body.repo_name = repo.name;
    body.base_branch = repo.branch;
  }
  if (input.model) body.model = input.model;
  if (input.reasoningEffort) body.reasoning_effort = input.reasoningEffort;
  // MISSING: if (input.environmentProfileId) body.environment_profile_id = input.environmentProfileId;
```

### Required changes

#### Change 1 — `packages/sdk/src/types.ts`, line 29, add field

```ts
export interface CreateSessionInput {
  title: string;
  repo?: RepoSpec;
  model?: string;
  reasoningEffort?: "low" | "medium" | "high" | "max";
  environmentProfileId?: string;       // NEW: links session to an environment profile for scoped secrets
}
```

**Rationale**: `environment_profile_id` is already `z.string().optional()` in `CreateSessionBodySchema` (contracts/session.ts:25). The SDK camelCase -> backend snake_case convention is established (cf. `reasoningEffort` -> `reasoning_effort`).

#### Change 2 — `packages/sdk/src/sessions.ts`, line 46, add pass-through

```ts
if (input.model) body.model = input.model;
if (input.reasoningEffort) body.reasoning_effort = input.reasoningEffort;
if (input.environmentProfileId) body.environment_profile_id = input.environmentProfileId;  // NEW
```

**Rationale**: The backend handler (`src/index.ts:1259,1315`) already destructures `body.environment_profile_id` into the DO payload and D1 insert. The SDK just needs to include the key in the POST body.

### Success criteria

1. `const session = await client.sessions.create({ title: "test", environmentProfileId: "env_abc123" })` creates a session linked to the profile
2. `session.row.environment_profile_id` is non-null after `session.refresh()`
3. `CreateSessionInput` without `environmentProfileId` still works (backward compatible — field is optional)

---

## Issue 2: `SecretsResource.list()` only supports `repo` and basic `scope`

### Backend already supports it

The backend `GET /api/secrets` (`src/index.ts` lines 1496–1526) accepts these query params:

| Param | Type | Example | Backend line |
|-------|------|---------|-------------|
| `repo` | `string` | `?repo=owner/name` | 1496 |
| `scope` | `"org" \| "repo" \| "team" \| "environment" \| "user"` | `?scope=environment` | 1497 |
| `teamId` | `string` | `?teamId=tm_...` | 1512 |
| `environmentProfileId` | `string` | `?environmentProfileId=env_...` | 1514 |
| `userId` | `string` | `?userId=usr_...` | 1515 |

The generated contracts already define this as `SecretQuery` (`packages/sdk/src/generated/contracts.ts` lines 145–151):

```ts
export interface SecretQuery {
  repo?: string;
  scope?: "org" | "repo" | "team" | "environment" | "user";
  teamId?: string;
  environmentProfileId?: string;
  userId?: string;
}
```

### SDK doesn't expose it

**`packages/sdk/src/secrets.ts` lines 4–7** — `ListSecretsOptions` only covers `repo` and scope org/repo:

```ts
export interface ListSecretsOptions {
  repo?: string;
  scope?: "org" | "repo";     // MISSING: team, environment, user
  // MISSING: teamId?: string;
  // MISSING: environmentProfileId?: string;
  // MISSING: userId?: string;
}
```

### Required changes

#### Change 3 — `packages/sdk/src/secrets.ts`, lines 4–7, expand scope options

```ts
export interface ListSecretsOptions {
  repo?: string;
  scope?: "org" | "repo" | "team" | "environment" | "user";
  teamId?: string;
  environmentProfileId?: string;
  userId?: string;
}
```

#### Change 4 — `packages/sdk/src/secrets.ts`, lines 16–24, add scope_id params to query string

```ts
async list(options?: ListSecretsOptions): Promise<SecretSummary[]> {
  const params = new URLSearchParams();
  if (options?.repo) params.set("repo", options.repo);
  if (options?.scope) params.set("scope", options.scope);
  if (options?.teamId) params.set("teamId", options.teamId);                           // NEW
  if (options?.environmentProfileId) params.set("environmentProfileId", options.environmentProfileId);  // NEW
  if (options?.userId) params.set("userId", options.userId);                           // NEW
  // ... rest unchanged
```

**Note**: The `scope` value `"org"` requires no scope_id (it's the org-level default). The values `"team"`, `"environment"`, and `"user"` REQUIRE the matching `teamId`/`environmentProfileId`/`userId` param — the backend returns 400 if it's missing (src/index.ts lines 1509–1521). The SDK should document this coupling.

### Success criteria

1. `client.secrets.list({ scope: "environment", environmentProfileId: "env_abc" })` returns environment-scoped secrets
2. `client.secrets.list({ scope: "team", teamId: "tm_xyz" })` returns team-scoped secrets
3. `client.secrets.list({ scope: "user", userId: "usr_789" })` returns user-scoped secrets
4. `client.secrets.list({ scope: "org" })` returns org-level secrets (backward compat)
5. `client.secrets.list({ repo: "owner/name" })` returns repo-scoped secrets (backward compat)
6. Existing `ListSecretsOptions` callers without `scope` continue to work

---

## Issue 3: `SecretsResource.set()` missing scope params

### Backend already supports it

`PUT /api/secrets/:key` (`src/index.ts` lines 1542–1698) accepts:
- `?repo=owner/name` (line 1569) — repo-scoped secret
- `?scope=team|environment|user&scope_id=<id>` (lines 1583–1625) — non-repo scoped secrets
- Or neither — org-level secret (the default)

The `?scope=org` and `?scope=repo` also work (they use the same path as omitting scope/repo).

### SDK doesn't expose it

**`packages/sdk/src/secrets.ts` lines 26–41** — `set()` only supports `repo`:

```ts
async set(
  key: string,
  value: string,
  options?: { repo?: string } & SetSecretOptions,
): Promise<void> {
  const qs = options?.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
  // ...
}
```

The `scope` + `scope_id` combo is not passable.

### Required changes

#### Change 5 — `packages/sdk/src/secrets.ts`, lines 26–41, add scope params to `set()`

```ts
export interface SetSecretOptions {
  excluded_repos?: string[];
}

// NEW: separate interface for clarity, or merge into SetSecretOptions
export interface SetSecretScopeOptions {
  /** Repo slug "owner/name" for repo-scoped secrets. Mutually exclusive with `scope`. */
  repo?: string;
  /** Scope type for non-repo scoped secrets. Requires matching scopeId. */
  scope?: "team" | "environment" | "user";   // org and repo use the repo/empty path
  /** Required when scope="team" */
  teamId?: string;
  /** Required when scope="environment" */
  environmentProfileId?: string;
  /** Required when scope="user" */
  userId?: string;
}

async set(
  key: string,
  value: string,
  options?: SetSecretScopeOptions & SetSecretOptions,
): Promise<void> {
  // Build query string
  const params = new URLSearchParams();
  if (options?.repo) {
    params.set("repo", options.repo);
  } else if (options?.scope) {
    params.set("scope", options.scope);
    if (options.scope === "team") params.set("scope_id", options.teamId!);        // NOTE: backend uses "scope_id"
    if (options.scope === "environment") params.set("scope_id", options.environmentProfileId!);
    if (options.scope === "user") params.set("scope_id", options.userId!);
  }
  const qs = params.toString();

  await this.client._call(`/api/secrets/${encodeURIComponent(key)}${qs ? `?${qs}` : ""}`, {
    method: "PUT",
    body: JSON.stringify({
      value,
      ...(options?.excluded_repos
        ? { excluded_repos: options.excluded_repos }
        : {}),
    }),
  });
}
```

**Important**: The backend uses query param `scope_id` for all three non-repo scope types (src/index.ts line 1595), NOT the specific names `teamId`/`environmentProfileId`/`userId`. The SDK maps the typed option to the generic `scope_id` param. This is consistent with the backend's unified `scope_id` handling.

### Success criteria

1. `client.secrets.set("KEY", "val", { scope: "environment", environmentProfileId: "env_abc" })` creates an environment-scoped secret
2. `client.secrets.set("KEY", "val", { scope: "team", teamId: "tm_xyz" })` creates a team-scoped secret
3. `client.secrets.set("KEY", "val", { scope: "user", userId: "usr_789" })` creates a user-scoped secret
4. `client.secrets.set("KEY", "val", { repo: "owner/name" })` creates a repo-scoped secret (backward compat)
5. `client.secrets.set("KEY", "val")` creates an org-level secret (backward compat)
6. Backend correctly rejects `?scope=team` without `scope_id` (400), which the SDK must document

---

## Issue 4: `SecretsResource.delete()` missing scope params

### Backend already supports it

`DELETE /api/secrets/:key` (`src/index.ts` lines 1701–1773) accepts the same scope params as `set()`:
- `?repo=owner/name` (line 1712) — repo-scoped
- `?scope=team|environment|user&teamId|environmentProfileId|userId=<id>` (lines 1723–1760) — non-repo scoped

### SDK doesn't expose it

**`packages/sdk/src/secrets.ts` lines 43–61** — `delete()` only supports `repo`:

```ts
async delete(key: string, options?: { repo?: string }): Promise<boolean> {
  const qs = options?.repo ? `?repo=${encodeURIComponent(options.repo)}` : "";
  // ...
}
```

### Required changes

#### Change 6 — `packages/sdk/src/secrets.ts`, lines 43–61, add scope params to `delete()`

```ts
export interface DeleteSecretOptions {
  /** Repo slug "owner/name" for repo-scoped secret. Mutually exclusive with `scope`. */
  repo?: string;
  /** Scope type for non-repo scoped secrets. Requires matching scopeId. */
  scope?: "team" | "environment" | "user";
  /** Required when scope="team" */
  teamId?: string;
  /** Required when scope="environment" */
  environmentProfileId?: string;
  /** Required when scope="user" */
  userId?: string;
}

async delete(key: string, options?: DeleteSecretOptions): Promise<boolean> {
  const params = new URLSearchParams();
  if (options?.repo) {
    params.set("repo", options.repo);
  } else if (options?.scope) {
    params.set("scope", options.scope);
    if (options.scope === "team") params.set("scope_id", options.teamId!);
    if (options.scope === "environment") params.set("scope_id", options.environmentProfileId!);
    if (options.scope === "user") params.set("scope_id", options.userId!);
  }
  const qs = params.toString();

  try {
    await this.client._call(`/api/secrets/${encodeURIComponent(key)}${qs ? `?${qs}` : ""}`, {
      method: "DELETE",
    });
    return true;
  } catch (e) { /* existing 404 handling */ }
}
```

### Success criteria

1. `client.secrets.delete("KEY", { scope: "environment", environmentProfileId: "env_abc" })` deletes an environment-scoped secret
2. `client.secrets.delete("KEY", { scope: "team", teamId: "tm_xyz" })` deletes a team-scoped secret
3. `client.secrets.delete("KEY", { scope: "user", userId: "usr_789" })` deletes a user-scoped secret
4. `client.secrets.delete("KEY", { repo: "owner/name" })` deletes a repo-scoped secret (backward compat)
5. `client.secrets.delete("KEY")` deletes an org-level secret (backward compat)

---

## Summary of file changes

| File | Lines | Change |
|------|-------|--------|
| `packages/sdk/src/types.ts` | 29 | Add `environmentProfileId?: string` to `CreateSessionInput` |
| `packages/sdk/src/sessions.ts` | 46 | Add `if (input.environmentProfileId) body.environment_profile_id = input.environmentProfileId` |
| `packages/sdk/src/secrets.ts` | 4–7 | Expand `ListSecretsOptions` to include `"team"\|"environment"\|"user"` + `teamId`/`environmentProfileId`/`userId` |
| `packages/sdk/src/secrets.ts` | 16–24 | Add scope_id query params to `list()` |
| `packages/sdk/src/secrets.ts` | 26–41 | Add scope params + query string builder to `set()` |
| `packages/sdk/src/secrets.ts` | 43–61 | Add scope params + query string builder to `delete()` |

## Files not needing changes (already correct)

- **`packages/sdk/src/generated/contracts.ts`** — `CreateSessionBody` (line 104) already has `environment_profile_id?: string`. `SecretQuery` (lines 145–151) already has the full scope param set. These are generated from the server-side contracts and are correct.
- **`src/contracts/session.ts`** — `CreateSessionBodySchema` (line 25) already has `environment_profile_id: z.string().optional()`. No change needed.

## Test strategy

The SDK has no test files (confirmed: `glob packages/sdk/src/**/*.test.ts` returns empty). Either add unit tests or verify manually:

1. Create a session with `environmentProfileId` and verify the returned row has it set
2. List secrets with each scope variant and verify the correct subset is returned
3. Set and delete secrets with each scope variant, then list to confirm

---

## What this gap means for consumers

Before this fix, SDK consumers who need to:

- **Create a session linked to an environment profile** — impossible via SDK (must use raw HTTP)
- **Read team/environment/user scoped secrets** — impossible via SDK (must use raw HTTP)
- **Write team/environment/user scoped secrets** — impossible via SDK (must use raw HTTP)

After this fix, all these operations work through the standard SDK `client.sessions.create()` and `client.secrets.*()` methods with no raw HTTP calls needed.
