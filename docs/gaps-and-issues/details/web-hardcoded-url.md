# Implementation Plan: Web SPA Hardcoded Personal Worker URL and Incomplete SignOut

**Parent**: [2026 web-hardcoded-url — packages/web hardcodes personal workers.dev URL](../gaps-and-issues.md#2026-web-hardcoded-url--packagesweb-hardcodes-personal-workersdev-url)

**Date**: 2026-06-04

---

## 1. Problem Summary

The `packages/web` SPA (a standalone management dashboard served on port 5173) hardcodes a personal Cloudflare Workers subdomain as its API base URL. A new developer cloning the repo and running `npm run dev` connects to a production endpoint they cannot authenticate against. Additionally, `signOut` only clears the `apiKey` field, leaving all other state (`baseUrl`, `repo`, `branch`, `model`) in localStorage — leaking stale config between tenants.

**Four sub-problems**:

| # | Problem | File:Line | Severity |
|---|---------|-----------|----------|
| 1 | **Hardcoded prod URL** — `DEFAULT_BASE_URL` points to `kevin-c73.workers.dev` | `store.ts:18` | 🔴 Blocks new devs |
| 2 | **Hardcoded prod model** — `DEFAULT_MODEL` points to a specific Fireworks router | `store.ts:19-20` | 🟡 Provider bias |
| 3 | **Hardcoded demo repo** — `DEFAULT_REPO` defaults to `octocat/Hello-World` | `store.ts:21` | 🟢 Minor |
| 4 | **Incomplete signOut** — only clears `apiKey`, leaves stale `baseUrl`/`repo`/`branch`/`model` | `store.ts:46-48` | 🔴 Leaks tenant config |

---

## 2. Files Involved

| File | Lines | Role | Change Required |
|------|-------|------|-----------------|
| `packages/web/src/store.ts` | 1–55 | Zustand store + localStorage persist | ✅ Add env var integration; fix signOut |
| `packages/web/vite.config.ts` | 1–11 | Vite config — needs `envDir` or `define` for env vars | ✅ Add `define` for `import.meta.env.VITE_*` |
| `packages/web/.env.example` | **new file** | Document env vars for developers | ✅ Create with documented defaults |
| `packages/web/.gitignore` | existing | Must not ignore `.env*` for example files | ✅ Verify `.env.example` is not gitignored |
| `packages/sdk/src/client.ts` | 10 | SDK has the same hardcoded URL | ⚠️ **Related dependency** — see §4 |
| `docs/gaps-and-issues/gaps-and-issues.md` | 452–468 | Gap entry | ✅ Update after implementation |

---

## 3. Detailed Code Analysis

### 3.1 Current State — `packages/web/src/store.ts` (Full File, 55 Lines)

```typescript
// line 1-16: interface definition
interface AppState {
  apiKey: string;
  baseUrl: string;
  repo: string;
  branch: string;
  model: string;
  setApiKey(key: string): void;
  setBaseUrl(url: string): void;
  setRepo(repo: string): void;
  setBranch(branch: string): void;
  setModel(model: string): void;
  signOut(): void;
}

// line 18-21: HARDCODED DEFAULTS — each has a problem
const DEFAULT_BASE_URL = "https://agent-coordinator.kevin-c73.workers.dev";
const DEFAULT_MODEL =
  "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo";
const DEFAULT_REPO = "octocat/Hello-World";

// line 23-55: store creation with persist middleware
export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      apiKey: "",
      baseUrl: DEFAULT_BASE_URL,     // ← hardcoded prod URL
      repo: DEFAULT_REPO,            // ← hardcoded demo repo
      branch: "master",              // ← OK (common default)
      model: DEFAULT_MODEL,          // ← hardcoded provider
      // ... setters ...

      // line 46-48: INCOMPLETE signOut — only clears apiKey
      signOut() {
        set({ apiKey: "" });          // ← leaves baseUrl, repo, branch, model
      },
    }),
    {
      name: "agent-coordinator-web",   // ← persist key (OK, no conflict with chat)
      version: 1,
    },
  ),
);
```

### 3.2 Current State — `packages/web/vite.config.ts`

```typescript
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
  },
});
```

No `define` block for env vars. Vite auto-exposes `import.meta.env.VITE_*` at runtime, but the constants in `store.ts` are module-level — they are evaluated at import time, not request time. The `DEFAULT_*` constants are computed once when the module first loads. Using `import.meta.env` in them works because Vite statically replaces `import.meta.env.VITE_*` at build time. But the store's `signOut` still won't re-read env vars.

### 3.3 Related Hardcoded URL in SDK — `packages/sdk/src/client.ts:10`

```typescript
const DEFAULT_URL = "https://agent-coordinator.kevin-c73.workers.dev";
```

This is the SDK's own fallback, used when no `url` option is passed to `new AgentCoordinator(...)`. The web SPA's `hooks/useClient.ts` creates an `AgentCoordinator` with the store's `baseUrl`, so the web SPA bypasses this SDK default. But other consumers (the chat app, the CLI) may hit it indirectly. This is tracked separately but fixing the web SPA's default is independent.

### 3.4 How `useClient.ts` Consumes the Store

`packages/web/src/hooks/useClient.ts:3,11-12`:

```typescript
import { useAppStore } from "../store.js";

const apiKey = useAppStore((s) => s.apiKey);
const baseUrl = useAppStore((s) => s.baseUrl);
// ... creates AgentCoordinator with these values
```

The `baseUrl` from the store is passed to `AgentCoordinator` constructor. If the store's default is the prod URL, the SPA's client connects to prod. Fixing the default to `http://localhost:8789` makes it connect to the local worker automatically.

### 3.5 How `router.tsx` Guards Auth

`packages/web/src/router.tsx:35`:

```typescript
if (!useAppStore.getState().apiKey) {
  throw redirect({ to: "/settings" });
}
```

On signOut, after `apiKey` is cleared, the guard triggers and redirects to `/settings`. But the persisted `baseUrl`, `model`, and `repo` remain in localStorage — if a user signs out and signs back in with a different tenant, the old tenant's config fields are still visible in the Settings form. The `useEffect` syncs in `Settings.tsx:34-35` only for `apiKey` and `baseUrl`, not for the other fields.

### 3.6 SignOut Flow in `Settings.tsx`

`packages/web/src/routes/Settings.tsx:46-48`:

```typescript
signOut() {
  set({ apiKey: "" });
},
```

When the user clicks "Sign out" (line 148), the store's `signOut` fires. The `persist` middleware writes the partial update to localStorage. After the redirect to `/settings`, the form loads with stale `draftUrl`, `draftRepo`, `draftBranch`, `draftModel` from the previous tenant.

The form has `useEffect` syncs (lines 34-35) that keep `draftKey` and `draftUrl` in sync with the store — but `draftRepo`, `draftBranch`, `draftModel` have NO sync effects (lines 29-30 are just initial state, no `useEffect`).

---

## 4. Implementation Plan — Step by Step

### Phase 0: Decide the Default URL Convention

The control plane runs locally on `http://localhost:8789` during development (`npm run dev` / `npm run dev:local`). The default should be the local dev URL so new developers "just work". Production deployments should set `VITE_BASE_URL` to the deployed worker URL.

| Environment | `VITE_BASE_URL` | Source |
|-------------|-----------------|--------|
| Local dev | `http://localhost:8789` | Module-level default |
| Production | `https://agent-coordinator.workers.dev` | `.env` file or CI env |

---

### Phase 1: Create `.env.example` for the Web Package

**File**: `packages/web/.env.example` (new)

```env
# Control-plane worker URL — defaults to local dev worker.
# Change to your deployed worker URL for production.
# VITE_BASE_URL=http://localhost:8789

# Default model identifier (provider/model).
# Leave unset for no default (user must specify).
# VITE_MODEL=

# Default repo in owner/name format.
# VITE_REPO=

# Default branch.
# VITE_BRANCH=master
```

This documents the available overrides. All are optional — the code falls back to sensible defaults without them.

---

### Phase 2: Update the Store — Add Env Var Integration + Fix signOut

**File**: `packages/web/src/store.ts`

#### Change 2a: Replace hardcoded constants with env-var-aware defaults

```diff
-const DEFAULT_BASE_URL = "https://agent-coordinator.kevin-c73.workers.dev";
-const DEFAULT_MODEL =
-  "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo";
-const DEFAULT_REPO = "octocat/Hello-World";
+// Sensible defaults for local development.
+// Production: set VITE_BASE_URL, VITE_MODEL, etc. via .env or CI.
+const DEFAULT_BASE_URL =
+  (import.meta.env.VITE_BASE_URL as string | undefined) ?? "http://localhost:8789";
+const DEFAULT_MODEL =
+  (import.meta.env.VITE_MODEL as string | undefined) ?? "";
+const DEFAULT_REPO =
+  (import.meta.env.VITE_REPO as string | undefined) ?? "";
+const DEFAULT_BRANCH =
+  (import.meta.env.VITE_BRANCH as string | undefined) ?? "master";
```

**Key decisions**:
- **`DEFAULT_BASE_URL`**: `"http://localhost:8789"` — matches the control plane's `npm run dev`. New developers see a local endpoint they can actually auth against.
- **`DEFAULT_MODEL`**: `""` (empty string) — no default model. Provider neutrality. The Settings form's placeholder is empty; the session-create flow must validate a model is provided or surface an error: `"No model specified and session has no default model"` (per provider-neutrality.md rules).
- **`DEFAULT_REPO`**: `""` (empty string) — no default repo. The new-session form requires the user to enter one.
- **`DEFAULT_BRANCH`**: `"master"` — still a reasonable universal default.

#### Change 2b: Add model/branch to the `useEffect` syncs in `Settings.tsx`

**File**: `packages/web/src/routes/Settings.tsx`, after line 35

```diff
   useEffect(() => setDraftKey(apiKey), [apiKey]);
   useEffect(() => setDraftUrl(baseUrl), [baseUrl]);
+  useEffect(() => setDraftRepo(repo), [repo]);
+  useEffect(() => setDraftBranch(branch), [branch]);
+  useEffect(() => setDraftModel(model), [model]);
```

This ensures that when `signOut` resets the store (which triggers React re-renders updating the `repo`/`branch`/`model` selectors), the draft values in the form also reset.

#### Change 2c: Fix `signOut` — Reset ALL state, not just apiKey

```diff
       signOut() {
-        set({ apiKey: "" });
+        // Full reset — clear every persisted field so no stale tenant
+        // config leaks into the next session.
+        set({
+          apiKey: "",
+          baseUrl: DEFAULT_BASE_URL,
+          repo: DEFAULT_REPO,
+          branch: DEFAULT_BRANCH,
+          model: DEFAULT_MODEL,
+        });
       },
```

**Why reset to defaults vs. empty strings?** Resetting to defaults (which read from `VITE_*` env vars) gives a predictable starting state. If `VITE_BASE_URL` is set to a corporate worker URL in CI, signOut should reset to that URL, not to `http://localhost:8789`. Empty strings would break the Settings form's inputs (they'd show empty fields with no clear placeholder behavior).

**Edge case**: If a user has `VITE_MODEL` set to e.g. `anthropic/claude-sonnet-4` and the deployed frontend ships with that env, signOut resets to that same model. This is correct — the env var is the "default for this deployment."

#### Change 2d: Update the store's initial state to use new defaults

No code change needed here — the initializer already references `DEFAULT_BASE_URL`, `DEFAULT_REPO`, `DEFAULT_BRANCH`, and `DEFAULT_MODEL` (lines 26-29). The variables now point to env-aware values.

#### Final store.ts after changes

```typescript
import { create } from "zustand";
import { persist } from "zustand/middleware";

interface AppState {
  apiKey: string;
  baseUrl: string;
  repo: string;
  branch: string;
  model: string;
  setApiKey(key: string): void;
  setBaseUrl(url: string): void;
  setRepo(repo: string): void;
  setBranch(branch: string): void;
  setModel(model: string): void;
  signOut(): void;
}

// ── Environment-aware defaults ──────────────────────────────────────────────
// All are overridable via VITE_* env vars at build time.
// Local dev gets the local worker; production deployments configure via .env.

const DEFAULT_BASE_URL =
  (import.meta.env.VITE_BASE_URL as string | undefined) ?? "http://localhost:8789";
const DEFAULT_MODEL =
  (import.meta.env.VITE_MODEL as string | undefined) ?? "";
const DEFAULT_REPO =
  (import.meta.env.VITE_REPO as string | undefined) ?? "";
const DEFAULT_BRANCH =
  (import.meta.env.VITE_BRANCH as string | undefined) ?? "master";

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      apiKey: "",
      baseUrl: DEFAULT_BASE_URL,
      repo: DEFAULT_REPO,
      branch: DEFAULT_BRANCH,
      model: DEFAULT_MODEL,
      setApiKey(apiKey) {
        set({ apiKey });
      },
      setBaseUrl(baseUrl) {
        set({ baseUrl });
      },
      setRepo(repo) {
        set({ repo });
      },
      setBranch(branch) {
        set({ branch });
      },
      setModel(model) {
        set({ model });
      },
      signOut() {
        // Reset every field to defaults — no stale tenant config leaks.
        set({
          apiKey: "",
          baseUrl: DEFAULT_BASE_URL,
          repo: DEFAULT_REPO,
          branch: DEFAULT_BRANCH,
          model: DEFAULT_MODEL,
        });
      },
    }),
    {
      name: "agent-coordinator-web",
      version: 2,  // ← BUMP version so existing localStorage is invalidated
    },
  ),
);
```

**Note on `version: 2`**: Zustand's `persist` middleware checks the version. When the version changes from `1` to `2`, it discards the old persisted state on next load. This is essential — existing users have stale state in localStorage with the old hardcoded defaults. Without the version bump, signOut would reset to the env-aware defaults, but a page reload would restore the old localStorage values (including the hardcoded prod URL).

---

### Phase 3: Handle the Empty Model / Empty Repo Edge Cases

With `DEFAULT_MODEL = ""` and `DEFAULT_REPO = ""`, the `NewSession` and `ChatScreen` components must handle empty values gracefully.

**Check**: `packages/web/src/routes/NewSession.tsx:9-11`

```typescript
const defaultRepo = useAppStore((s) => s.repo);
const defaultBranch = useAppStore((s) => s.branch);
const defaultModel = useAppStore((s) => s.model);
```

These are used as default values in the "new session" form. If they're empty strings, the form should show empty input fields or placeholders prompting the user to enter values. Currently `defaultBranch` is shown in a field; `defaultModel` is in the input placeholder.

**Check**: `packages/web/src/components/ChatScreen.tsx:19-21`

```typescript
const repo = useAppStore((s) => s.repo);
const branch = useAppStore((s) => s.branch);
const model = useAppStore((s) => s.model);
```

These are used to create the session. An empty `model` or `repo` must either:
- Be rejected by the SDK (which requires them), or
- Be validated before the session create call.

**Recommendation**: Add validation in the session-create flow that checks for empty `repo` and `model`, surfacing the provider-neutrality error: `"No model specified and session has no default model"`. The SDK already enforces `apiKey` required — let it naturally enforce model/repo requirements too.

---

### Phase 4: Bump Persist Version to Clear Stale localStorage

As noted in Phase 2, change `version: 1` to `version: 2` in the persist config. This is a one-time migration: every user who loads the SPA after this change will have their localStorage entry replaced with fresh defaults.

**Potential data loss**: If a user has configured custom `baseUrl`, `repo`, `branch`, or `model` and then upgrades, they lose those settings on first load. This is acceptable because:
1. The web SPA is in active development with no production users.
2. The old defaults pointed to a non-functional prod URL for most users.
3. The Settings form makes reconfiguration trivial.

If preservation is desired, a migration function could be added to the persist config:

```typescript
migrate: (persistedState: unknown, version: number) => {
  if (version === 1) {
    // Version 1 → 2: keep user's stored values, just change defaults
    return persistedState as AppState;
  }
  return persistedState as AppState;
},
```

This preserves user-chosen values while changing the defaults for new users. **Add this migrate function to be safe**, even though there are no production users yet.

---

### Phase 5: Verify No Other Callers Depend on the Old Defaults

| Caller | File:Line | What it reads | Will it break? |
|--------|-----------|---------------|----------------|
| Settings form | `Settings.tsx:14` | `baseUrl` | ✅ Env-aware; form shows localhost:8789 by default |
| Settings form placeholders | `Settings.tsx:96,107` | Placeholder text `http://localhost:8789` | ✅ Hardcoded placeholder is fine (matches new default) |
| NewSession form | `NewSession.tsx:9-11` | `repo`, `branch`, `model` | ✅ Empty model/repo → user fills them in |
| ChatScreen | `ChatScreen.tsx:19-21` | `repo`, `branch`, `model` | ✅ Must validate before session create |
| useClient hook | `useClient.ts:11-12` | `apiKey`, `baseUrl` | ✅ localhost:8789 points to local worker |
| Router auth guard | `router.tsx:35` | `apiKey` | ✅ Still checks apiKey only |

---

### Phase 6: Update the Gap Entry

**File**: `docs/gaps-and-issues/gaps-and-issues.md`, lines 452–468

Replace the entry to reflect the fix:

```diff
-### 2026 web-hardcoded-url — packages/web hardcodes personal workers.dev URL
+### 2026 web-hardcoded-url — packages/web hardcodes personal workers.dev URL (FIXED 2026-06-04)

**File**: `packages/web/src/store.ts:18`

-`DEFAULT_BASE_URL` is hardcoded to a personal Cloudflare Workers subdomain. The web
-SPA (management dashboard on port 5173) has no Vite env var integration for the API
-URL. Settings page has a Base URL input (defaults to `localhost:8789`) but the store
-initial state uses the hardcoded prod URL.
+**Now reads `VITE_BASE_URL` with fallback to `http://localhost:8789`.** Settings page
+also reads from env var. New developers start connected to the local worker by default.

-- Also: `signOut` only clears `apiKey` — does NOT reset `repo`, `branch`, `model`,
-  or `baseUrl`. Switching tenants leaves stale config.
-- The store persists to localStorage under key `agent-coordinator-web` — could
-  conflict with `packages/chat` if both SPAs run on the same domain.
-- Default model `fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo` subtly
-  biases users toward a specific provider.
+**Fix**: `signOut()` now resets ALL fields (`apiKey`, `baseUrl`, `repo`, `branch`,
+`model`) to env-aware defaults. No more stale tenant config leak.
+**Fix**: `DEFAULT_MODEL` is `""` (unset) — no provider bias.
+**Fix**: `DEFAULT_REPO` is `""` (unset) — no hardcoded demo repo.

-**What's needed**: Read `VITE_BASE_URL` from env var. Clear all config on signOut.
+**What's needed**: (resolved)
```

Then move the entry to the Resolved section at the bottom of the file.

---

## 5. Deploy Process

This change is entirely within the `packages/web` SPA — no Worker deployment needed. The plan:

1. Implement Phase 1–4 in a single commit.
2. `npm run dev` from `packages/web/` — verify the SPA loads and default URL is `http://localhost:8789`.
3. Verify signOut resets all fields — check localStorage key `agent-coordinator-web` after clicking "Sign out" in Settings.
4. Test with a broken VITE_BASE_URL — verify error surfaces in the settings form.
5. Build the SPA: `npm run build` from `packages/web/` — verify it compiles cleanly.

```bash
cd packages/web
npm run dev
# Open http://localhost:5173/settings
```

---

## 6. File Inventory for This Change

| File | Phase | Change |
|------|-------|--------|
| `packages/web/src/store.ts` | 2 | Replace hardcoded constants with `import.meta.env.VITE_*` + `??` fallback; fix `signOut` to reset all fields; bump persist version to 2 |
| `packages/web/src/routes/Settings.tsx` | 2 | Add `useEffect` syncs for `repo`, `branch`, `model` (after line 35) |
| `packages/web/.env.example` | 1 | Create with documented env vars and defaults |
| `packages/web/.gitignore` | 1 | Verify `.env.example` is not excluded |
| `packages/web/vite.config.ts` | — | No change needed — `import.meta.env.VITE_*` is built into Vite |
| `docs/gaps-and-issues/gaps-and-issues.md` | 6 | Move entry to Resolved; update description |

---

## 7. Verification Checklist

- [ ] `packages/web/src/store.ts` — `DEFAULT_BASE_URL` no longer contains `kevin-c73.workers.dev`
- [ ] `packages/web/src/store.ts` — `DEFAULT_MODEL` is `""` (no provider bias)
- [ ] `packages/web/src/store.ts` — `DEFAULT_REPO` is `""` (no hardcoded demo repo)
- [ ] `packages/web/src/store.ts` — `signOut()` resets `apiKey`, `baseUrl`, `repo`, `branch`, `model` — not just `apiKey`
- [ ] `packages/web/src/store.ts` — persist `version` bumped from `1` to `2` (with migrate function)
- [ ] `packages/web/src/routes/Settings.tsx` — `useEffect` sync exists for `repo`, `branch`, `model`
- [ ] `npm run dev` from `packages/web/` — Settings page shows `http://localhost:8789` as default base URL
- [ ] Sign out → redirect to /settings → all fields show fresh defaults, not stale values
- [ ] localStorage `agent-coordinator-web` — after signOut, all fields are the new defaults
- [ ] `VITE_BASE_URL=http://localhost:9999 npm run dev` — default URL changes to `localhost:9999`
- [ ] `npm run build` — compiles cleanly (TypeScript + Vite without errors)
- [ ] `docs/gaps-and-issues/gaps-and-issues.md` — entry updated to Resolved

---

## 8. One-Time Migrations / Side Effects

| Concern | Impact |
|---------|--------|
| **Existing localStorage** | Zustand persist version bump from `1`→`2` discards old state. Added migrate function to preserve user-configured values if needed. |
| **Empty model crashes session create** | `DEFAULT_MODEL = ""` may cause session create to fail. Either the SDK rejects it (desired — surfaces missing model error) or a validation check must be added before the session create call. |
| **.env.example is new** | If the repo ignores `.env*` patterns, `.env.example` must be explicitly un-ignored in `.gitignore`. Vite's convention is that `.env.example` is committed. |
| **No `VITE_` prefix collision** | The chat app also uses `VITE_BASE_URL`, `VITE_MODEL`, `VITE_REPO`, `VITE_BRANCH`. These are conceptually the same variables — a deployer can set them once per environment and both apps pick them up. This is a **positive** side effect. |
