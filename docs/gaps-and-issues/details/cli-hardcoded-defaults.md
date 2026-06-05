# Implementation Plan: CLI Hardcoded Defaults — Personal Worker URL and Provider-Biased Model Default

**Parent**: [2026 cli-hardcoded-defaults — CLI defaults to personal worker and hardcoded provider](../gaps-and-issues.md#2026-cli-hardcoded-defaults--cli-defaults-to-personal-worker-and-hardcoded-provider)

**Date**: 2026-06-04

---

## 1. Problem Summary

The `agentctl` CLI tool (`packages/cli`) hardcodes three defaults that make it unusable for new developers out of the box:

1. **`AC_URL`** defaults to `https://agent-coordinator.kevin-c73.workers.dev` — a personal production deployment. New developers hit a production endpoint they cannot authenticate against.
2. **`AC_MODEL`** defaults to a specific Fireworks AI model `fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo` — biases users toward a specific provider, violating provider neutrality.
3. **`AC_REPO`** defaults to `octocat/Hello-World` — a demo repo that is not useful for real users.

The SDK's own `DEFAULT_URL` at `packages/sdk/src/client.ts:10` has the same hardcoded personal workers.dev URL. The `packages/chat/src/lib/control-plane.ts:14` has a similar fallback. This plan focuses on the CLI, with notes about the SDK dependency.

**Three sub-problems**:

| # | Problem | File:Line | Severity |
|---|---------|-----------|----------|
| 1 | `AC_URL` defaults to personal workers.dev | `api.ts:16` | 🔴 Blocks new devs |
| 2 | `AC_MODEL` defaults to Fireworks router | `api.ts:28-30` | 🟡 Provider bias |
| 3 | `AC_REPO` defaults to `octocat/Hello-World` | `api.ts:26` | 🟢 Not useful |

---

## 2. Files Involved

| File | Lines | Role | Change Required |
|------|-------|------|-----------------|
| `packages/cli/src/api.ts` | 1–41 | CLI config loader — reads env vars with `??` fallbacks | ✅ Change defaults |
| `packages/sdk/src/client.ts` | 10 | SDK `DEFAULT_URL` fallback | ⚠️ Same issue — see §5 |
| `packages/cli/test/` | — | CLI tests may reference old defaults | ✅ Verify/fix tests |
| `docs/gaps-and-issues/gaps-and-issues.md` | 512–522 | Gap entry | ✅ Update after implementation |

---

## 3. Detailed Code Analysis

### 3.1 Current State — `packages/cli/src/api.ts` (Full File, 41 Lines)

```typescript
// ── Config loading and an SDK client factory ─────────────────────────────────

import { AgentCoordinator } from "@agent-coordinator/sdk";

export interface Config {
  url: string;
  key: string;
  repo: string;        // "owner/name"
  branch: string;
  model: string;
}

export function loadConfig(): Config {
  const url = process.env.AC_URL ?? "https://agent-coordinator.kevin-c73.workers.dev";
  const key = process.env.AC_API_KEY;
  if (!key) {
    throw new Error(
      "AC_API_KEY is required. Mint one once via /api/auth/api-key/create and export it.",
    );
  }
  return {
    url,
    key,
    repo: process.env.AC_REPO ?? "octocat/Hello-World",
    branch: process.env.AC_BRANCH ?? "master",
    model:
      process.env.AC_MODEL ??
      "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
  };
}

export function createClient(cfg: Config): AgentCoordinator {
  return new AgentCoordinator({ apiKey: cfg.key, url: cfg.url });
}
```

**Issues**:

- **Line 16**: `AC_URL` defaults to `kevin-c73.workers.dev` — must be `http://localhost:8789` for local dev.
- **Line 26**: `AC_REPO` defaults to `octocat/Hello-World` — should be unset (empty string) so the user must specify.
- **Line 28-30**: `AC_MODEL` defaults to a Fireworks router — should be unset (empty string) per provider-neutrality.
- **Line 18-22**: `AC_API_KEY` is required and throws with helpful message — good, no change needed.

### 3.2 How `loadConfig()` Is Consumed

The CLI entry point (`packages/cli/src/index.tsx`) calls `loadConfig()` at startup. If `AC_URL` is not set, the CLI silently connects to the personal prod worker — the developer sees errors they cannot debug because they can't auth against kevin's worker.

### 3.3 SDK Dependency — `packages/sdk/src/client.ts:10`

```typescript
const DEFAULT_URL = "https://agent-coordinator.kevin-c73.workers.dev";
```

The CLI passes its resolved `url` to `new AgentCoordinator({ apiKey: cfg.key, url: cfg.url })` (line 35), so the SDK default is never hit in the CLI case. But any consumer that constructs `AgentCoordinator` without passing a `url` gets the hardcoded SDK default. This is a separate issue but related — fixing the CLI default is independent.

### 3.4 Contrast with `packages/chat/src/lib/control-plane.ts:9-15`

```typescript
export function controlPlaneUrl(): string {
  const fromEnv = import.meta.env.VITE_BASE_URL as string | undefined;
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  return import.meta.env.DEV
    ? "http://localhost:8789"
    : "https://agent-coordinator.kevin-c73.workers.dev";
}
```

The chat app ALREADY correctly defaults to `http://localhost:8789` in dev mode. The CLI should follow the same pattern: localhost for dev, configurable via env var for production.

### 3.5 Error Message for Missing API Key (Line 19-22)

The error message is good but has room for improvement:

```typescript
throw new Error(
  "AC_API_KEY is required. Mint one once via /api/auth/api-key/create and export it.",
);
```

If `AC_URL` points to `localhost:8789`, the developer can run `npm run dev` in the repo root, visit `http://localhost:8789/api/auth/api-key/create` (or use the Settings page), mint a key, then `export AC_API_KEY=ac_...`. The error message should include the default URL context.

---

## 4. Implementation Plan — Step by Step

### Phase 0: Verify the Local Dev URL

Confirm that the control plane's local dev server runs on `http://localhost:8789`:

- `npm run dev` in the repo root starts the Worker on port 8789
- `npm run dev:local` starts both the Worker (8789) and chat (5174)
- The chat app's `control-plane.ts` already defaults to `localhost:8789` in `DEV` mode

The CLI's default should match: `http://localhost:8789`.

---

### Phase 1: Update CLI Defaults

**File**: `packages/cli/src/api.ts`

#### Change 1a: Replace hardcoded defaults with sensible local-development defaults

```diff
 export function loadConfig(): Config {
-  const url = process.env.AC_URL ?? "https://agent-coordinator.kevin-c73.workers.dev";
+  const url = process.env.AC_URL ?? "http://localhost:8789";
   const key = process.env.AC_API_KEY;
   if (!key) {
     throw new Error(
-      "AC_API_KEY is required. Mint one once via /api/auth/api-key/create and export it.",
+      [
+        "AC_API_KEY is required. Mint one via the Settings page or the API:",
+        "",
+        `  AC_URL=${url}  # ← default URL (set your own via AC_URL)`,
+        "",
+        "  1. Start the control plane:  npm run dev  (from repo root)",
+        "  2. Open in browser:          http://localhost:8789/settings",
+        "  3. Paste API key on the Settings page",
+        "     — OR —",
+        "     curl -X POST $AC_URL/api/auth/api-key/create \\",
+        "       -H 'Authorization: Bearer <session-cookie>' \\",
+        "       -H 'Content-Type: application/json' \\",
+        "       -d '{}'",
+        "  4. export AC_API_KEY=ac_...",
+      ].join("\n"),
     );
   }
   return {
     url,
     key,
-    repo: process.env.AC_REPO ?? "octocat/Hello-World",
+    repo: process.env.AC_REPO ?? "",
     branch: process.env.AC_BRANCH ?? "master",
-    model:
-      process.env.AC_MODEL ??
-      "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
+    model: process.env.AC_MODEL ?? "",
   };
 }
```

**Key decisions**:

- **`AC_URL`** default: `"http://localhost:8789"` — matches the local dev server. Production deployments must set `AC_URL` explicitly.
- **`AC_REPO`** default: `""` (empty string) — no hardcoded demo repo. The CLI must validate that a repo is provided before creating sessions.
- **`AC_MODEL`** default: `""` (empty string) — no default model. Provider neutrality. A session-create without a model should surface: `"No model specified and session has no default model"`.
- **Error message**: Expanded to show the resolved default URL and step-by-step instructions for local development.

#### Final `api.ts` after changes

```typescript
// ── Config loading and an SDK client factory ─────────────────────────────────
// The HTTP / WS plumbing itself lives in @agent-coordinator/sdk; this module
// only deals with turning environment variables into a ready-to-use
// AgentCoordinator.

import { AgentCoordinator } from "@agent-coordinator/sdk";

export interface Config {
  url: string;
  key: string;
  repo: string;        // "owner/name"
  branch: string;
  model: string;
}

export function loadConfig(): Config {
  // Default to local dev worker. Production: export AC_URL=https://your-worker.
  const url = process.env.AC_URL ?? "http://localhost:8789";
  const key = process.env.AC_API_KEY;
  if (!key) {
    throw new Error(
      [
        "AC_API_KEY is required. Mint one via the Settings page or the API:",
        "",
        `  AC_URL=${url}  # ← default URL (set your own via AC_URL)`,
        "",
        "  1. Start the control plane:  npm run dev  (from repo root)",
        "  2. Open in browser:          http://localhost:8789/settings",
        "  3. Paste API key on the Settings page",
        "     — OR —",
        "     curl -X POST $AC_URL/api/auth/api-key/create \\",
        "       -H 'Authorization: Bearer <session-cookie>' \\",
        "       -H 'Content-Type: application/json' \\",
        "       -d '{}'",
        "  4. export AC_API_KEY=ac_...",
        "",
        "Then re-run agentctl. Example:",
        "  AC_MODEL=zai-coding-plan/glm-5.1 AC_REPO=myorg/myrepo agentctl",
      ].join("\n"),
    );
  }
  return {
    url,
    key,
    repo: process.env.AC_REPO ?? "",
    branch: process.env.AC_BRANCH ?? "master",
    model: process.env.AC_MODEL ?? "",
  };
}

export function createClient(cfg: Config): AgentCoordinator {
  return new AgentCoordinator({ apiKey: cfg.key, url: cfg.url });
}

export type Client = AgentCoordinator;

// Re-export SDK types the CLI surfaces in `index.tsx` (sessions list).
export type { SessionRow } from "@agent-coordinator/sdk";
```

---

### Phase 2: Validate Empty Model and Repo Downstream

With `AC_REPO` and `AC_MODEL` defaulting to `""`, the session-create flow in the CLI must handle empty values.

**Check**: How `Config.repo` and `Config.model` are used in `packages/cli/src/index.tsx`.

The CLI creates sessions using the SDK. If `model` or `repo` is empty, the SDK's `POST /api/sessions` call will be missing required fields. The backend may reject them with a validation error.

**Two options**:

1. **Let the SDK/backend reject it** — the error message will propagate to the CLI output. This is the simplest approach but produces a less-friendly error.
2. **Add pre-validation in `loadConfig()`** — check for empty `repo` and `model` after loading, and throw a clear error:

```typescript
export function loadConfig(): Config {
  const url = process.env.AC_URL ?? "http://localhost:8789";
  const key = process.env.AC_API_KEY;
  if (!key) { /* ... */ }

  const repo = process.env.AC_REPO ?? "";
  const model = process.env.AC_MODEL ?? "";

  return { url, key, repo, branch: process.env.AC_BRANCH ?? "master", model };
}
```

**Recommendation**: Keep the defaults empty and let the SDK/backend surface errors. The CLI is a power-user tool — users running `agentctl` are expected to be aware of required parameters. Adding validation in the CLI would duplicate SDK validation. However, if the SDK silently accepts empty strings (defaulting to demo values), that's a problem in the SDK, not the CLI. **Add the SDK validation as part of this plan's scope** (see Phase 4).

---

### Phase 3: Create a Sample `.env` File for the CLI

**File**: `packages/cli/.env.example` (new)

```env
# API key — required. Mint via the Settings page or API.
AC_API_KEY=ac_your_key_here

# Control-plane worker URL — defaults to local dev (http://localhost:8789).
# Change to your deployed worker in production.
# AC_URL=http://localhost:8789

# Model in provider/model format (e.g., zai-coding-plan/glm-5.1).
# Required for session creation — no default.
# AC_MODEL=

# Repo in owner/name format (e.g., myorg/myrepo).
# Required for session creation — no default.
# AC_REPO=

# Git branch — defaults to master.
# AC_BRANCH=master
```

The `agentctl` CLI does not automatically load `.env` files — it reads `process.env` directly. The `.env.example` serves as documentation for developers and CI configuration. If auto-loading is desired, a `dotenv` dependency would need to be added (see §8 — not included in this plan).

---

### Phase 4: Update the SDK Default URL (Related)

**File**: `packages/sdk/src/client.ts:10`

The SDK's `DEFAULT_URL` is the same personal workers.dev URL. While the CLI now explicitly passes its resolved URL to the SDK constructor, other consumers (e.g., automated scripts, tests, future packages) may not.

```diff
-const DEFAULT_URL = "https://agent-coordinator.kevin-c73.workers.dev";
+// Default URL for local development. Override via constructor's `url` option.
+const DEFAULT_URL = "http://localhost:8789";
```

**However**, changing the SDK default has wider impact:
- Tests that don't pass a URL will now connect to `localhost:8789` instead of the prod worker.
- The SDK is a shared dependency — a wrong default affects every consumer.
- The chat app's `control-plane.ts` already defaults to `localhost:8789` in DEV mode, so the SDK's prod default only matters for consumers that don't override it.

**Recommendation**: Change the SDK default to `http://localhost:8789` as part of this plan, but only after verifying all test suites pass. The SDK's test suite (`packages/sdk/test/`) may rely on the old default or hardcode the URL.

**Safety check**: Search for `kevin-c73.workers.dev` in test files:

```bash
grep -r "kevin-c73" packages/sdk/test/ 2>/dev/null || echo "No references"
```

If tests hardcode the URL, they must be updated to use `http://localhost:8789` or a test-specific URL.

---

### Phase 5: Update the CLI Test Suite

**File**: `packages/cli/test/`

Search for test files that reference the old defaults:

```bash
grep -rn "kevin-c73\|Hello-World\|kimi-k2p5" packages/cli/test/ 2>/dev/null || echo "No references"
```

If any test file asserts the old defaults, update them to match the new values.

---

### Phase 6: Update the Gap Entry

**File**: `docs/gaps-and-issues/gaps-and-issues.md`, lines 512–522

Replace the entry:

```diff
-### 2026 cli-hardcoded-defaults — CLI defaults to personal worker and hardcoded provider
+### 2026 cli-hardcoded-defaults — CLI defaults to personal worker and hardcoded provider (FIXED 2026-06-04)

**File**: `packages/cli/src/api.ts:16,28-30`

-The CLI tool (`agentctl`) hardcodes:
-- `AC_URL` defaults to `https://agent-coordinator.kevin-c73.workers.dev` — a personal
-  production deployment. New developers hit a production endpoint they can't auth against.
-- `AC_MODEL` defaults to a specific Fireworks model — biases users toward a provider.
-- `AC_REPO` defaults to `octocat/Hello-World` — not useful for real users.
+**Now defaults to `http://localhost:8789` for URL, `""` for model, `""` for repo.**
+New developers start connected to the local worker. Provider neutrality preserved.

-**What's needed**: Set defaults to `localhost:8789` for URL, leave model unset.
+**What's needed**: (resolved)
```

Then move the entry to the Resolved section at the bottom of the file.

---

## 5. Deploy Process

This change is entirely within the `packages/cli` and optionally `packages/sdk` packages — no Worker deployment needed. The plan:

1. Implement Phase 1 (CLI defaults) + Phase 3 (.env.example) in a single commit.
2. `npm run build` from `packages/cli/` — verify TypeScript compiles cleanly.
3. `npm test` from `packages/cli/` — verify tests pass with new defaults.
4. Optionally implement Phase 4 (SDK default) in the same commit.
5. `npm test` from repo root — verify all packages' tests pass.
6. Manual smoke test:

```bash
cd packages/cli

# Test 1: Without AC_API_KEY — should show helpful error with localhost URL
AC_URL= AC_API_KEY= npx tsx src/index.tsx
# Expected: Error message mentioning http://localhost:8789

# Test 2: With AC_API_KEY but no AC_URL — should connect to localhost:8789
AC_API_KEY=ac_test_key_placeholder npx tsx src/index.tsx 2>&1 | head -5
# Expected: Either connects (if local worker running) or shows connection refused
#            to localhost:8789 — NOT to kevin-c73.workers.dev

# Test 3: AC_URL override still works
AC_URL=https://my-worker.example.com AC_API_KEY=ac_... npx tsx src/index.tsx
# Expected: Connects to my-worker.example.com
```

---

## 6. File Inventory for This Change

| File | Phase | Change |
|------|-------|--------|
| `packages/cli/src/api.ts` | 1 | `AC_URL` → `http://localhost:8789`; `AC_REPO` → `""`; `AC_MODEL` → `""`; expanded error message with step-by-step instructions |
| `packages/cli/.env.example` | 3 | Create with documented env vars and defaults |
| `packages/sdk/src/client.ts` | 4 | (Optional) Change `DEFAULT_URL` to `http://localhost:8789` |
| `packages/cli/test/` | 5 | Update any tests that assert old defaults |
| `docs/gaps-and-issues/gaps-and-issues.md` | 6 | Move entry to Resolved; update description |

---

## 7. Verification Checklist

- [ ] `packages/cli/src/api.ts:16` — `AC_URL` default is `"http://localhost:8789"` (not `kevin-c73.workers.dev`)
- [ ] `packages/cli/src/api.ts:26` — `AC_REPO` default is `""` (not `octocat/Hello-World`)
- [ ] `packages/cli/src/api.ts:28-30` — `AC_MODEL` default is `""` (not Fireworks router)
- [ ] `packages/cli/src/api.ts:18-22` — Error message mentions `http://localhost:8789` and step-by-step setup
- [ ] `packages/cli/.env.example` exists with documented env vars
- [ ] `npm run build` from `packages/cli/` — TypeScript compiles cleanly
- [ ] `npm test` from `packages/cli/` — all tests pass
- [ ] Manual test: missing `AC_API_KEY` shows helpful error with localhost URL
- [ ] Manual test: without `AC_URL`, CLI tries to connect to `localhost:8789` (connection refused is OK — it's the right address)
- [ ] Manual test: with `AC_URL=https://prod.example.com`, CLI connects to prod
- [ ] `AC_REPO` and `AC_MODEL` empty — CLI session create surfaces a clear error or the SDK rejects the request with validation failure
- [ ] (Optional) `packages/sdk/src/client.ts:10` — `DEFAULT_URL` changed to `http://localhost:8789`
- [ ] `docs/gaps-and-issues/gaps-and-issues.md` — entry updated to Resolved

---

## 8. One-Time Migrations / Side Effects

| Concern | Impact |
|---------|--------|
| **Existing CLI users** | Anyone who relied on the implicit defaults (no `AC_URL`, `AC_MODEL`, `AC_REPO`) will now get empty values. They must set `AC_REPO` and `AC_MODEL` explicitly. This is desired — the old defaults silently connected to a non-functional endpoint. |
| **SDK default change (Phase 4)** | Changing the SDK's `DEFAULT_URL` affects ALL consumers that don't pass an explicit `url`. The chat app's `control-plane.ts` always provides an explicit URL. The web SPA store provides an explicit URL. Only test/mock consumers may rely on the SDK default. Verify tests before merging. |
| **dotenv not loaded** | The CLI reads `process.env` directly and does NOT auto-load `.env` files. Users must export vars or use `env $(cat .env) agentctl`. Adding dotenv support is a separate enhancement (not in scope). |
| **Error message change** | Existing CI pipelines that parse the error message will break. The `"AC_API_KEY is required"` prefix is preserved, so grep-based detection still works. The multiline output is a cosmetic change. |
| **`npm run dev:chat` scripts** | The dev scripts at `packages/chat/package.json:9-10` use `VITE_*` vars, not `AC_*` vars. No impact. |
