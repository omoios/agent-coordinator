# Implementation Plan: Models & Provider Keys Page

**Parent**: [2026 models-page — Static DEMO data, no CRUD](../gaps-and-issues.md#2026-models-page--static-demo-data-no-crud)
**Also covers**: [2026 model-provider-api — No model or provider API endpoints](../gaps-and-issues.md#2026-model-provider-api--no-model-or-provider-api-endpoints)

**Date**: 2026-06-04

---

## 1. Source: `packages/chat/pages/settings/models.tsx`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/models.tsx`
**Lines**: 92 total

### Full File Analysis

| Lines | Element | Has Handler? | Issue |
|-------|---------|-------------|-------|
| 1–11 | Imports | ❌ | Imports `DEMO_PROVIDER_KEYS` and `DEMO_MODEL_DEFAULTS` from demo-data — no store import, no SDK client, no `useEffect` fetch |
| 13 | `ModelsPage()` | ❌ | No state, no store destructure, no loading/error handling — just a render function |
| 17–19 | Mode indicator `<p>` | N/A | Static text: "Mode: Direct provider keys · Gateway: planned later" — no dynamic state |
| 21–53 | **Provider Keys `<Card>`** | ❌ | Maps `DEMO_PROVIDER_KEYS` (lines 29–51): 3 hardcoded entries (OpenAI, Anthropic, OpenRouter) with status badges (`active`/`inactive`) |
| 29–51 | `DEMO_PROVIDER_KEYS.map()` | ❌ | Each row shows `key.provider`, `key.label`, `key.detail`, `key.status` — all static |
| 41–49 | Status `<Badge>` | N/A | Shows `text-emerald-500` for active, `variant="outline"` for inactive — purely cosmetic, no real status check |
| 55–71 | **Model Defaults `<Card>`** | ❌ | Maps `DEMO_MODEL_DEFAULTS` (lines 61–69): 4 hardcoded roles (Planner, Coding, Reviewer, Summarizer) with static model values |
| 61–69 | `DEMO_MODEL_DEFAULTS.map()` | ❌ | Each row shows `def.role` and `def.value` — no editing, no dropdown, no save |
| 73–83 | **Future Gateway `<Card>`** | N/A | Informational card — "planned: one gateway URL, run-scoped model tokens…" — static text, no action needed |
| 86 | **"Add provider key" `<Button>`** | ❌ **NO `onClick`** | Renders at line 86 with no handler — dead button |
| 87 | **"Save defaults" `<Button>`** | ❌ **NO `onClick`** | Renders at line 87 with variant="outline" — dead button |

### Key Observation

This page is a **pure render-only component**: no `useState`, no `useEffect`, no `useMemo`, no store import, no SDK method. The 92 lines are entirely presentational — every datum comes from the two `DEMO_*` arrays at the top of the file.

---

## 2. Source: `packages/chat/src/lib/demo-data.ts` — The Data Shapes

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/demo-data.ts`

### `DEMO_PROVIDER_KEYS` (lines 188–192)

```typescript
export const DEMO_PROVIDER_KEYS: DemoProviderKey[] = [
  { provider: "OpenAI", label: "production-key", status: "active", detail: "last checked 1h ago" },
  { provider: "Anthropic", label: "team-key", status: "active", detail: "last checked 2h ago" },
  { provider: "OpenRouter", label: "fallback-key", status: "inactive", detail: "not configured" },
];
```

**`DemoProviderKey` type** (lines 181–186):

| Field | Type | Purpose |
|-------|------|---------|
| `provider` | `string` | Provider name (e.g. "OpenAI", "Anthropic") |
| `label` | `string` | User-assigned label for the key |
| `status` | `"active" \| "inactive"` | Whether the key is usable |
| `detail` | `string` | Free-text status detail |

### `DEMO_MODEL_DEFAULTS` (lines 194–199)

```typescript
export const DEMO_MODEL_DEFAULTS = [
  { role: "Planner model", value: "OpenAI / GPT-5.5" },
  { role: "Coding model", value: "OpenAI / GPT-5.5 mini" },
  { role: "Reviewer model", value: "OpenAI / GPT-5.5" },
  { role: "Summarizer model", value: "small fast model" },
];
```

No explicit TypeScript type — inferred as `{ role: string; value: string }[]`.

### Gap Between Demo Types and Real Types

The demo types are UI-only shapes. No corresponding SDK types, control-plane routes, or database schema exist for:
- **Provider key records** — no `provider_key` table, no SDK `ProviderKey` type
- **Model default records** — no `model_default` table, no SDK `ModelDefault` type
- **Provider health status** — no backend probe mechanism

---

## 3. Current Architecture: Provider Key Flow (or Lack Thereof)

### What Exists

| Component | What It Does | Could Reuse? |
|-----------|-------------|--------------|
| `src/lib/secret-repo.ts` | Encrypts/decrypts per-tenant secrets in D1 | ✅ Yes — provider keys are stored as decrypted secrets |
| `src/do/session-do.ts:findProviderKey()` (line ~2491) | Looks up provider key from tenant secrets during spawn | ✅ Yes — reads `secret_versions` by key name |
| `src/lib/model-gateway/types.ts` | Defines `ProviderKeyInput` for gateway registration | ✅ Yes — clean contract |
| `src/lib/model-gateway/bifrost-gateway.ts` | `registerProviderKey()` registers keys with Bifrost | ✅ Yes — BYOK path tested |
| `src/contracts/secret.ts` | `SecretSummary`, `SetSecretBody`, `SecretQuery` | ✅ Partially — lacks provider-specific fields |
| `packages/sdk/src/secrets.ts` | SDK `SecretsResource` (list/set/delete) | ✅ Partially — stores provider keys as generic secrets |

### What's Missing

| Missing Piece | What It Should Do | Priority |
|---------------|-------------------|----------|
| `GET /api/provider-keys` | List configured provider keys with status | P0 |
| `POST /api/provider-keys` | Add/update a provider key | P0 |
| `DELETE /api/provider-keys/:id` | Remove a provider key | P0 |
| `GET /api/provider-keys/:id/check` | Probe a provider key's connectivity | P1 |
| `GET /api/models/defaults` | List role→model mappings | P0 |
| `PUT /api/models/defaults` | Set role→model mappings | P0 |
| `GET /api/models/list` | List available models per provider | P2 |
| SDK `ProviderKeyResource` | Type + methods for provider key CRUD | P0 |
| SDK `ModelDefaultsResource` | Type + methods for model defaults | P0 |
| Zustand store `models-store` | React state management for the page | P0 |
| Database table `provider_key` | Persisted provider key metadata (not the value itself) | P0 |
| Database table `model_default` | Persisted role→model mapping | P0 |

### Design Decision: Provider Keys as First-Class Resources vs. Secrets

**Option A: "Provider keys are secrets"** — Reuse `secret-repo.ts` and the existing `SecretsResource` SDK. Provider keys become a naming convention: `PROVIDER_KEY_OPENAI`, `PROVIDER_KEY_ANTHROPIC`, etc. The models page would filter `GET /api/secrets` by key prefix.

- ✅ Zero new backend infrastructure
- ✅ Existing SDK `secrets.list()`/`set()`/`delete()` handles CRUD
- ✅ Multi-tenant encryption already works
- ❌ No status probe mechanism (secret-repo doesn't check key health)
- ❌ Status badges would be absent in real mode
- ❌ UX: mixing provider keys with general secrets in one API
- ❌ No gateway registration path (secret-repo doesn't call `gateway.registerProviderKey()`)

**Option B: "Provider keys are first-class resources"** — Create dedicated endpoints, SDK resource, DB table, and store.

- ✅ Dedicated provider key management UI
- ✅ Status probe endpoint per key
- ✅ Clean gateway registration on create/update
- ✅ Separation from general secrets (security boundary)
- ❌ More backend work (new routes, new table, new SDK resource)
- ❌ Duplicates some secret-repo encryption logic

**Recommendation**: **Option B** for production, but **Option A as an intermediate step** to get the UI functional quickly. The models page can use the existing `secrets-store` to list/set provider keys as named secrets (`PROVIDER_KEY_OPENAI`, `PROVIDER_KEY_ANTHROPIC`, `PROVIDER_KEY_OPENROUTER`), then migrate to dedicated endpoints later.

---

## 4. Provider Key Management UI Requirements

### 4.1 "Add provider key" Dialog

When the user clicks the "Add provider key" button (models.tsx:86), a dialog/Sheet should open with:

**Form fields**:

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| Provider name | `<Select>` with options | Yes | Picklist: OpenAI, Anthropic, OpenRouter, Google, AWS Bedrock, Azure, Groq, etc. |
| API key label | `<Input>` | Yes | User-friendly name (e.g. "production-key", "ci-key") |
| API key value | `<Input type="password">` | Yes | The raw key — masked, never stored in readable form after save |
| Test on save | `<Checkbox>` | No | If checked, probes the key with a basic API call before saving |

**Submit behavior**:
1. Validate required fields
2. Optionally probe key connectivity (phase 1)
3. Encrypt and store via `POST /api/provider-keys` or `PUT /api/secrets/PROVIDER_KEY_{name}`
4. If gateway BYOK-capable: also register with gateway via `registerProviderKey()`
5. Close dialog, refresh list, show success toast

### 4.2 Provider Key Row — What Each Row Needs

Current row (models.tsx:29–51) shows: provider name, label, detail text, status badge.

**Enhanced row should show**:

| Element | Current | Target Design |
|---------|---------|---------------|
| Provider icon/logo | None | 16×16 colored dot or logo per provider |
| Provider name | `key.provider` | Bold, same as current |
| Key label | `key.label` | Secondary text, same as current |
| Detail text | `key.detail` | "Last checked: N min ago" — dynamic from last health probe |
| Status badge | Static `active`/`inactive` | **Live probe status**: `verified` (green), `unchecked` (gray), `failed` (red) |
| Last verified | None | Timestamp of last connectivity check |
| Actions | None | Row-level: ✏️ Edit, 🔄 Rotate, ❌ Delete, 🔍 Test |

### 4.3 Status Indicators

Each provider key needs a **live health probe mechanism**:

| Status | Badge Color | Meaning | Trigger |
|--------|-------------|---------|---------|
| `verified` | `text-emerald-500` / green | Last probe succeeded | On save, or on-demand "Test" |
| `unchecked` | `text-muted-foreground` / gray | Never probed | Initial state after add |
| `failed` | `text-destructive` / red | Last probe failed | On probe failure |
| `checking` | `text-amber-500` / yellow | Probe in flight | During "Test" button click |

**Probe mechanism**: `POST /api/provider-keys/:id/check` sends a basic API call (e.g. OpenAI: list models, Anthropic: ping `/v1/messages` with `max_tokens=1`). Returns `{ ok: boolean, latency: string, error?: string }`.

### 4.4 "Save defaults" Button

When clicked (models.tsx:87), should save the current role→model mapping to the backend.

**Current state**: Renders 4 static `<span>` elements (`def.role` and `def.value`). No editing UI exists.

**Required changes**:

1. Make model values editable — `<Select>` per role or click-to-edit inline
2. Provider/model picklist options come from `GET /api/models/list` (future) or are manually configured
3. "Save defaults" button calls `PUT /api/models/defaults` with the current selections
4. Loading state, success toast, error handling

**Model defaults UI** (replacing the current static display):

| Role | Current Value | Target Control |
|------|---------------|----------------|
| Planner model | "OpenAI / GPT-5.5" | `<Select>` with search: `{providerShort}/{model}` format |
| Coding model | "OpenAI / GPT-5.5 mini" | Same |
| Reviewer model | "OpenAI / GPT-5.5" | Same |
| Summarizer model | "small fast model" | Same |

The picklist should be built from:
- The user's configured provider keys (verified ones only)
- The provider's available models (can be hardcoded initially, then from `GET /api/models/list`)

---

## 5. Backend Route Design

### 5.1 Provider Key Routes

All routes should be in `src/index.ts` (or migrated to `routes/` as part of Void migration):

| Method | Path | Purpose | Auth | Request Body | Response |
|--------|------|---------|------|-------------|----------|
| `GET` | `/api/provider-keys` | List all provider keys (metadata only, no values) | `requireAuth` + `requireScope("secrets:read")` | — | `{ keys: ProviderKeySummary[] }` |
| `POST` | `/api/provider-keys` | Add a new provider key | `requireAuth` + `requireScope("secrets:write")` | `{ provider, label, value }` | `{ key: ProviderKeySummary }` |
| `PUT` | `/api/provider-keys/:id` | Update a provider key's value or label | `requireAuth` + `requireScope("secrets:write")` | `{ label?, value? }` | `{ key: ProviderKeySummary }` |
| `DELETE` | `/api/provider-keys/:id` | Remove a provider key | `requireAuth` + `requireScope("secrets:delete")` | — | `204` |
| `POST` | `/api/provider-keys/:id/check` | Probe key connectivity | `requireAuth` + `requireScope("secrets:read")` | — | `{ ok: boolean, latency: string, error?: string }` |

### 5.2 ProviderKeySummary Type

```typescript
interface ProviderKeySummary {
  id: string;
  provider: string;       // "OpenAI", "Anthropic", etc.
  label: string;           // User-assigned name
  status: string;          // "verified" | "unchecked" | "failed"
  lastVerifiedAt: string | null;  // ISO timestamp
  createdAt: string;
  updatedAt: string;
  hasGatewayRef: boolean;  // Whether this key is registered with the gateway
  fingerprint?: string;    // First 8 chars of the hashed key (for identification)
}
```

**Important**: The route must **never** return the actual key value. Return a fingerprint (first N chars of SHA-256 hash) only for identification.

### 5.3 Model Default Routes

| Method | Path | Purpose | Auth | Request Body | Response |
|--------|------|---------|------|-------------|----------|
| `GET` | `/api/models/defaults` | List current model defaults | `requireAuth` + `requireScope("secrets:read")` | — | `{ defaults: ModelDefault[] }` |
| `PUT` | `/api/models/defaults` | Set model defaults | `requireAuth` + `requireScope("secrets:write")` | `{ defaults: { role: string, provider: string, model: string }[] }` | `{ defaults: ModelDefault[] }` |

### 5.4 ModelDefault Type

```typescript
interface ModelDefault {
  id: string;
  role: string;       // "planner" | "coding" | "reviewer" | "summarizer"
  provider: string;   // "OpenAI", "Anthropic", etc.
  model: string;      // "gpt-5.5", "claude-4-opus", etc.
  createdAt: string;
  updatedAt: string;
}
```

### 5.5 Database Tables

#### `provider_key` table (in D1 — tenant-specific, not cross-org)

```sql
CREATE TABLE provider_key (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  -- Key value is stored in secret_versions table (reuse existing encryption)
  secret_key TEXT NOT NULL,  -- links to secret_versions.key
  status TEXT DEFAULT 'unchecked',
  last_verified_at TEXT,
  gateway_ref TEXT,          -- gateway-side key id, if registered
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_provider_key_org ON provider_key(organization_id);
```

Or simpler: add a `provider_key` column to the `secret_versions` table or use a `provider_key` metadata flag on `tenant_secret`.

#### `model_default` table (in Postgres — shared across users of an org)

```sql
CREATE TABLE model_default (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id),
  role TEXT NOT NULL,       -- "planner" | "coding" | "reviewer" | "summarizer"
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id, role)
);
```

---

## 6. SDK Design

### 6.1 New SDK Module: `packages/sdk/src/provider-keys.ts`

```typescript
export interface ProviderKeySummary {
  id: string;
  provider: string;
  label: string;
  status: string;
  lastVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  hasGatewayRef: boolean;
  fingerprint?: string;
}

export interface ProviderKeyCheckResult {
  ok: boolean;
  latency: string;
  error?: string;
}

export class ProviderKeysResource {
  constructor(private client: AgentCoordinator) {}

  async list(): Promise<ProviderKeySummary[]> {
    return this.client._call<{ keys: ProviderKeySummary[] }>("/api/provider-keys")
      .then(r => r.keys);
  }

  async create(input: { provider: string; label: string; value: string }): Promise<ProviderKeySummary> {
    return this.client._call<{ key: ProviderKeySummary }>("/api/provider-keys", {
      method: "POST",
      body: JSON.stringify(input),
    }).then(r => r.key);
  }

  async update(id: string, input: { label?: string; value?: string }): Promise<ProviderKeySummary> {
    return this.client._call<{ key: ProviderKeySummary }>(`/api/provider-keys/${id}`, {
      method: "PUT",
      body: JSON.stringify(input),
    }).then(r => r.key);
  }

  async delete(id: string): Promise<boolean> {
    await this.client._call(`/api/provider-keys/${id}`, { method: "DELETE" });
    return true;
  }

  async check(id: string): Promise<ProviderKeyCheckResult> {
    return this.client._call<ProviderKeyCheckResult>(`/api/provider-keys/${id}/check`, {
      method: "POST",
    });
  }
}
```

### 6.2 New SDK Module: `packages/sdk/src/model-defaults.ts`

```typescript
export interface ModelDefault {
  id: string;
  role: string;
  provider: string;
  model: string;
  createdAt: string;
  updatedAt: string;
}

export class ModelDefaultsResource {
  constructor(private client: AgentCoordinator) {}

  async list(): Promise<ModelDefault[]> {
    return this.client._call<{ defaults: ModelDefault[] }>("/api/models/defaults")
      .then(r => r.defaults);
  }

  async update(defaults: { role: string; provider: string; model: string }[]): Promise<ModelDefault[]> {
    return this.client._call<{ defaults: ModelDefault[] }>("/api/models/defaults", {
      method: "PUT",
      body: JSON.stringify({ defaults }),
    }).then(r => r.defaults);
  }
}
```

### 6.3 Wire into `AgentCoordinator` client (in `packages/sdk/src/client.ts`)

Add:
```typescript
readonly providerKeys: ProviderKeysResource;
readonly modelDefaults: ModelDefaultsResource;

// In constructor:
this.providerKeys = new ProviderKeysResource(this);
this.modelDefaults = new ModelDefaultsResource(this);
```

---

## 7. Zustand Store Design

### New Store: `packages/chat/src/store/models-store.ts`

```typescript
export interface ModelsStoreState {
  providerKeys: ProviderKeySummary[];
  modelDefaults: ModelDefault[];
  loading: boolean;
  error: string | null;
  fetchProviderKeys: () => Promise<void>;
  addProviderKey: (input: { provider: string; label: string; value: string }) => Promise<void>;
  updateProviderKey: (id: string, input: { label?: string; value?: string }) => Promise<void>;
  deleteProviderKey: (id: string) => Promise<boolean>;
  checkProviderKey: (id: string) => Promise<ProviderKeyCheckResult>;
  fetchModelDefaults: () => Promise<void>;
  saveModelDefaults: (defaults: { role: string; provider: string; model: string }[]) => Promise<void>;
}
```

**Pattern**: Follow `secrets-store.ts` exactly:
- `isRealMode()` guard — mock mode uses `DEMO_PROVIDER_KEYS`/`DEMO_MODEL_DEFAULTS`
- `getSdkClient()` — creates `AgentCoordinator` client from env vars
- `persist` middleware with Zustand
- Loading/error states for every async action

---

## 8. Implementation Plan — Step by Step

### Phase 0: Prerequisites — Assess Key Storage Strategy

**Who**: Backend dev
**Files**: `src/index.ts`, `src/lib/secret-repo.ts`, `src/contracts/secret.ts`
**Effort**: Small (~1 hour analysis)

**Decision needed**: Are provider keys stored as:
- **(A)** Named secrets (`PROVIDER_KEY_OPENAI`) in the existing `secret_versions` table
- **(B)** Records in a new `provider_key` table with a `secret_key` reference to `secret_versions`

**Recommendation**: Start with **Option A** for speed (reuse everything), migrate to **Option B** when provider-probe and gateway-registration features are needed.

### Phase 1: Create Backend Routes — Provider Keys (Option A — Minimal)

**Who**: Backend dev
**Files**: `src/index.ts`
**Effort**: Small (~80 lines)

If using Option A (provider keys as named secrets), the frontend can already:
- **List**: `GET /api/secrets` with scope filter — the frontend filters for keys starting with `PROVIDER_KEY_`
- **Create**: `PUT /api/secrets/PROVIDER_KEY_{provider}` — name collision: provider encodes in the key name
- **Delete**: `DELETE /api/secrets/PROVIDER_KEY_{provider}` — removes the key
- **These all already exist** (`src/index.ts:1485-1750`)

The only new endpoint needed for Option A is `POST /api/provider-keys/:id/check` (probe). If Option B is chosen (preferred), all 5 routes must be created.

### Phase 1b (Preferred): Create Backend Routes — Provider Keys (Option B)

**Who**: Backend dev
**Files**: `src/index.ts` (or `routes/api/provider-keys/` if Void-migrated), `src/db/pg/app-schema.ts` (if using PG) or D1 schema
**Effort**: Medium (~250 lines across routes + schema)

**Step 1**: Define `provider_key` table schema:
- In `src/db/pg/app-schema.ts` (if Postgres-per-tenant)
- OR as a new D1 table (if tenant-scoped D1)

**Step 2**: Create route group `src/lib/provider-key-repo.ts`:
```typescript
export async function listProviderKeys(ctx: AppContext): Promise<ProviderKeySummary[]>
export async function createProviderKey(ctx: AppContext, input: { provider: string; label: string; value: string }): Promise<ProviderKeySummary>
export async function updateProviderKey(ctx: AppContext, id: string, input: { label?: string; value?: string }): Promise<ProviderKeySummary>
export async function deleteProviderKey(ctx: AppContext, id: string): Promise<boolean>
export async function checkProviderKey(ctx: AppContext, id: string): Promise<ProviderKeyCheckResult>
```

**Step 3**: Register Hono routes in `src/index.ts` (or `routes/api/provider-keys/index.ts` for Void):
- `GET /api/provider-keys`
- `POST /api/provider-keys`
- `PUT /api/provider-keys/:id`
- `DELETE /api/provider-keys/:id`
- `POST /api/provider-keys/:id/check`

**Step 4**: Implement the **probe endpoint** (`/api/provider-keys/:id/check`):
- Decrypt the key value (reuse `secret-repo.ts`'s decrypt function)
- Make a lightweight API call:
  - OpenAI: `GET https://api.openai.com/v1/models` with key → 200 → verified
  - Anthropic: `POST https://api.anthropic.com/v1/messages` with `{ max_tokens: 1, messages: [{ role: "user", content: "ping" }] }` → 200 → verified
  - OpenRouter: `GET https://openrouter.ai/api/v1/auth/key` → 200 → verified
- Record result: `last_verified_at`, `status = "verified" | "failed"`
- Return `{ ok: boolean, latency: string, error?: string }`

### Phase 2: Create Backend Routes — Model Defaults

**Who**: Backend dev
**Files**: `src/index.ts` (or `routes/api/models/defaults.ts`), `src/db/pg/app-schema.ts`
**Effort**: Medium (~150 lines)

**Step 1**: Define `model_default` table schema in `src/db/pg/app-schema.ts`:
```typescript
export const modelDefault = pgTable("model_default", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id),
  role: text("role").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  orgRoleUidx: uniqueIndex("model_default_org_role_uidx").on(t.organizationId, t.role),
}));
```

**Step 2**: Create `src/lib/model-default-repo.ts`:
```typescript
export async function listDefaults(ctx: AppContext): Promise<ModelDefault[]>
export async function setDefaults(ctx: AppContext, defaults: { role: string; provider: string; model: string }[]): Promise<ModelDefault[]>
```

**Step 3**: Register Hono routes:
- `GET /api/models/defaults`
- `PUT /api/models/defaults`

### Phase 3: Create SDK Modules

**Who**: SDK dev
**Files**:
- `packages/sdk/src/provider-keys.ts` (new)
- `packages/sdk/src/model-defaults.ts` (new)
- `packages/sdk/src/client.ts` (wire into AgentCoordinator)
- `packages/sdk/src/index.ts` (re-export if needed)
- `packages/sdk/src/types.ts` (re-export)

**Effort**: Small (~100 lines across files)

### Phase 4: Create Zustand Store

**Who**: UI dev
**Files**: `packages/chat/src/store/models-store.ts` (new)
**Effort**: Small (~100 lines)

Follow the exact pattern of `secrets-store.ts`:
- `subscribeWithSelector` + `persist` middleware
- `isRealMode()` guard
- `getSdkClient()` helper
- `fetchProviderKeys()`, `addProviderKey()`, `updateProviderKey()`, `deleteProviderKey()`, `checkProviderKey()`
- `fetchModelDefaults()`, `saveModelDefaults()`
- Loading/error states
- Mock fallback: return `DEMO_PROVIDER_KEYS` and `DEMO_MODEL_DEFAULTS`

### Phase 5: Rewrite Models Page

**Who**: UI dev
**Files**: `packages/chat/pages/settings/models.tsx`
**Effort**: Large (~200 lines changed/added)

**Step 5a**: Import store and add state:
```typescript
import { useModelsStore } from "@/store/models-store";
import { useEffect, useState } from "react";

export default function ModelsPage() {
  const { providerKeys, modelDefaults, fetchProviderKeys, fetchModelDefaults, loading } = useModelsStore();
  const [showAddKey, setShowAddKey] = useState(false);
  const [editingRole, setEditingRole] = useState<string | null>(null);

  useEffect(() => {
    fetchProviderKeys();
    fetchModelDefaults();
  }, [fetchProviderKeys, fetchModelDefaults]);
  // ...
}
```

**Step 5b**: Replace `DEMO_PROVIDER_KEYS.map()` with store-driven rendering:
- Show loading spinner when `loading && providerKeys.length === 0`
- Each row: provider name, label, dynamic status badge, last-verified time
- Row actions: Edit, Delete, Test (icon buttons on hover)
- Empty state: "No provider keys configured. Add one to get started."

**Step 5c**: Build "Add provider key" Sheet:
- Sheet component with form
- Provider select (options from hardcoded list initially)
- Key label input
- Key value input (password masked)
- "Test on save" checkbox
- On submit: call `addProviderKey()`, close sheet, show toast

**Step 5d**: Make model defaults editable:
- Each `def.role` row: change `<span>` to clickable `<div>` that turns into a `<Select>` when clicked
- Provider picklist: derived from `providerKeys` (verified ones only)
- Model picklist: hardcoded per provider initially (e.g., OpenAI → ["gpt-5.5", "gpt-5.5-mini", "o3-mini"])
- "Save defaults" button: collects all current selections, calls `saveModelDefaults()`

**Step 5e**: Add inline key check:
- "Test" button per row calls `checkProviderKey(id)`
- Shows result: green checkmark + latency, or red X + error message
- Updates the row's status badge

### Phase 6: Delete/Edit Provider Key

**Who**: UI dev
**Files**: `packages/chat/pages/settings/models.tsx`
**Effort**: Small (~40 lines)

**Delete flow**:
1. Row shows a delete icon button (trash icon)
2. Clicking opens confirmation AlertDialog
3. Confirm calls `deleteProviderKey(id)`
4. Store removes from local array
5. Success toast

**Edit flow**:
1. Row shows an edit icon button (pencil icon)
2. Opens a Sheet pre-populated with current label and provider
3. User can change label and/or key value
4. Submit calls `updateProviderKey(id, { label?, value? })`
5. Sheet closes, list refreshes

### Phase 7: Gateway Registration (Future, BYOK Only)

**Who**: Backend dev
**Files**: `src/index.ts`, `src/lib/provider-key-repo.ts`, `src/lib/model-gateway/select.ts`
**Effort**: Medium (~60 lines)

When the active gateway has `capabilities.byok === true` (Bifrost):
1. On `POST /api/provider-keys`: after storing, call `gateway.registerProviderKey(input)` to register with the gateway
2. Store the returned gateway ref in the `provider_key.gateway_ref` column
3. On `DELETE /api/provider-keys`: if `gateway_ref` exists, call `gateway.registerProviderKey()` is unsupported by LiteLLM, so gate this behind `gw.capabilities.byok`
4. On `POST /api/provider-keys/:id/check`: optionally also verify the gateway has the key registered

---

## 9. Deferred / Future Work

| Feature | Reason Deferred | Depends On |
|---------|----------------|------------|
| **Provider key health probes** | `POST /api/provider-keys/:id/check` — probes need a lightweight, standardized check per provider. Doable but adds scope. | Phase 1b (Option B only) |
| **Model picklist from backend** | `GET /api/models/list` — needs a discovery mechanism per provider. Can hardcode initially. | Separate route |
| **Gateway registration** | Only meaningful when Bifrost is the active gateway. LiteLLM doesn't support BYOK. | Phase 7 |
| **Key fingerprint** | Showing first 8 chars of hashed key for identification. Non-essential. | Future |
| **Usage-by-provider-key** | No backend tracking exists. | Future |
| **Provider rate-limit settings** | Per-key concurrency/buffer settings for gateway. | Future |

---

## 10. File Inventory for This Change

| File | Phase | Change Description |
|------|-------|-------------------|
| `src/db/pg/app-schema.ts` | 1b, 2 | Add `model_default` and/or `provider_key` table schemas |
| `src/lib/provider-key-repo.ts` | 1b | New module: provider key CRUD + probe logic |
| `src/lib/model-default-repo.ts` | 2 | New module: model defaults CRUD |
| `src/index.ts` | 1b, 2 | Register 5+ new Hono routes |
| `src/contracts/secret.ts` | 1 | Add `ProviderKeySummary` and related types |
| `packages/sdk/src/provider-keys.ts` | 3 | New SDK resource class |
| `packages/sdk/src/model-defaults.ts` | 3 | New SDK resource class |
| `packages/sdk/src/client.ts` | 3 | Wire new resources into AgentCoordinator |
| `packages/sdk/src/types.ts` | 3 | Re-export new types |
| `packages/chat/src/store/models-store.ts` | 4 | New Zustand store |
| `packages/chat/pages/settings/models.tsx` | 5 | Rewrite to use store, add CRUD UI |
| `packages/chat/src/lib/demo-data.ts` | 5 | Keep DEMO_* arrays for mock mode fallback |

---

## 11. Verification Checklist

- [ ] Backend: `GET /api/provider-keys` returns 200 with key summaries (no values)
- [ ] Backend: `POST /api/provider-keys` creates key, returns summary, encrypts value
- [ ] Backend: `PUT /api/provider-keys/:id` updates label and/or value
- [ ] Backend: `DELETE /api/provider-keys/:id` removes key, returns 204
- [ ] Backend: `POST /api/provider-keys/:id/check` probes key, returns status
- [ ] Backend: `GET /api/models/defaults` returns current role→model mappings
- [ ] Backend: `PUT /api/models/defaults` persists role→model mappings
- [ ] SDK: All 5 provider key methods work end-to-end
- [ ] SDK: Both model default methods work end-to-end
- [ ] Store: fetchProviderKeys populates providerKeys in mock and real modes
- [ ] Store: fetchModelDefaults populates modelDefaults in mock and real modes
- [ ] Store: addProviderKey calls API and upserts result
- [ ] Store: deleteProviderKey calls API and removes from local array
- [ ] Store: saveModelDefaults calls API and updates local array
- [ ] UI: "Add provider key" button opens a Sheet with form
- [ ] UI: Provider key rows show live status badges
- [ ] UI: "Test" button per row calls check and shows result
- [ ] UI: Edit button opens pre-populated Sheet
- [ ] UI: Delete button shows confirmation dialog
- [ ] UI: Model default rows are editable (click-to-select)
- [ ] UI: "Save defaults" button persists changes
- [ ] UI: Loading state shown on initial fetch
- [ ] UI: Error state shown on API failure
- [ ] UI: Mock mode still shows DEMO_PROVIDER_KEYS and DEMO_MODEL_DEFAULTS
- [ ] Mock mode: "Add provider key" and "Save defaults" work as local-only (no API)
- [ ] All routes respect multi-tenant isolation (scoped to `organizationId`)
