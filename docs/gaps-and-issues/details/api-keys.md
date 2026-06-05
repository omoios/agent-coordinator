# 2026 api-keys — Create/Revoke Not Wired to Backend

> **Parent gap doc**: [`../gaps-and-issues.md#2026-api-keys--createrevoke-not-wired-to-backend`](../gaps-and-issues.md#2026-api-keys--createrevoke-not-wired-to-backend)
> **Priority**: 🟡 UI / Frontend Gap
> **Status**: **Partially fixed — see below**
> **Estimated effort**: 1–2 hours

## Correction: Parent gaps doc is stale

The parent gap doc (lines 214–227) claims "the page is fully static — no store import,
no backend calls." **This is incorrect as of current code.** The page **does** import
`useApiKeysStore` (line 29–32) and wires `fetchKeys()` on mount (line 103–105) and
`createKey()` in the submit handler (line 128–153).

The only remaining gaps are:

1. **No revoke button** on table rows — rows are read-only (line 190–203)
2. **`revokeKey` is not destructured** from the store (line 86–87)
3. **Backend is missing** `GET /api/auth/api-key/list` and
   `POST /api/auth/api-key/revoke` endpoints — confirmed absent from `src/index.ts`
   (only `/api/me/api-key` exists at line 230)

---

## Current State

### Store: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/api-keys-store.ts` (250 lines)

The store handles both mock and real mode with a complete interface:

```ts
interface ApiKeysStoreState {
  keys: ApiKeyEntry[];
  loading: boolean;
  error: string | null;
  fetchKeys: () => Promise<void>;
  createKey: (input: CreateApiKeyInput) => Promise<{ id: string; key: string }>;
  revokeKey: (id: string) => Promise<void>;
  clearError: () => void;
}
```

| Method | Line | Mock Mode | Real Mode |
|--------|------|-----------|-----------|
| `fetchKeys()` | 146 | Returns `mapDemoKeys()` (4 DEMO_API_KEYS entries) | `GET /api/auth/api-key/list` via `fetchJson()` |
| `createKey(input)` | 169 | Returns `{ id: "demo-key", key: DEMO_CREATED_KEY }` | `POST /api/me/api-key` with `{ name, expiresIn, restrictions, limits }` |
| `revokeKey(id)` | 210 | Sets key status to `"revoked"` in local state | `POST /api/auth/api-key/revoke` (tries `{ keyId: id }` then `{ id }`) |
| `clearError()` | 238 | Sets error to `null` | Same |

**`CreateApiKeyInput` type** (line 39–44):
```ts
export interface CreateApiKeyInput {
  name?: string;
  expiresInDays?: number | null;
  restrictions?: Record<string, unknown>;
  limits?: Record<string, unknown>;
}
```

**`ApiKeyEntry` interface** (line 8–17):
```ts
export interface ApiKeyEntry {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  status: "active" | "revoked";
  scope?: string;
}
```

**Storage**: Zustand with `persist` middleware (`name: "ac-api-keys"`, `version: 1`),
`partialize` stores only `keys` (not `loading`/`error`) to localStorage.

### Page: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/api-keys.tsx` (412 lines)

**What's wired:**

| Lines | What | Status |
|-------|------|--------|
| 29–32 | `import { useApiKeysStore, type ApiKeyEntry } from "@/store/api-keys-store"` | ✅ Wired |
| 86–87 | `const { keys, loading, error, fetchKeys, createKey, clearError } = useApiKeysStore()` — `revokeKey` is **not** destructured | ✅ Mostly (missing revokeKey) |
| 103–105 | `useEffect(() => { void fetchKeys() }, [fetchKeys])` — loads keys on mount | ✅ Wired |
| 107–112 | `useEffect` shows `toast.error(error)` when error changes, then `clearError()` | ✅ Wired |
| 128–153 | `submit()`: builds restrictions/limits → calls `createKey()` → sets `createdKey` → transitions to "created" step | ✅ Wired |
| 156–161 | Action bar has "Create" button that opens the dialog | ✅ Wired |
| 190–203 | Table renders keys from store: name, scope/prefix, lastUsedAt, status badge | ✅ Wired |
| 372–406 | "step created" dialog: shows raw key in read-only Input with Copy button | ✅ Wired |

**What's missing:**

| Lines | What | Status |
|-------|------|--------|
| 86–87 | `revokeKey` **not destructured** from the store | ❌ Missing |
| 190–203 | Table rows have no revoke button/action — display only (name, scope, lastUsedAt, status) | ❌ Missing |
| (nowhere) | No confirmation dialog for revoke | ❌ Missing |

### Create Dialog — Full Field Map

The create dialog (lines 210–409) has these sections and fields mapped to the store's `createKey()` input:

| Section | Field | UI Element | Store Param | Store Key |
|---------|-------|-----------|-------------|-----------|
| Purpose | `purpose` | RadioGroup (6 options) | → `restrictions.agentMode` (via `selected.mode`) | `restrictions: { agentMode, environments }` |
| Repositories | — | Checkboxes (3 DEMO_REPOS, **disabled** + "soon" label) | ❌ Not mapped (future feature) | n/a |
| Environments | `envChecked` | Checkboxes (dev, staging, production) | → `restrictions.environments` | `restrictions.environments: ["dev", "staging"]` |
| Allowed modes | — | Checkboxes (5 modes, **disabled** + "soon" label) | ❌ Not mapped (future feature) | n/a |
| Limits | `concurrency` | Input (number, default "2") | → `limits.concurrency` | `limits: { concurrency: 2, perRunBudget: 500 }` |
| Limits | `spend` | Input (number, default "5", ×100 to cents) | → `limits.perRunBudget` | `limits.perRunBudget: 500 (cents)` |
| Limits | `expires` | Input (number, default "90") | → `expiresInDays` | `expiresInDays: 90` |

**PURPOSES mapping** (lines 34–41):
```ts
const PURPOSES = [
  { value: "analysis",   label: "Read-only analysis", mode: "read_only" },
  { value: "draft-pr",   label: "Draft PR agent",     mode: "draft_pr" },
  { value: "ci-repair",  label: "CI repair",          mode: "draft_pr" },
  { value: "eval",       label: "Eval runner",        mode: "full_access" },
  { value: "env-setup",  label: "Environment setup",  mode: "full_access" },
  { value: "custom",     label: "Custom",             mode: "full_access" },
];
```

The selected purpose drives `restrictions.agentMode` in the submit handler (line 133).
Note that "Draft PR agent" and "CI repair" both map to mode `"draft_pr"`, while
"Eval runner", "Environment setup", and "Custom" all map to `"full_access"`.

### Submit Handler (lines 128–153) — Full Trace

```ts
async function submit() {
  const selected = PURPOSES.find((p) => p.value === purpose) ?? PURPOSES[1];
  const environments = Object.entries(envChecked)
    .filter(([, v]) => v).map(([id]) => id);
  const restrictions = { environments, agentMode: selected.mode };
  const limits = {
    concurrency: Number(concurrency) > 0 ? Number(concurrency) : null,
    perRunBudget: Number(spend) > 0 ? Math.round(Number(spend) * 100) : null,
  };
  const { key } = await createKey({
    name: selected.label,
    expiresInDays: Number(expires) > 0 ? Number(expires) : 90,
    restrictions,
    limits,
  });
  setCreatedKey(key);
  setStep("created");
}
```

**Note**: The store's `createKey()` expects `expiresIn` in **seconds** (line 177–182
converts days × 24 × 3600), while the page passes `expiresInDays` — the store
handles the conversion internally.

### Demo Data: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/demo-data.ts`

**DEMO_API_KEYS** (line 135–140):
```ts
[
  { name: "CI Repair Bot",  template: "CI repair", scope: "draft_pr",   lastUsed: "5 min ago", status: "active" },
  { name: "Read-only Agent",template: "analysis",  scope: "read_only",  lastUsed: "yesterday", status: "active" },
  { name: "Eval Runner",    template: "evals",     scope: "evals:run",  lastUsed: "3 days ago", status: "active" },
  { name: "Old Demo Key",   template: "custom",    scope: "draft_pr",   lastUsed: "never",     status: "revoked" },
]
```

**DEMO_REPOS** (line 166–170):
```ts
[
  { id: "background-agent-ui", fullName: "autoworkz/background-agent-ui", branch: "main", runsToday: 3, lastTask: "Fix auth tests" },
  { id: "resume-builder",      fullName: "autoworkz/resume-builder",      branch: "main", note: "environment verified", lastTask: "Explain repo" },
  { id: "job-board",           fullName: "autoworkz/job-board",           branch: "main", runsToday: 1, lastTask: "Review PR" },
]
```

**DEMO_CREATED_KEY** (store line 56): `"aw_live_demo_0000000000000000000000000000"`

---

## Backend API Surface

### Existing Backend Route: `POST /api/me/api-key`

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts` — line 230

Self-minting endpoint for authenticated principals. Accepts JSON body:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `name` | `string` | `"self-minted"` | Human-readable key name |
| `expiresIn` | `number \| null` | `90 * 24 * 3600` (90 days in seconds) | TTL in seconds; `null` = never |
| `scopes` | `string[]` | `DEFAULT_SCOPES` | Permissions scopes; validated against taxonomy |
| `restrictions` | `Record<string, unknown>` | `{}` | Key constraints (repos, environments, agentMode, etc.) |
| `limits` | `Record<string, unknown>` | `{}` | Usage caps (concurrency, perRunBudget, maxRunsPerDay) |

**Validation** (via `validateSelfMintRestrictions` from
`/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/api-key-restrictions.ts`):
- Rejects `productionSecrets: true` and `approvalBypass: true` for self-minted keys
- Validates `agentMode` ∈ {`full_access`, `read_only`, `draft_pr`}
- Validates `repos` as `owner/name` or `owner/*` or `*` format
- Validates `environments`, `modelRoutes` as string arrays
- Validates `limits` fields as non-negative numbers or null

**Auth gates** (applied in order):
1. `requireAuth(c)` — any credential path (cookie, Bearer, x-api-key)
2. `requireScope("keys:mint")` — scope gate
3. `requireCapability(c, "key", "create")` — role gate (owner/admin only)

**Policy persistence**: Writes restrictions/limits to Postgres `api_key_policy` table
via `createApiKeyPolicyRepo()`. Atomic-or-revoke: if the policy write fails, the
just-minted key is deleted to prevent an unrestricted orphan.

**Returns**:
```ts
{
  id: string;
  key: string;           // the raw key (shown once)
  name: string | null;
  organizationId: string;
  scopes: string[];
  restrictions?: ApiKeyRestrictions;
  limits?: ApiKeyLimits;
}
```

### Backend Confirmation: `GET /api/auth/api-key/list` does NOT exist

Confirmed absent from `src/index.ts`. Better Auth's `apiKey()` plugin does **not**
provide a list endpoint. The store calls this at line 155:

```ts
const data = await fetchJson<ApiKeyListResponse | ApiKeyListItem[]>(
  `${controlPlaneUrl()}/api/auth/api-key/list`,
);
```

A custom backend route is needed.

### Backend Confirmation: `POST /api/auth/api-key/revoke` does NOT exist

Confirmed absent from `src/index.ts`. Better Auth's `apiKey()` plugin *may* provide
something similar, but the store's `revokeRemoteKey()` (line 122–137) tries two
payload shapes suggesting uncertainty about the exact API:

```ts
async function revokeRemoteKey(id: string): Promise<void> {
  const url = `${controlPlaneUrl()}/api/auth/api-key/revoke`;
  const payloads = [{ keyId: id }, { id }];
  let lastError: unknown;
  for (const payload of payloads) {
    try { await fetchJson(url, { method: "POST", body: JSON.stringify(payload) }); return; }
    catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not revoke API key");
}
```

A confirmed backend route is needed. Better Auth's `apiKey` plugin may auto-mount
`POST /api/auth/api-key/revoke` — verify this before adding a custom one.

### Backend Type Alignment

The backend's `ApiKeyRestrictions` type
(`/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/api-key-restrictions.ts`,
line 18–26) has these fields:

```ts
export interface ApiKeyRestrictions {
  repos: string[];             // repo allowlist (owner/name). Empty = no restriction.
  environments: string[];      // env profile ids. Empty = no restriction.
  agentMode: "full_access" | "read_only" | "draft_pr";
  modelRoutes: string[];       // allowed model route names
  productionSecrets: boolean;  // default false for self-mint
  approvalBypass: boolean;     // default false for self-mint
}
```

The page's `submit()` only sends `environments` and `agentMode`. The `repos` and
`modelRoutes` restriction fields are **not wired** to the UI (repo checkboxes are
disabled DEMO_REPOS; mode checkboxes are disabled with "soon" label). The
`productionSecrets` and `approvalBypass` fields are not exposed in the UI at all
(they default to `false` for self-mint by backend validation).

---

## Step-by-Step Implementation Plan

### Phase 1: Add Revoke Button to Table (Frontend Only)

**Target file**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/api-keys.tsx`

#### Change 1: Destructure `revokeKey` from the store (line 86–87)

**Before** (lines 86–87):
```ts
const { keys, loading, error, fetchKeys, createKey, clearError } =
  useApiKeysStore();
```

**After**:
```ts
const { keys, loading, error, fetchKeys, createKey, revokeKey, clearError } =
  useApiKeysStore();
```

#### Change 2: Add revoke state variables (around line 101, after `expires`)

**After** (insert around line 102):
```ts
const [revokingId, setRevokingId] = useState<string | null>(null);
const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
```

#### Change 3: Add a revoke handler (between `copyKey` and `submit`, around line 126)

**After** (insert between `copyKey` function closing brace and `submit`):

```ts
async function handleRevoke(id: string) {
  setRevokingId(id);
  try {
    await revokeKey(id);
    toast.success("API key revoked");
  } catch {
    // store sets error → toast via existing effect at lines 107–112
  } finally {
    setRevokingId(null);
    setConfirmRevoke(null);
  }
}
```

#### Change 4: Add "Actions" column to table header (line 173)

**Before** (line 173):
```tsx
<TableHead>Status</TableHead>
```

**After**:
```tsx
<TableHead>Status</TableHead>
<TableHead>Actions</TableHead>
```

#### Change 5: Add revoke button in each table row (after line 201, the status cell)

Insert after the `</TableCell>` that closes the status badge (currently the last
cell in each row in the `keys.map(...)` block). The existing row structure is:

```
<TableRow key={key.id}>
  <TableCell>{key.name}</TableCell>
  <TableCell>{key.scope ?? key.prefix ?? "—"}</TableCell>
  <TableCell>{key.lastUsedAt ?? "never"}</TableCell>
  <TableCell><StatusBadge status={key.status} /></TableCell>
</TableRow>
```

**After**:
```tsx
<TableRow key={key.id}>
  <TableCell className="font-medium">{key.name}</TableCell>
  <TableCell className="font-mono text-muted-foreground">
    {key.scope ?? key.prefix ?? "—"}
  </TableCell>
  <TableCell className="text-muted-foreground">
    {key.lastUsedAt ?? "never"}
  </TableCell>
  <TableCell>
    <StatusBadge status={key.status} />
  </TableCell>
  <TableCell>
    {key.status === "active" && (
      <Button
        variant="destructive"
        size="sm"
        onClick={() => setConfirmRevoke(key.id)}
        disabled={revokingId === key.id}
      >
        {revokingId === key.id ? "Revoking…" : "Revoke"}
      </Button>
    )}
  </TableCell>
</TableRow>
```

**Note**: The existing `loading && keys.length === 0` loading row and
`keys.length === 0` empty state row have `colSpan={4}` — update to `colSpan={5}`
to accommodate the new Actions column:

```diff
- <TableCell colSpan={4} className="text-muted-foreground">
+ <TableCell colSpan={5} className="text-muted-foreground">
```

#### Change 6: Add revocation confirmation dialog (after the create dialog, around line 409)

Insert before the closing `</AppShell>` (line 410) or after the closing `</Dialog>`
for the create dialog (which ends at line 408):

```tsx
{/* Revoke confirmation dialog */}
<Dialog
  open={confirmRevoke !== null}
  onOpenChange={(o) => !o && setConfirmRevoke(null)}
>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Revoke API Key</DialogTitle>
      <DialogDescription>
        This will permanently revoke the key. Agents using it will lose access
        immediately.
      </DialogDescription>
    </DialogHeader>
    <DialogFooter>
      <Button variant="outline" onClick={() => setConfirmRevoke(null)}>
        Cancel
      </Button>
      <Button
        variant="destructive"
        onClick={() => confirmRevoke && handleRevoke(confirmRevoke)}
      >
        Revoke
      </Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
```

### Phase 2: Backend — Verify and Add Missing Endpoints

#### Step 1: Verify `POST /api/auth/api-key/revoke`

Check if Better Auth's `apiKey()` plugin auto-mounts this endpoint. Better Auth v1.x
provides these endpoints from the `apiKey` plugin:

| Endpoint | Better Auth Provides? |
|----------|----------------------|
| `POST /api/auth/api-key/create` | ✅ Yes (for creating via cookie) |
| `POST /api/auth/api-key/revoke` | ✅ Likely yes (standard Better Auth plugin) |
| `GET /api/auth/api-key/list` | ❌ No — needs custom endpoint |

If Better Auth auto-mounts `POST /api/auth/api-key/revoke` at `/api/auth/api-key/revoke`,
the store's `revokeRemoteKey()` should work with the `{ keyId: id }` payload shape
(since that's Better Auth's expected format). Test this first before adding a custom route.

If Better Auth does **not** provide it, add a custom endpoint in `src/index.ts`:

**Target file**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`
**Insert after** the POST `/api/me/api-key` block (which ends around line 433):

```ts
// Revoke an API key. Accepts both Better Auth format ({ keyId }) and
// shorthard ({ id }) for compatibility with the frontend store.
app.post("/api/auth/api-key/revoke", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("keys:revoke")(c);
  if (scopeError) return scopeError;

  const body = await c.req.json<{ keyId?: string; id?: string }>().catch(() => ({}));
  const keyId = body.keyId ?? body.id;
  if (!keyId) {
    return c.json({ error: "keyId is required" }, 400);
  }

  try {
    const auth = createAuth({
      HYPERDRIVE: c.env.HYPERDRIVE,
      BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: c.env.BETTER_AUTH_URL,
      RESEND_API_KEY: c.env.RESEND_API_KEY,
      GITHUB_CLIENT_ID: c.env.GITHUB_CLIENT_ID,
      GITHUB_CLIENT_SECRET: c.env.GITHUB_CLIENT_SECRET,
      ALLOW_LOCAL_ORIGIN: c.env.ALLOW_LOCAL_ORIGIN,
      ALLOWED_ORIGINS: c.env.ALLOWED_ORIGINS,
      AUTUMN_SECRET_KEY: c.env.AUTUMN_SECRET_KEY,
      BILLING_ENABLED: c.env.BILLING_ENABLED,
    });

    const revoke = (auth.api as unknown as { revokeApiKey: (p: { body: { keyId: string } }) => Promise<void> }).revokeApiKey;
    await revoke({ body: { keyId } });

    // Clear the policy row too (if any) so it can never be re-activated.
    try {
      const pg = getPgDb(c.env.HYPERDRIVE.connectionString);
      await pg.delete(apiKeyPolicy).where(eq(apiKeyPolicy.apiKeyId, keyId));
    } catch {
      // best-effort; key is already revoked
    }

    return c.json({ success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: `Failed to revoke API key: ${message}` }, 500);
  }
});
```

#### Step 2: Add `GET /api/auth/api-key/list` custom endpoint

Better Auth's `apiKey` plugin does NOT provide a list endpoint. This is needed for
the store's `fetchKeys()` to work in real mode. The store's `normalizeApiKey()`
(line 75–89) handles response field mapping flexibly, so the backend response
shape can follow the Better Auth `apikey` table schema.

**Target file**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`
**Insert after** the revoke endpoint:

```ts
// List API keys for the authenticated user+org. Better Auth's apiKey plugin
// does NOT provide a list endpoint, so this is a custom query against the
// generated apikey table (src/db/auth-schema.ts).
app.get("/api/auth/api-key/list", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("keys:list")(c);
  if (scopeError) return scopeError;

  const userId = c.get("userId") as string;
  const organizationId = c.get("organizationId") as string;

  try {
    // Query the Better Auth apikey table filtered by userId + org metadata.
    // The auth-schema.ts `apikey` table is managed by Better Auth; its schema
    // has: id, name, start, prefix, key, userId, createdAt, expiresAt, revokedAt,
    // lastUsedAt, metadata (JSON), enabled.
    const keys = await getPgDb(c.env.HYPERDRIVE.connectionString)
      .select({
        id: apikey.id,
        name: apikey.name,
        prefix: apikey.prefix,
        start: apikey.start,
        createdAt: apikey.createdAt,
        lastUsedAt: apikey.lastUsedAt,
        expiresAt: apikey.expiresAt,
        revokedAt: apikey.revokedAt,
        enabled: apikey.enabled,
        metadata: apikey.metadata,
      })
      .from(apikey)
      .where(
        and(
          eq(apikey.userId, userId),
          // apikey.metadata.organizationId is a JSON field — extract as text
          sql`${apikey.metadata}->>'organizationId' = ${organizationId}`,
        ),
      )
      .orderBy(apikey.createdAt);

    return c.json({ keys });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: `Failed to list API keys: ${message}` }, 500);
  }
});
```

**Important**: This endpoint queries the Better Auth-generated `apikey` table from
`/Users/kevinhill/Coding/Projects/agent-coordinator/src/db/auth-schema.ts`. The table
schema includes `metadata` as a JSON field where `organizationId` is stored during
creation (`POST /api/me/api-key` line 314: `const metadata = { organizationId }`).
The query must use PostgreSQL JSON extraction
(`metadata->>'organizationId'`) because the field is JSON text within the column.

**Imports needed** (add to top of `src/index.ts`):
```ts
import { apikey } from "./db/auth-schema";
import { and, eq, sql } from "drizzle-orm";
```

Also import the apiKeyPolicy table if not already present (for the revoke endpoint's
policy cleanup):
```ts
import { apiKeyPolicy } from "./db/pg/schema";
```

### Phase 3: SDK Integration (Deferred)

The store bypasses the SDK with raw `fetchJson()`. Tracked separately as
[`2026 api-keys-bypass-sdk`](../gaps-and-issues.md#2026-api-keys-bypass-sdk).

**Do NOT convert to SDK calls as part of this fix** — the SDK has no
`auth.apiKeys.list()` or `auth.apiKeys.revoke()` methods, and adding them is scope
creep. The raw fetch pattern matches what `audit-store.ts` and `repos-store.ts` do.

---

## Files to Modify

| File | Change | Phase |
|------|--------|-------|
| `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/api-keys.tsx` | Destructure `revokeKey`, add revoke state/handler, add Actions column, add revoke button per row, add confirmation dialog | 1 |
| `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts` | Add `GET /api/auth/api-key/list` and `POST /api/auth/api-key/revoke` custom endpoints, add imports | 2 |

## Lines Changed (Exact)

### api-keys.tsx changes:

| Action | Line(s) | What |
|--------|---------|------|
| Edit | 87 | Add `revokeKey` to destructuring |
| Insert | ~102 | Add `revokingId` and `confirmRevoke` state |
| Insert | ~126 | Add `handleRevoke()` function |
| Edit | 173 (header) | Add `<TableHead>Actions</TableHead>` |
| Edit | 179, 184 (loading/empty) | Change `colSpan={4}` to `colSpan={5}` |
| Insert | ~201 (after status cell) | Add Actions column cell with revoke button |
| Insert | ~409 (after create dialog) | Add revoke confirmation dialog |

### src/index.ts changes:

| Action | Line(s) | What |
|--------|---------|------|
| Insert | imports | Add `apikey` from auth-schema, `and`, `eq`, `sql` from drizzle |
| Insert | after ~433 | Add `POST /api/auth/api-key/revoke` route |
| Insert | after revoke | Add `GET /api/auth/api-key/list` route |

## Success Criteria

### Frontend (Phase 1)

- [ ] **Destructure**: `revokeKey` is destructured from `useApiKeysStore()` on line 87
- [ ] **Revoke button**: Each active key row shows a "Revoke" button in a new Actions column
- [ ] **No button on revoked**: Revoked keys do NOT show a Revoke button (checked by `key.status === "active"`)
- [ ] **Confirmation dialog**: Clicking Revoke opens a confirmation dialog with Cancel + Revoke buttons
- [ ] **Loading state**: While revoking, button shows "Revoking…" and is disabled (`revokingId === key.id`)
- [ ] **Mock mode**: Confirming revocation transitions the key to `"revoked"` status locally (via store's mock path)
- [ ] **Error handling**: If revocation fails, error shows as toast (via existing error→toast effect at lines 107–112)
- [ ] **Badge updates**: After revocation, the key's `StatusBadge` switches from "active" (emerald) to "revoked" (outline) — `StatusBadge` already handles this at line 74–83
- [ ] **State reset**: Revoking state is cleared in `finally` block regardless of success/failure
- [ ] **ColSpan fix**: Loading row and empty state row use `colSpan={5}` 

### Backend (Phase 2)

- [ ] **List endpoint**: `GET /api/auth/api-key/list` returns the authenticated user's API keys for their org
- [ ] **List response shape**: Returns `{ keys: [...] }` matching the store's `getApiKeys()` parsing (line 91–94)
- [ ] **List field mapping**: Response fields match what `normalizeApiKey()` expects: `id`, `name`, `prefix`, `start`, `createdAt`, `lastUsedAt`, `expiresAt`, `revokedAt`, `enabled`, `metadata`
- [ ] **Revoke endpoint**: `POST /api/auth/api-key/revoke` accepts `{ keyId }` or `{ id }` payload
- [ ] **Revoke behavior**: Key is actually revoked in the database (via Better Auth's `revokeApiKey` or custom logic)
- [ ] **Policy cleanup**: `api_key_policy` row is deleted on revoke (best-effort, not blocking)
- [ ] **Auth gates**: Both endpoints enforce `requireAuth` + `requireScope` (keys:list, keys:revoke)
- [ ] **Health**: Existing `POST /api/me/api-key` minting still works and is unaffected

## Related Gaps

| Gap | Link | Relationship |
|-----|------|-------------|
| `2026 api-keys-bypass-sdk` | [`../gaps-and-issues.md#2026-api-keys-bypass-sdk`](../gaps-and-issues.md#2026-api-keys-bypass-sdk) | Store uses raw fetch instead of SDK methods. Deferred — do not fix here. |
| `2026 mock-empty-stores` | [`../gaps-and-issues.md#2026-mock-empty-stores`](../gaps-and-issues.md#2026-mock-empty-stores) | api-keys-store correctly returns demo data — contrast with runs/secrets stores. |
| `2026 secrets-crud` | [`./secrets-crud.md`](./secrets-crud.md) | Similar pattern: store exists with methods, page doesn't wire them. Same fix approach. |
