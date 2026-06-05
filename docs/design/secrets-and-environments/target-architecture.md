# Target Architecture — Secrets & Environments Scoping

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Deep schema and semantics reference. Read `./README.md` first for context and
> the gap matrix. Execution lives in
> `.sisyphus/plans/secrets-and-environments-scoping-plan.md`.

All schema is **D1 / Drizzle SQLite** (the platform has no Postgres; see
`agent-architecture-review/gaps-and-risks.md`). Column types follow the existing
conventions in `src/db/app-schema.ts` (`text` ids, `timestamp_ms` integers,
`organization_id` FK with `onDelete: cascade`).

---

## 1. Identity: Teams in Better Auth

### 1.1 Config change

`src/lib/auth.ts`, `organization()` plugin:

```ts
import { ac, owner, admin, member } from "./permissions"; // currently UNUSED — wire it

organization({
  ac,                                   // wire the dead access-control statement
  roles: { owner, admin, member },      // make roles real
  teams: {
    enabled: true,
    maximumTeams: 50,                   // sane cap; tune later
    allowRemovingAllTeams: false,       // keep ≥1 team per org if default-team is adopted
  },
  sendInvitationEmail: async (data) => { /* unchanged */ },
}),
```

### 1.2 Schema (regenerated, do not hand-write)

Run `npm run auth:generate` to regenerate `src/db/auth-schema.ts`. Better Auth
`^1.3.10` teams add:

```txt
team        : id, name, organization_id (FK→organization), created_at, updated_at
team_member : id, team_id (FK→team), user_id (FK→user), created_at
invitation  : + team_id (nullable FK→team)   // invite directly into a team
```

`member` stays org-level (a user is an org member; `team_member` is the join for
team membership). This matches the pack's `teams` + `team_memberships`
(`12-data-models/conceptual-schema.md:8-10`).

### 1.3 RBAC statement extension

`src/lib/permissions.ts` currently lacks `secret` and `environment` resources.
Extend the statement and every role (Phase 2):

```ts
const statement = {
  organization: ["update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "read", "cancel"],
  team: ["create", "read", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  session: ["create", "read", "update", "delete"],
  project: ["create", "read", "update", "delete"],
  billing: ["manage"],
  // NEW:
  secret: ["read_metadata", "use_runtime", "create", "update", "delete"],
  environment: ["read", "use", "create", "update", "delete"],
} as const;
```

Role grants (recommended starting point):
- **owner**: all of `secret` + `environment`.
- **admin**: `secret:[read_metadata, create, update, delete]` (NOT `use_runtime`
  by default — separate the "manage" from the "exfiltrate at runtime" capability),
  `environment:[read, use, create, update, delete]`.
- **member**: `secret:[read_metadata]`, `environment:[read, use]`.

### 1.4 Context resolution

`src/lib/resolve-context.ts` → extend `AppContext`:

```ts
export type AppContext = {
  userId: string;
  organizationId: string;
  teamId?: string;        // active team, when one is selected
};
```

`resolveContext` gains an optional `activeTeamId` argument (mirroring the
existing `activeOrganizationId` handling): if present it MUST validate the user
is a `team_member` of a team in the resolved org (fail closed, same pattern as
the org check at `resolve-context.ts:48-56`). If the org auto-creates a default
team (decision #3), the personal-workspace bootstrap (`resolve-context.ts:23-44`
and the `databaseHooks.user.create.after` hook in `auth.ts:90-118`) also creates
the default `team` + `team_member`.

---

## 2. Generalized secret scope model

### 2.1 Target table: `tenant_secret` (scope tuple)

Replace the two bespoke scope columns (`repo_owner`, `repo_name`,
`excluded_repos`) with a generic tuple. `organization_id` always stays as the
tenant root (crypto domain + isolation boundary).

```txt
tenant_secret
  id                text  PK
  organization_id   text  FK→organization (cascade)   -- tenant root, always set
  scope_type        text  -- 'org' | 'team' | 'repo' | 'environment' | 'user' | 'run'
  scope_id          text  -- NULL for org; teamId | 'owner/name' | environmentId | userId | runId
  key               text
  encrypted_value   text
  key_version       integer  -- crypto key generation (unchanged semantics)
  key_id            text
  iv                text
  tag               text
  exclusions        text  -- JSON: scope refs this secret is withheld from (generalizes excluded_repos)
  created_by_user_id text FK→user (cascade)
  created_at, updated_at
```

Uniqueness: `UNIQUE(organization_id, scope_type, scope_id, key)` — note SQLite
treats `NULL` as distinct, so org-level (`scope_id IS NULL`) needs the same
partial-unique-index treatment already used today
(`app-schema.ts:78-84`): one unique index `WHERE scope_id IS NULL`, one
`WHERE scope_id IS NOT NULL`.

Indexes: `(organization_id, scope_type, scope_id)`, plus `(organization_id, key)`
for cross-scope resolution scans.

### 2.2 Migration shape (lossless absorption of the repo model)

Execute as **additive → backfill → cutover** (zero-downtime), NOT a destructive
rename:

1. Add `scope_type`, `scope_id`, `exclusions` (nullable).
2. Backfill: rows with `repo_owner IS NULL` → `scope_type='org'`,
   `scope_id=NULL`, `exclusions = excluded_repos`; rows with `repo_owner` set →
   `scope_type='repo'`, `scope_id = repo_owner||'/'||repo_name`,
   `exclusions=NULL`.
3. Switch `secret-repo.ts` reads/writes to the new columns (dual-read window if
   needed).
4. Drop `repo_owner`, `repo_name`, `excluded_repos` once no reader references
   them.

> Phase-4 gate: do not begin until the active `multi-tenant-backend-confidence-plan`
> has merged its repo-scoped columns, or step 2's source columns will be a moving
> target.

### 2.3 Precedence (key-collision resolution)

Resolution for a run targeting `(org, team?, repo, environment?, user, run?)`
merges all applicable scopes; **later wins** on key collision. Proposed default
(decision #1):

```
org  →  team  →  repo  →  environment  →  user  →  run
(broadest, loses)                              (most specific, wins)
```

Rationale: broader/shared config is the baseline; more specific / more personal /
more ephemeral overrides it. `run` (ephemeral, per-execution) always wins; `user`
(personal override) beats shared repo/env config; `environment` (staging vs prod)
beats the repo default. `exclusions` is applied per source row before merge (a
withheld secret is dropped from its layer).

This generalizes today's `getEffectiveForRepo` (which is exactly the
`org → repo` subset with `excluded_repos`).

### 2.4 Resolution API (`src/lib/secret-repo.ts`)

Replace `getEffectiveForRepo(repoOwner, repoName)` with:

```ts
getEffectiveSecrets(ctx, encryptionKey, target: {
  repoOwner?: string; repoName?: string;
  environmentId?: string;
  teamId?: string;     // from AppContext
  userId?: string;     // from AppContext
  runId?: string;
}, previousKey?): Promise<Record<string, string>>
```

It fetches every row whose `(scope_type, scope_id)` is in the applicable set for
`target`, decrypts (with the existing `decryptWithFallback` + provider-key
fail-hard semantics, `secret-repo.ts:280-285`), applies exclusions, and merges in
the precedence order above. Keep `getEffectiveForRepo` as a thin shim during the
dual-read window so the active plan's callers don't break.

### 2.5 Injection (`src/do/session-do.ts`)

`fetchTenantSecrets` / `doSpawn` (`session-do.ts:1440-1496`) pass `teamId`,
`userId`, `environmentId`, `runId` into `getEffectiveSecrets`. Filtering stays
control-plane-side (never inside the sandbox), unchanged from the current
invariant. BYOK provider keys remain a separate, gateway-bound concern (Phase 5).

---

## 3. Secret governance tables

### 3.1 `secret_versions` (value rotation history)

Distinct from `key_version` (crypto generation). Captures *value* changes for
audit/rollback.

```txt
secret_versions
  id                text PK
  organization_id   text FK→organization (cascade)
  secret_id         text FK→tenant_secret (cascade)
  version           integer        -- monotonic per secret_id
  encrypted_value, key_version, key_id, iv, tag   -- snapshot of the ciphertext
  created_by_user_id text FK→user
  created_at
  rotated_reason    text NULL      -- 'manual' | 'rotation' | 'incident'
```

`secret-repo.set()` (`secret-repo.ts:85-150`) appends a version row on every
write instead of silently overwriting. The live value stays on `tenant_secret`
for fast read; history lives here. Add a `rollback(secretId, version)` method.

### 3.2 `secret_access_policies` (per-secret RBAC, optional layer)

For secrets that need narrower-than-role access (e.g. a prod DB URL only owners
may use at runtime):

```txt
secret_access_policies
  id                text PK
  organization_id   text FK→organization (cascade)
  secret_id         text FK→tenant_secret (cascade)
  principal_type    text -- 'role' | 'team' | 'user'
  principal_id      text -- role name | teamId | userId
  capability        text -- 'read_metadata' | 'use_runtime'
  created_at
```

Default (no policy rows) = fall back to role grants from §1.3. A policy row
*narrows* (allowlist semantics): if any policy rows exist for a secret, only
listed principals get the listed capabilities.

### 3.3 Route authorization

`/api/secrets/*` (`src/index.ts:760-960`) currently gate on `requireAuth` only.
Add a role/capability check via Better Auth's `hasPermission`:
- `GET` (list/metadata) → `secret:read_metadata`
- `PUT` → `secret:create`/`secret:update`
- `DELETE` → `secret:delete`
- runtime injection at spawn → `secret:use_runtime` (checked against the
  initiating key/user, not the request).

---

## 4. Environment entity

Per `06-environments-and-docker/environment-profiles.md` and
`12-data-models/conceptual-schema.md:18-20`.

### 4.1 `environment_profiles`

```txt
environment_profiles
  id                  text PK
  organization_id     text FK→organization (cascade)
  team_id             text NULL FK→team       -- optional team ownership
  repo_owner          text                    -- repo binding (matches secret repo slug shape)
  repo_name           text
  name                text                    -- e.g. 'staging', 'production', 'default'
  base_image          text
  package_manager     text
  install_commands    text  -- JSON array
  setup_commands      text  -- JSON array
  test_commands       text  -- JSON array
  lint_commands       text  -- JSON array
  build_commands      text  -- JSON array
  start_commands      text  -- JSON array
  services_json       text
  required_secrets_json text -- declares which secret keys this env expects
  generated_files_json  text
  network_policy_json   text
  validation_status   text  -- 'unverified' | 'verifying' | 'verified' | 'failed'
  last_verified_commit text NULL
  last_verified_at    integer NULL
  created_at, updated_at
```

Uniqueness: `UNIQUE(organization_id, repo_owner, repo_name, name)`.
Indexes: `(organization_id, repo_owner, repo_name)`.

`environment_profiles.id` is the `scope_id` for `scope_type='environment'`
secrets — this is what makes the environment secret scope possible at all.

### 4.2 `environment_profile_versions` and `environment_issues`

```txt
environment_profile_versions : id, organization_id, profile_id (FK cascade),
                               version, snapshot_json, created_by_user_id, created_at
environment_issues           : id, organization_id, profile_id (FK cascade),
                               kind, detail, status ('open'|'resolved'), created_at
```

### 4.3 API / SDK / UI

- API: `GET/POST/PUT/DELETE /api/environments` (+ `/:id`), tenant-scoped, role-gated
  (`environment:*`). OpenAPI in `src/openapi.ts`.
- SDK: add an `environments` resource to `packages/sdk` (mirror `secrets`).
- Web: an Environments page (`packages/web`) — list, edit commands, required
  secrets, validation status. Maps to the pack's
  `01-product/page-flows/agent-rules-environments.md`.

### 4.4 Autodiscovery (documented follow-on, not Phase 3)

The Detective → Builder → Verifier agent flow
(`06-environments-and-docker/environment-autodiscovery.md`) populates a profile
from repo files (README, AGENTS.md, lockfiles, Dockerfile, etc.) with human
approval gates. Tracked as a Phase 3 follow-on slice; the entity + manual CRUD
ship first so the scope exists.

---

## 5. Run scope + BYOK gateway (seam only)

Run-scoped secrets (`scope_type='run'`, `scope_id=runId`) and the LiteLLM
gateway / run-scoped virtual key are **cross-dependencies** on the run-token work
in `agent-architecture-review/recommended-next-slices.md` (Slices 4 & 6). This
plan:
- reserves `'run'` in the `scope_type` enum and the precedence chain (§2.3),
- defines that run-scoped secrets are **ephemeral** (created at spawn, revoked at
  cleanup with the run token),
- defers the gateway and virtual-key minting to that work, with a note that raw
  BYOK injection (`session-do.ts:1496`) is the thing it replaces.

No run-scope rows are written until a durable run/run-token object exists.

---

## 6. Crypto note

The existing per-org AES-GCM derivation (`HMAC-SHA256(masterKey,
"tenant-secret-key:"+org_id)`, `src/lib/crypto.ts`) stays as the single crypto
domain. Team/user/environment/run sub-scopes do **not** get separate crypto
keys — they are authorization/resolution scopes within the org's crypto domain.
This is a conscious simplification: isolation between tenants is cryptographic;
isolation between scopes within a tenant is by authorization. Document it; revisit
only if a regulatory requirement forces per-scope crypto.
