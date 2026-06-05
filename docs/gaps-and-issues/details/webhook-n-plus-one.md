# webhook-n-plus-one — N+1 DB operations in GitHub webhook handler

[Parent: 2026 webhook-n-plus-one](../gaps-and-issues.md#2026-webhook-n-plus-one--n1-db-operations-in-github-webhook-handler)

## Current State

Two functions in `src/lib/github-webhook.ts` issue a per-repo SQL query for every entry in a webhook payload. A webhook with 100 repos generates **200+ sequential queries** (1 SELECT + 1 INSERT per repo; or 1 DELETE per removed repo).

### N+1 #1: `materializeRepos()` — lines 69–98

```ts
// File: /Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/github-webhook.ts
// Lines 74-97
for (const r of repos) {
  const parsed = splitFullName(r);
  if (!parsed) continue;
  // Idempotent: skip if the (installation, owner, name) row already exists.
  const existing = await db                                         // ← N+1 SELECT per repo
    .select({ id: installationRepository.id })
    .from(installationRepository)
    .where(
      and(
        eq(installationRepository.installationId, installationId),
        eq(installationRepository.repoOwner, parsed.owner),
        eq(installationRepository.repoName, parsed.name),
      ),
    )
    .limit(1);
  if (existing.length > 0) continue;
  await db.insert(installationRepository).values({                  // ← optional N+1 INSERT per repo
    id: crypto.randomUUID(),
    installationId,
    repoOwner: parsed.owner,
    repoName: parsed.name,
    githubRepoId: r.id ?? null,
  });
}
```

**What it does today**: Per loop iteration — SELECT to check existence, then INSERT if missing. 2N queries for N repos (N=100 → 200 queries).

### N+1 #2: `removeRepos()` — lines 100–118

```ts
// File: /Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/github-webhook.ts
// Lines 105-117
for (const r of repos) {
  const parsed = splitFullName(r);
  if (!parsed) continue;
  await db                                                          // ← N+1 DELETE per repo
    .delete(installationRepository)
    .where(
      and(
        eq(installationRepository.installationId, installationId),
        eq(installationRepository.repoOwner, parsed.owner),
        eq(installationRepository.repoName, parsed.name),
      ),
    );
}
```

**What it does today**: Per loop iteration — one DELETE conditioned on `(installationId, repoOwner, repoName)`. N queries for N removed repos.

### Call sites

| Caller | File:Line | Batch size (bound) |
|--------|-----------|-------------------|
| `handleGithubWebhookEvent` for `installation_repositories` added | `github-webhook.ts:186` | `payload.repositories_added` — unbounded (GitHub sends all added repos) |
| `handleGithubWebhookEvent` for `installation` created | `github-webhook.ts:177` | `payload.repositories` — unbounded (GitHub sends all accessible repos) |
| `handleGithubWebhookEvent` for `installation_repositories` removed | `github-webhook.ts:189` | `payload.repositories_removed` — unbounded |

### Performance implication

| Repos in payload | `materializeRepos` queries (current) | `removeRepos` queries (current) | Total |
|-----------------|--------------------------------------|----------------------------------|-------|
| 10 | 10–20 | 10 | 20–30 |
| 100 | 100–200 | 100 | 200–300 |
| 500 | 500–1000 | 500 | 1000–1500 |
| 1000 (org with many repos) | 1000–2000 | 1000 | 2000–3000 |

Each query is a round-trip to Postgres. At ~5ms latency per query, 100 repos = ~1s serial delay. At 1000 repos = ~10s+. The handler blocks the webhook HTTP response until all queries finish (the caller in `src/index.ts` awaits `handleGithubWebhookEvent`).

### Schema guard rails

The table has a unique index that makes batch idempotency safe:

```ts
// File: /Users/kevinhill/Coding/Projects/agent-coordinator/src/db/pg/app-schema.ts
// Lines 314-321
(t) => [
  uniqueIndex("installation_repository_repo_uidx").on(
    t.installationId,
    t.repoOwner,
    t.repoName,
  ),
  index("installation_repository_owner_name_idx").on(t.repoOwner, t.repoName),
],
```

This is critical: the `ON CONFLICT DO NOTHING` strategy for `materializeRepos` is safe because the unique index `(installationId, repoOwner, repoName)` prevents duplicate inserts.

---

## Plan: Batch Replacement

### Scope

**One file**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/github-webhook.ts`

---

### Step 1: Rewrite `materializeRepos()` — single `INSERT … ON CONFLICT DO NOTHING`

**Lines to replace**: 69–98 (old function) → new function at same position.

**Strategy**: Collect all valid repo entries into an array, then issue one INSERT with `onConflictDoNothing()`. The existing uniqueness check per repo is replaced by the DB-level `ON CONFLICT DO NOTHING` — this is safe because of the `installation_repository_repo_uidx` unique index on `(installationId, repoOwner, repoName)`. Duplicates are silently skipped by Postgres, no SELECT ahead of time needed.

**New implementation**:

```ts
async function materializeRepos(
  db: PgDatabase,
  installationId: number,
  repos: Array<{ id?: number; name?: string; full_name?: string }>,
): Promise<void> {
  const values = repos
    .map((r) => {
      const parsed = splitFullName(r);
      if (!parsed) return null;
      return {
        id: crypto.randomUUID(),
        installationId,
        repoOwner: parsed.owner,
        repoName: parsed.name,
        githubRepoId: r.id ?? null,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  if (values.length === 0) return;

  await db.insert(installationRepository).values(values).onConflictDoNothing();
}
```

**Query reduction**: N SELECT + N INSERT → **1 INSERT**. For N=100: 200 queries → 1 query. For N=1: 2 queries → 1 query.

---

### Step 2: Rewrite `removeRepos()` — single DELETE with `(owner, name)` row-value matches

**Lines to replace**: 100–118 (old function) → new function at same position.

**Strategy**: Collect all `(repoOwner, repoName)` pairs, then issue one DELETE using a `(repo_owner, repo_name) IN (…)` row-value comparison. Postgres supports row-value `IN` natively. Use `sql` template tag for the composite condition since Drizzle's `inArray` cannot express multi-column tuple comparisons.

**New implementation**:

```ts
async function removeRepos(
  db: PgDatabase,
  installationId: number,
  repos: Array<{ name?: string; full_name?: string }>,
): Promise<void> {
  const pairs = repos
    .map((r) => {
      const parsed = splitFullName(r);
      if (!parsed) return null;
      return { owner: parsed.owner, name: parsed.name };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  if (pairs.length === 0) return;

  const conditions = sql.join(
    pairs.map((p) => sql`(${p.owner}, ${p.name})`),
    sql`, `,
  );

  await db
    .delete(installationRepository)
    .where(
      and(
        eq(installationRepository.installationId, installationId),
        sql`(${installationRepository.repoOwner}, ${installationRepository.repoName}) IN (${conditions})`,
      ),
    );
}
```

**Query reduction**: N DELETE → **1 DELETE**. For N=100: 100 queries → 1 query.

---

### Step 3: Update the import line

**Line to change**: 13

**Current**:
```ts
import { and, eq } from "drizzle-orm";
```

**New**:
```ts
import { and, eq, sql } from "drizzle-orm";
```

(`sql` is needed for the row-value `IN` construct. `onConflictDoNothing` is available as a method on the `pgTable` insert builder and does not require an additional import.)

---

### Step 4: Update tests

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/test/github-webhook.test.ts`

No structural test changes should be needed — the functions have the same signature and contract. However, the tests currently use `inArray` (imported at line 3) via the helper `repoCount()`. Verify that `repoCount()` still works correctly with the new batch behavior by running the existing test suite. The existing tests already cover:

- Tampered signature rejection (line 73)
- Idempotent re-delivery of repos (should naturally exercise `onConflictDoNothing`)
- `installation_deleted` cascading
- Unclaimed installation no-ops

Add one new test that specifically validates the batch nature: insert 150 repos and assert the count is 150 with exactly 1 INSERT logged (optional — requires query logging infrastructure).

### Full diff of the rewrite

```
 src/lib/github-webhook.ts | 69 ++++++++++++-----------------------------------
 1 file changed, 18 insertions(+), 51 deletions(-)
```

---

## Success Criteria

| Criterion | Measurement | Current Baseline | Target |
|-----------|-------------|------------------|--------|
| `materializeRepos` query count | Count DB queries emitted for N repos | 2N (SELECT + INSERT per repo) | **2 total queries** (1 INSERT only; the `onConflictDoNothing` eliminates the upfront SELECT) |
| `removeRepos` query count | Count DB queries emitted for N repos | N (DELETE per repo) | **1 DELETE** (single batch) |
| Idempotency — re-delivery of same webhook | Duplicate rows after replay | 0 (current behavior) | **0** (unchanged — `ON CONFLICT DO NOTHING` handles it) |
| No unexpected row deletion | Repos outside the `repos_removed` list must survive | All non-targeted rows survive | **All non-targeted rows survive** (the `WHERE installation_id = $1 AND …` guard is preserved) |
| Load test — 100 concurrent repo installation | P95 latency of webhook handler | ~500ms (50ms/query × 100 repos; assumes 2x per-repo latency) | **<50ms** (single INSERT) |
| Existing webhook tests pass | `vitest run test/github-webhook.test.ts` | All 8 tests pass | **All 8 tests pass** (unchanged) |
| Bulk delete — `removeRepos` with 0 repos | Code handles empty repos list | Returns immediately (no loop) | **Returns immediately** (the `if (pairs.length === 0) return;` guard) |
| Bulk delete — single repo removed | Correctly deletes exactly one matching row | Row deleted | **Row deleted** (scalar case of the batch query) |

### Test commands

```bash
# Run existing webhook tests against current code (baseline)
npx vitest run test/github-webhook.test.ts

# Run after rewrite (verify no regression)
npx vitest run test/github-webhook.test.ts

# Run full suite to check for side effects
npx vitest run
```

---

## Edge Cases

| Edge case | How batch handles it |
|-----------|----------------------|
| `repos` array is empty | Early return (`values.length === 0` / `pairs.length === 0`) — same as current |
| All repos fail `splitFullName` (no `full_name` with `/`) | Values array is empty → no-op INSERT/DELETE — matches current behavior |
| Duplicate `full_name` in the same webhook payload | `ON CONFLICT DO NOTHING` skips the second occurrence — same as current (second SELECT would have found the row) |
| `githubRepoId` is `null` | Passed through as `null` — same as current |
| 5000 repos in payload | Single INSERT with 5000 rows and single DELETE with 5000 pairs — Postgres can handle this, but consider adding a configurable batch split as future optimization if latency becomes an issue |
| Concurrent webhook deliveries for same installation | Unique index prevents duplicate rows; `ON CONFLICT DO NOTHING` is safe under concurrent INSERTs — Postgres row-level locking applies |
| Row-value `IN` with 0 pairs | Guard clause catches this before reaching SQL generation — no malformed query |

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `onConflictDoNothing` silently ignores unexpected conflicts beyond duplicates | Low | Low — the unique index covers exactly the same three columns as the current SELECT check | Review the unique index definition to confirm it matches the business key |
| SQL injection through `repoOwner` or `repoName` (the `sql` template arguments come from the webhook payload) | Low | Critical — could delete rows outside the intended installation | `sql` template tag binds parameters as positional placeholders (`$1`, `$2`) in the pg driver, not string interpolation. Drizzle's `sql` tag parameterizes values. **Verify this by checking the emitted SQL** |
| Row-value `IN` is Postgres-specific | Low | Low — the module already targets Postgres via `PgDatabase` | The `pgTable` import and the adapter pattern already commits to Postgres |
| `onConflictDoNothing` not available in this Drizzle version | Low | Medium — fall back to manual `INSERT … ON CONFLICT` via `sql` | Handle during implementation if type error arises |

---

## Future Considerations

- **Batch splitting**: If a single repo-payload ever exceeds Postgres's parameter limit (65,535), split values into batches of ~10,000 rows. Not needed now — even a 5000-repo org produces only 15,000 parameters (3 columns × 5000 rows), well under the limit.
- **Watchdog timeout**: The webhook handler currently runs inside Cloudflare Workers with a 30s CPU limit. At current N+1, a 2000-repo org could hit this. After batching, the handler completes in well under 1s.
- **Query logging instrumentation**: Add `--log-sql` output to the test suite to formally assert query count in CI (future improvement; not required for this fix).
