# Agent Data Model

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The core data types that flow through the agent workspace UI. These types are
shared between the frontend, the SDK, and the control plane — they define
the shape of every object the user interacts with.

---

## Flat view

```
Users, repos, runs, secrets, API keys.

User            → who you are
Repo            → what code the agent works on
AgentRun        → one agent task from start to finish
RunEvent        → a single event in a run (tool call, command, etc.)
Secret          → environment variables for the sandbox
ApiKey          → API key for the control plane
EnvironmentProfile → base image + setup commands for the sandbox
ModelRoute      → which model and provider to use
AuditEvent      → an auditable action (who did what when)
PullRequestLink → reference to a GitHub PR the agent opened
```

---

## Entity definitions

### User

```ts
export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  gitHubLogin?: string;
  createdAt: number;
}

// Client-facing (from /api/auth/me)
export interface Me {
  user: UserProfile;
  organizations: Organization[];
}
```

### Repo

```ts
export interface RepoSpec {
  owner: string;
  name: string;
  branch?: string;
}

// As stored on the server
export interface RepoConfig {
  id: string;
  owner: string;
  name: string;
  defaultBranch: string;
  installationId: number;   // GitHub App installation
  allowedPaths: string[];    // e.g. ["src/**", "docs/**"]
  blockedPaths: string[];    // e.g. [".env*", "infra/**"]
  testCommand: string;       // e.g. "pnpm test"
  prMode: "draft" | "ready" | "manual";
  requireApproval: boolean;
  updatedAt: number;
}
```

### AgentRun

```ts
export interface RunRow {
  id: string;                // first-class run id
  sessionId: string;         // the DO session this run belongs to
  organizationId: string;
  userId?: string;
  apiKeyId?: string;
  title: string;             // user's task description
  status: RunStatus;         // lifecycle state
  repoOwner: string;
  repoName: string;
  branch: string;
  model: string;
  result?: RunResult;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  costCents?: number;
  durationMs?: number;
}

export type RunStatus =
  | "draft"
  | "queued"
  | "spawning"
  | "connecting"
  | "running"
  | "snapshotting"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed_out";

export interface RunResult {
  prUrl?: string;            // link to GitHub PR
  prNumber?: number;
  filesChanged: number;
  testsPassed: number;
  testsFailed: number;
  summary: string;           // agent-generated summary
}
```

### RunEvent

```ts
export type RunEventRow = StreamEvent & {
  id: string;
  runId: string;
  timestamp: number;
};

// The StreamEvent types (from packages/sdk/src/types.ts)
export type StreamEvent =
  | StreamTokenEvent
  | StreamReasoningEvent
  | StreamToolCallEvent
  | StreamStepEvent
  | StreamErrorEvent
  | StreamDoneEvent;
```

### Secret

```ts
export interface SecretSummary {
  id: string;
  key: string;               // env var name
  scope: SecretScope;        // who can see this secret
  status: "active" | "rotated" | "expired";
  version: number;
  updatedAt: number;
  // value is never returned — secrets are write-only from the UI
}

export type SecretScope =
  | "org"              // visible to entire org
  | "team"             // visible to a specific team
  | "repo"             // visible for a specific repo
  | "environment"      // visible in a specific environment
  | "user";            // personal secret
```

### EnvironmentProfile

```ts
export interface EnvironmentProfile {
  id: string;
  name: string;
  tenantId: string;
  baseImage?: string;
  setupCommands: string[];
  services: string[];
  validationStatus: "draft" | "validating" | "verified" | "failed";
  createdAt: number;
}
```

### ModelRoute

```ts
export interface ModelRoute {
  model: string;             // "provider/model-name"
  provider: string | null;   // derived: model.split("/")[0]
  // provider-neutral — see .opencode/rules/provider-neutrality.md
}
```

### ApiKey

```ts
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;            // first 8 chars for identification
  scope: ApiKeyScope;
  status: "active" | "revoked";
  lastUsedAt?: number;
  createdAt: number;
}

export type ApiKeyScope = "read" | "write" | "admin";
```

### PullRequestLink

```ts
export interface PullRequestLink {
  prNumber: number;
  url: string;
  status: "draft" | "open" | "merged" | "closed";
  title: string;
}
```

### AuditEvent

```ts
export interface AuditEvent {
  id: string;
  userId: string;
  action: "run:started" | "run:completed" | "run:failed"
        | "secret:created" | "secret:rotated"
        | "apikey:created" | "apikey:revoked"
        | "config:changed" | "org:updated";
  targetId?: string;           // what was acted on
  metadata?: Record<string, string>;  // key names, counts — never values
  timestamp: number;
}
```

---

## Where these types live

| Type | File | Used by |
|---|---|---|
| `UserProfile`, `Me` | `packages/sdk/src/generated/contracts.ts` | Auth pages |
| `RepoConfig` | `packages/chat/src/lib/demo-data.ts` (DemoRepo) + control-plane API | Repo settings |
| `RunRow` | `packages/sdk/src/generated/contracts.ts` | Run history, chat store |
| `StreamEvent` | `packages/sdk/src/types.ts` | Runtime adapter |
| `SecretSummary` | `packages/sdk/src/generated/contracts.ts` | Secrets pages |
| `EnvironmentProfile` | `packages/sdk/src/generated/contracts.ts` | Env profile settings |
| `ApiKey` | `packages/chat/src/lib/demo-data.ts` (DemoApiKey) | API keys page |
| `AuditEvent` | `packages/chat/src/lib/demo-data.ts` (DemoAuditEntry) | Audit page |
| `PullRequestLink` | `packages/chat/src/lib/demo-data.ts` | Run detail, interaction flows |

---

## Client-side state split

```ts
// ── Server state (fetched from control-plane API) ───────────
type ServerState = {
  user: Me | null;
  repos: RepoConfig[];
  runs: RunRow[];
  secrets: SecretSummary[];
  apiKeys: ApiKey[];
  auditLog: AuditEvent[];
};

// ── URL state (from route params) ───────────────────────────
type UrlState = {
  activeRoute: string;         // current path
  sessionId: string | null;    // from ?session= query param
};

// ── Form state (transient, not persisted) ────────────────────
type FormState = {
  newTaskText: string;
  selectedRepo: string | null;
  settingsFormDirty: boolean;
};

// ── UI state (Zustand, persisted to localStorage) ───────────
type UiState = {
  messages: ThreadMessage[];
  activeThreadId: string | null;
  isRunning: boolean;
  suggestions: string[];
  sidebarCollapsed: boolean;
};
```

This split ensures:
- **Server state** is fetched on demand and cached (React Query or similar)
- **URL state** is ephemeral — navigating away loses it
- **Form state** is local to the component
- **UI state** survives page refresh via localStorage persistence