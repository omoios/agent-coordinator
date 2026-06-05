# Implementation Plan: Secrets CRUD

**Parent**: [2026 secrets-crud — Create/edit/rotate/delete not wired](../gaps-and-issues.md#2026-secrets-crud--createeditrotatedelete-not-wired)

**Date**: 2026-06-04

---

## 1. Source: `packages/chat/pages/settings/secrets.tsx`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/secrets.tsx`
**Lines**: 289 total

### Full File Analysis

| Lines | Element | Has Handler? | Issue |
|-------|---------|-------------|-------|
| 68 | `useSecretsStore()` destructure | YES — reads `secrets`, `fetchSecrets` | Only fetches. Does NOT destructure `setSecret`, `deleteSecret`, `addSecret`, `updateSecret`, `removeSecret` |
| 71–73 | `useEffect → fetchSecrets()` | YES | Correct — called once on mount |
| 96–106 | Scope `<Select>` (org/team/repo/environment) | NO handler | `defaultValue="org"` but no `onValueChange` — scope filter does nothing |
| 107 | Search `<Input>` placeholder | NO handler | `placeholder="Search secrets..."` but no `onChange` — typing does nothing |
| 108–111 | **"Add" `<Button>`** | **NO `onClick`** | Must open a create Sheet or modal — currently dead |
| 116–181 | Table body | YES | `onClick={() => setSelected(secret)}` opens detail Sheet — wired |
| 184–277 | **Detail `<Sheet>`** | YES (open/close) | Opens when `selected !== null`; closes on `onOpenChange` |
| 253–272 | **Sheet `SheetFooter` — 6 buttons** | **NONE have handlers** | See section 3 |

### Local State Mismatches

The page uses `DemoSecret` type and demo data when `VITE_CHAT_MODE !== "real"`. When `VITE_CHAT_MODE === "real"`, it maps `storeSecrets` (typed `SecretSummary[]`) into a partial `DemoSecret` shape (lines 80–89), which silently drops all `SecretSummary` fields not in `DemoSecret` — and vice versa. Key mismatch table:

| `SecretSummary` (SDK type) | `DemoSecret` (local type) | Status |
|---|---|---|
| `key: string` | `name: string` | ⚠️ Renamed — `selected.name` won't unlock on real secrets |
| `createdAt: string` | — | Mapped to `lastUsed` (incorrect) |
| `updatedAt: string` | — | Not mapped |
| `repoOwner?: string \| null` | — | Not mapped |
| `repoName?: string \| null` | — | Not mapped |
| `excludedRepos?: string \| null` | — | Not mapped |
| — | `scope: SecretScope` | Hardcoded to `"org"` in `displaySecrets` map |
| — | `status: SecretStatus` | Hardcoded to `"active"` |
| — | `usedBy: string` | Hardcoded to `"-"` |
| — | `version?: string` | Missing from `SecretSummary` |
| — | `lastRotated?: string` | Missing from `SecretSummary` |
| — | `allowedRepos?: string[]` | Missing from `SecretSummary` |

---

## 2. Source: `packages/chat/src/store/secrets-store.ts`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/secrets-store.ts`
**Lines**: 166 total

### Store Methods — Full Inventory

| Method | Lines | API Call | In-Store Mutation | Currently Called? |
|--------|-------|----------|-------------------|-------------------|
| `fetchSecrets()` | 52–78 | `client.secrets.list()` | `set({ secrets })` | ✅ (page line 72) |
| `setSecret(key, value, opts?)` | 80–105 | `client.secrets.set(key, value, opts)` + re-fetch | `set({ secrets })` after re-fetch | ❌ Never called |
| `deleteSecret(key, opts?)` | 107–143 | `client.secrets.delete(key, opts)` | `filter()` out of local array | ❌ Never called |
| `addSecret(secret)` | 145–147 | None (local only) | `upsertSecret()` — prepend or replace | ❌ Never called |
| `updateSecret(secret)` | 149–151 | None (local only) | `upsertSecret()` — same as addSecret | ❌ Never called |
| `removeSecret(key)` | 153–157 | None (local only) | `filter()` out of local array | ❌ Never called |

### Store Method Detail

**`setSecret(key, value, opts?)`** (lines 80–105):
- `opts` type: `{ repo?: string }`
- Calls `client.secrets.set(key, value, opts)` → `PUT /api/secrets/:key` with optional `?repo=`
- On success: re-fetches `client.secrets.list()` to refresh the full array
- **Limitation**: Does NOT pass `excluded_repos` from SecretSummary to the API. The SDK `SetSecretOptions` accepts `excluded_repos?: string[]` but the store never accesses it.

**`deleteSecret(key, opts?)`** (lines 107–143):
- `opts` type: `{ repo?: string }`
- Calls `client.secrets.delete(key, opts)` → `DELETE /api/secrets/:key` with optional `?repo=`
- Returns `boolean` (true if deleted, false if 404)
- **Limitation**: Does NOT support `?scope=` + `?scope_id=` query params (SDK's `delete` only exposes `?repo=`)

**`addSecret(secret)` / `updateSecret(secret)`** (lines 145–151):
- Local-only — calls `upsertSecret()` which finds by `key` and replaces/prepends in the array
- These exist for optimistic UI updates; the actual API mutation goes through `setSecret()`

**`removeSecret(key)`** (lines 153–157):
- Local-only — filters `key` out of the array
- Optimistic deletion companion; the actual API call is `deleteSecret()`

### Gap: No Store Methods for Disable / Rotate

The store has no methods that call the backend for:
- **`setStatus(key, status, opts?)`** — calls `PUT /api/secrets/:key/status` (nonexistent route)
- **`rotate(key, newValue, opts?)`** — calls `PUT /api/secrets/:key` but only when the user provides a new value (the backend records a version bump on every `set` call)

Both of these would need:
1. A new control-plane route (for `setStatus`)
2. Or re-use of the existing `PUT /api/secrets/:key` (for rotate — same as update, just with a new value)
3. SDK endpoint additions
4. Store method additions

---

## 3. Detail Sheet: What It Shows and What's in the Footer

### Sheet Header (lines 194–197)

| Element | Lines | Notes |
|---------|-------|-------|
| `SheetTitle` | 195 | `selected.name` — shows the secret name in monospace |
| `SheetDescription` | 196 | Static "Secret detail" text |

### Sheet Body (lines 199–249)

| Section | Lines | Data Source | Notes |
|---------|-------|-------------|-------|
| Key-value rows | 200–211 | `selected` DemoSecret fields | Scope, Status, Version, Last rotated |
| Separator | 213 | — | — |
| Allowed repos | 215–229 | `selected.allowedRepos` | Checkmark list; shows "-" if empty |
| Separator | 231 | — | — |
| Used by | 233–239 | Static `USED_BY_DETAIL` array (line 61–65) | Hardcoded — not from API |
| Separator | 241 | — | — |
| Raw value | 244–249 | Static | Italic "hidden after creation" text — no reveal capability |

### Sheet Footer — 6 Buttons (lines 252–272)

| Button | Line | Variant | Text | Has Handler? | Current Behavior |
|--------|------|---------|------|-------------|-----------------|
| 1 | 254–256 | `outline` | **"Update value"** | ❌ None | Dead — does nothing |
| 2 | 257–259 | `outline` | **"Rotate"** | ❌ None | Dead — does nothing |
| 3 | 260–262 | `outline` | **"Disable"** | ❌ None | Dead — does nothing |
| 4 | 263–265 | `destructive` | **"Delete"** | ❌ None | Dead — does nothing |
| 5 | 266–268 | `outline` | **"Test connection"** | ❌ None | Dead — does nothing |
| 6 | 269–271 | `outline` | **"View usage"** | ❌ None | Dead — does nothing |

All 6 buttons are in a `<div className="grid grid-cols-2 gap-2">` (2-column grid, 3 rows).

---

## 4. Which Buttons Could Be Wired to Which Store Methods

### 4.1 Backend Route Coverage

**Existing control-plane routes** in `src/index.ts`:

| Route | Lines | Method | SDK Method | SDK Exists? |
|-------|-------|--------|-----------|------------|
| `GET /api/secrets` | 1485–1540 | `list()` | `client.secrets.list()` | ✅ |
| `PUT /api/secrets/:key` | 1542–1698 | `set()` | `client.secrets.set(key, value, opts)` | ✅ |
| `DELETE /api/secrets/:key` | 1701–1750 | `delete()` | `client.secrets.delete(key, opts)` | ✅ |

**Missing routes** (backend has `secretRepo.setStatus()` but no HTTP route):

| Route | Needed For | Backend Ready? | SDK Method | SDK Exists? |
|-------|-----------|---------------|------------|------------|
| `PATCH /api/secrets/:key/status` | Disable/Re-enable | ✅ `secretRepo.setStatus()` exists (lines 566–599) | ❌ Not in SDK | ❌ |
| Rotate (same as Update) | Rotate | ✅ `PUT /api/secrets/:key` already bumps version | ✅ `client.secrets.set()` | ✅ Re-usable |
| Test connection | Test | ❌ No backend route or logic | ❌ | ❌ |
| View usage | Usage | ❌ No backend route | ❌ | ❌ |

### 4.2 SDK Gaps

**`/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sdk/src/secrets.ts`** (62 lines):

| SDK Method | HTTP Method + Path | Supports `?scope=`? | Supports `excluded_repos`? |
|-----------|-------------------|---------------------|---------------------------|
| `list(options?)` | `GET /api/secrets` | ❌ — only `?repo=` and `?scope=org\|repo` | N/A for list |
| `set(key, value, options?)` | `PUT /api/secrets/:key` | ❌ — only `?repo=` | ✅ — in body |
| `delete(key, options?)` | `DELETE /api/secrets/:key` | ❌ — only `?repo=` | N/A for delete |

The control plane **does** support `?scope=team|environment|user&scope_id=<id>` on all three routes. The SDK just doesn't expose it.

### 4.3 Store Gaps

The store (`secrets-store.ts`) only exposes the subset the SDK offers. To wire:

1. **"Update value"** → needs `setSecret(key, newValue, opts)` — ✅ Store method exists. Just needs a value input Sheet.
2. **"Delete"** → needs `deleteSecret(key, opts)` — ✅ Store method exists. Just needs confirmation dialog.
3. **"Rotate"** → same as "Update value" (backends treat them identically — every `set` bumps version). Can reuse the update flow.
4. **"Disable"** → ⛔ No store method, no SDK method, but yes backend method (`secretRepo.setStatus()`). Needs: new route → SDK method → store method.
5. **"Test connection"** → ⛔ No backend logic exists. This is a future feature.
6. **"View usage"** → ⛔ No backend route exists. This is a future feature.

---

## 5. Button-to-Store-Method Mapping Table

### Control Plane Route Table

| HTTP Method | Path | Exists? | Backend Handler | Notes |
|------------|------|---------|----------------|-------|
| `GET` | `/api/secrets` | ✅ `src/index.ts:1485` | Full implementation with scope filtering | |
| `PUT` | `/api/secrets/:key` | ✅ `src/index.ts:1542` | Full implementation + audit + platform event | Also bumps version history |
| `DELETE` | `/api/secrets/:key` | ✅ `src/index.ts:1701` | Full implementation | |
| `PATCH` | `/api/secrets/:key/status` | ❌ | Backend `secretRepo.setStatus()` ready | No HTTP route, no SDK method |

### Full Wiring Table

| Sheet Button | Store Method | SDK Method | HTTP Route | Blocking Issues |
|---|---|---|---|---|
| **Update value** | `setSecret(key, value, opts?)` | `client.secrets.set()` | `PUT /api/secrets/:key` | ⚠️ **Blocker**: No value input field in the Sheet. Need an inline edit mode or dialog. `selected` is typed `DemoSecret` not `SecretSummary`, so the real key name is on `selected.name`, not `selected.key`. The store expects `key`. |
| **Rotate** | `setSecret(key, value, opts?)` | `client.secrets.set()` | `PUT /api/secrets/:key` | Same as Update value — same store method. Rotate IS update (backend bumps version on every write). No conceptual separation needed. |
| **Disable** | ⛔ **None** | ⛔ **None** | ⛔ **None** (needs `PATCH /api/secrets/:key/status`) | **3 blocking issues**: (1) No control-plane `PATCH` route; (2) No SDK `setStatus()`; (3) No store `setStatus()`. Backend `secretRepo.setStatus()` exists and ready. |
| **Delete** | `deleteSecret(key, opts?)` | `client.secrets.delete()` | `DELETE /api/secrets/:key` | ⚠️ **Blocker**: No confirmation dialog. The button fires `deleteSecret(selected.name, { repo? })` — but the store's method returns `Promise<boolean>` and sets `loading` state. Need confirmation + loading UX. Also, `selected.name` vs `selected.key` mismatch. |
| **Test connection** | ⛔ **None** | ⛔ **None** | ⛔ **None** | **Blocked entire**: No backend logic, no secret-verification feature exists anywhere. Drop from v1 scope. |
| **View usage** | ⛔ **None** | ⛔ **None** | ⛔ **None** | **Blocked entire**: No usage-by-secret tracking exists. Drop from v1 scope. |

### Scope Filter & Search — Additional Gaps

| UI Element | Line | Store Method | Blocking Issues |
|---|---|---|---|
| Scope `<Select>` | 96–106 | Needs `fetchSecrets()` with scope filter | The store's `fetchSecrets` passes no params. Need to add `scope` param to store call + SDK `list()` already accepts `options.scope` (`"org"` or `"repo"`). |
| Search `<Input>` | 107 | No store method — client-side filter | Need a `searchQuery` state variable and filter `displaySecrets` with `.filter()`. Trivial. |
| "Add" `<Button>` | 108–111 | `setSecret(key, value, opts?)` | **Blocker**: No create Sheet. Need a new Sheet (or modal) with key name input + value input + scope selector + optional repo picker. |

### "Add" Button — Create Flow

Store has `setSecret()` which calls `PUT /api/secrets/:key` (upsert). For create we need:
1. New state: `showCreateSheet`
2. Form fields: key name (string), value (password), scope (org | repo | team | environment), optional repo/scope_id
3. On submit: call `setSecret(key, value, opts)`
4. Re-fetch on success

---

## 6. Implementation Plan — Step by Step

### Phase 0: Fix Type Mismatches (Prerequisite)

**Who**: UI dev
**Files**: `packages/chat/pages/settings/secrets.tsx`
**Effort**: Small (~20 lines)

1. **Rename `DemoSecret` references in the Sheet**. `selected` is typed `DemoSecret` but when in real mode, the mapped data uses `name` where the SDK uses `key`. Fix: add a local adapter type or normalize to use `key` everywhere.

2. **Update `displaySecrets` map** to preserve more SDK fields. Even if the detail Sheet doesn't display them yet, don't drop `scopeType`, `status`, etc.

### Phase 1: Wire "Delete" Button (Easiest — Store Method Exists)

**Who**: UI dev
**Files**: `packages/chat/pages/settings/secrets.tsx`
**Effort**: Small (~30 lines)

1. Import `useSecretsStore` and destructure `deleteSecret`, `loading`.

2. Add a confirmation state (`confirmDelete: string | null`) that opens a `AlertDialog` from `@/components/ui/alert-dialog`:
   - Title: "Delete secret {name}?"
   - Body: "This will permanently remove this secret. Sandboxes using it will fail to start until replaced."
   - Cancel + Confirm (destructive) buttons.

3. Wire the "Delete" button's `onClick`:
   ```tsx
   onClick={() => setConfirmDelete(selected.name)}
   ```

4. On confirmation confirm:
   ```tsx
   onClick={async () => {
     await deleteSecret(confirmDelete);
     setConfirmDelete(null);
     setSelected(null);  // close sheet
   }}
   ```

5. Handle `loading` state — disable buttons during request.

### Phase 2: Wire "Update value" Button

**Who**: UI dev
**Files**: `packages/chat/pages/settings/secrets.tsx`
**Effort**: Small (~40 lines)

1. Add state: `updateValue: boolean` — toggles inline value edit within the Sheet.

2. When `updateValue` is true, render a `<form>` inside the sheet body with:
   - `<Input type="password" />` for the new value
   - Optional scope selector (re-use the existing scope select from the page header, but pre-populated with the row's current scope)
   - Submit + Cancel buttons

3. On submit, call `setSecret(selected.name, value, { repo? })`:
   ```tsx
   await setSecret(selected.name, value, repoOpts);
   setUpdateValue(false);
   fetchSecrets();  // re-fetch
   ```

### Phase 3: Wire "Rotate" Button

**Who**: UI dev
**Files**: `packages/chat/pages/settings/secrets.tsx`
**Effort**: Trivial (~5 lines)

1. "Rotate" is semantically identical to "Update value" (backend bumps version on every `PUT /api/secrets/:key`).
2. **Option A**: Merge with "Update value" — single "Change value" button.
3. **Option B**: Separate flow that reuses the same value input but labels the dialog "Rotate {name}".
4. Either way, the store method is the same: `setSecret()`.

### Phase 4: Wire "Disable" Button (Requires Backend Route)

**Who**: Backend dev → SDK dev → UI dev
**Files**: `src/index.ts`, `packages/sdk/src/secrets.ts`, `packages/chat/src/store/secrets-store.ts`, `packages/chat/pages/settings/secrets.tsx`
**Effort**: Medium (~80 lines across 4 files)

**Step 4a**: Add `PATCH /api/secrets/:key/status` route in `src/index.ts`:
- Auth: `requireAuth`, `requireScope("secrets:write")`, `requireCapability(c, "secret", "update")`
- Body: `{ status: "active" | "disabled" | "revoked" }`
- Query: same `?repo=` / `?scope=` + `?scope_id=` pattern as DELETE
- Calls `secretRepo.setStatus(ctx, key, status, opts)`
- Returns 200 on success, 404 if not found
- Audits: log the status change (not the value)

**Step 4b**: Add SDK method in `packages/sdk/src/secrets.ts`:
```ts
async setStatus(key: string, status: "active" | "disabled" | "revoked", options?: { repo?: string }): Promise<boolean>
```

**Step 4c**: Add store method in `packages/chat/src/store/secrets-store.ts`:
```ts
setStatus: (key: string, status: "active" | "disabled" | "revoked", opts?: { repo?: string }) => Promise<boolean>
```

**Step 4d**: Wire in `secrets.tsx`:
- "Disable" button calls `setStatus(selected.name, "disabled", ...)`
- Toggle behavior: if currently disabled, calls `setStatus(selected.name, "active", ...)`
- Show a confirmation: "This will prevent all sandboxes from using {name}."

### Phase 5: Wire "Add" Button (Create Sheet)

**Who**: UI dev
**Files**: `packages/chat/pages/settings/secrets.tsx`
**Effort**: Medium (~60 lines)

1. New state: `showCreateSheet: boolean`.

2. "Add" button `onClick={() => setShowCreateSheet(true)}`.

3. New Sheet component (or inline conditional in the existing Sheet block) with:
   - Key name `<Input>` (required)
   - Value `<Input type="password">` (required)
   - Scope `<Select>`: org (default), repo, team, environment
   - Conditional fields:
     - If scope "repo": repo `<Input>` ("owner/name")
     - If scope "team": team selector or `<Input>` for teamId
     - If scope "environment": env selector
   - "Excluded repos" (optional): comma/line-separated list of `owner/name` slugs (only for org scope)
   - Submit + Cancel buttons

4. On submit: call `setSecret(key, value, { repo?, excluded_repos? })`.

### Phase 6: Wire Scope Filter & Search

**Who**: UI dev
**Files**: `packages/chat/pages/settings/secrets.tsx`
**Effort**: Small (~20 lines)

1. Add state: `scopeFilter: string` (default `"org"`).

2. `<Select onValueChange={setScopeFilter}>`.

3. Add state: `searchQuery: string`.

4. `<Input onChange={(e) => setSearchQuery(e.target.value)}>`.

5. Filter `displaySecrets` in `useMemo`:
   ```ts
   const filtered = useMemo(() => {
     let results = displaySecrets;
     if (scopeFilter) results = results.filter(s => s.scope === scopeFilter);
     if (searchQuery) results = results.filter(s => s.name.toLowerCase().includes(searchQuery.toLowerCase()));
     return results;
   }, [displaySecrets, scopeFilter, searchQuery]);
   ```

### Phase 7: Backfill SDK Scope Support (Optional, for Real Mode)

**Who**: SDK dev
**Files**: `packages/sdk/src/secrets.ts`
**Effort**: Small (~20 lines)

1. `ListSecretsOptions` → add `scope?: "team" | "environment" | "user"` and `teamId?` / `environmentProfileId?` / `userId?`.

2. `delete(key, options?)` → add `scope` + `scopeId` to options.

3. `set(key, value, options?)` → add `scope` + `scopeId` to options.

This is needed only if the UI lets users create/edit secrets scoped to team/environment/user in real mode. The control plane already supports it.

### Phase 8: Drop "Test connection" and "View usage" from v1

**Decision**: These buttons have no backend logic anywhere in the platform. They should be:
- **Removed** from the Sheet footer entirely for v1
- OR **hidden behind feature flags** if planned for later
- Tracked as separate gaps if/when backend support is built

---

## 7. Deferred / Future Work

| Feature | Reason Deferred | Future Gap ID |
|---------|----------------|---------------|
| **Test connection** | No backend secret-probe feature exists | TBD |
| **View usage** | No usage-by-secret tracking exists | TBD |
| **Re-enable** | Requires Phase 4 (setStatus) — defer UI after backend | Covered by Phase 4 |
| **Secret value reveal** | The `raw value` section shows "hidden after creation". Would need optional decrypt-per-view with audit log. Security-sensitive. | TBD |
| **Version history UI** | Backend tracks versions in `secret_versions` table. No UI to browse/roll back. | TBD |
| **Edit scope/name** | `PUT /api/secrets/:key` changes value only. Changing key name or scope would need a different endpoint. | TBD |

---

## 8. File Inventory for This Change

| File | Phase | Change Description |
|------|-------|-------------------|
| `packages/chat/pages/settings/secrets.tsx` | All | Wire all buttons, add create Sheet, add search/scope filter, fix type mismatches |
| `src/index.ts` | 4a | Add `PATCH /api/secrets/:key/status` route |
| `packages/sdk/src/secrets.ts` | 4b, 7 | Add `setStatus()` and extend options with scope params |
| `packages/sdk/src/types.ts` | 7 | No changes needed (re-exports generated types) |
| `packages/chat/src/store/secrets-store.ts` | 4c | Add `setStatus()` method |
| `packages/sdk/src/generated/contracts.ts` | 7 | Add `SetStatusBody` type if needed |

---

## 9. Verification Checklist

- [ ] Delete shows confirmation dialog → calls `deleteSecret` → sheet closes → list refreshes
- [ ] Update value shows inline form → calls `setSecret` → sheet updates → list refreshes
- [ ] Rotate reuses update flow (or has its own entry point) → calls `setSecret` → version bumped
- [ ] Disable calls `setStatus("disabled")` → status badge changes → secret omitted from sandbox injections
- [ ] Add opens create Sheet → form validates → calls `setSecret` → new row appears in table
- [ ] Scope filter re-fetches with `?scope=` param
- [ ] Search filters client-side by key name
- [ ] Real mode: type mismatch between `DemoSecret` and `SecretSummary` is resolved
- [ ] Mock mode: all buttons still use demo data (no API calls)
- [ ] Loading states shown during mutations (store already sets `loading: true`)
- [ ] Error states shown on failure (store already sets `error` — page needs to display it)
