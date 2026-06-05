// Static placeholder data for the platform demo pages. Intentionally simple —
// no fetching, no backend. Pages import what they need and render it. Swap for
// real control-plane calls later (see control-plane.ts for the auth surface
// already wired). Shapes mirror the ASCII design pack.

export type RunStatus =
  | "running"
  | "awaiting approval"
  | "PR opened"
  | "passed"
  | "completed"
  | "failed";

export interface DemoRun {
  id: string;
  time: string;
  task: string;
  repo: string;
  actor: string;
  status: RunStatus;
  cost: string;
  environment: string;
  sandbox: string;
  modelMode: string;
  runtime: string;
  results: { label: string; ok: boolean }[];
  artifacts: string[];
}

export const DEMO_RUNS: DemoRun[] = [
  {
    id: "1024",
    time: "10:42 AM",
    task: "Fix checkout tests",
    repo: "autoworkz/background-agent-ui",
    actor: "CI Repair Bot",
    status: "PR opened",
    cost: "$1.42",
    environment: "staging",
    sandbox: "Daytona",
    modelMode: "direct OpenAI",
    runtime: "7m 42s",
    results: [
      { label: "tests passed", ok: true },
      { label: "evals passed", ok: true },
      { label: "draft PR opened", ok: true },
    ],
    artifacts: ["terminal.log", "diff.patch", "eval-report.md"],
  },
  {
    id: "1023",
    time: "09:13 AM",
    task: "Set up environment",
    repo: "autoworkz/api-server",
    actor: "Kevin",
    status: "passed",
    cost: "$0.38",
    environment: "dev",
    sandbox: "Daytona",
    modelMode: "direct OpenAI",
    runtime: "3m 05s",
    results: [
      { label: "setup passed", ok: true },
      { label: "smoke passed", ok: true },
    ],
    artifacts: ["terminal.log", "env-report.md"],
  },
  {
    id: "1019",
    time: "Yesterday",
    task: "Explain repo",
    repo: "autoworkz/resume-builder",
    actor: "API key",
    status: "completed",
    cost: "$0.22",
    environment: "dev",
    sandbox: "Modal",
    modelMode: "direct OpenAI",
    runtime: "1m 51s",
    results: [{ label: "summary produced", ok: true }],
    artifacts: ["summary.md"],
  },
  {
    id: "1012",
    time: "Monday",
    task: "Review PR",
    repo: "autoworkz/job-board",
    actor: "Kevin",
    status: "failed",
    cost: "$0.91",
    environment: "staging",
    sandbox: "Daytona",
    modelMode: "direct OpenAI",
    runtime: "5m 12s",
    results: [
      { label: "review produced", ok: true },
      { label: "tests passed", ok: false },
    ],
    artifacts: ["terminal.log", "review.md"],
  },
];

export type SecretScope = "org" | "team" | "repo" | "staging" | "environment";
export type SecretStatus = "active" | "missing" | "disabled";

export interface DemoSecret {
  name: string;
  scope: SecretScope;
  status: SecretStatus;
  lastUsed: string;
  usedBy: string;
  version?: string;
  lastRotated?: string;
  allowedRepos?: string[];
}

export const DEMO_SECRETS: DemoSecret[] = [
  { name: "OPENAI_API_KEY", scope: "org", status: "active", lastUsed: "2 min ago", usedBy: "models", version: "v7", lastRotated: "5 days ago", allowedRepos: ["background-agent-ui", "api-server"] },
  { name: "ANTHROPIC_API_KEY", scope: "team", status: "active", lastUsed: "1 hour ago", usedBy: "models", version: "v3", lastRotated: "20 days ago", allowedRepos: ["background-agent-ui"] },
  { name: "DATABASE_URL", scope: "staging", status: "active", lastUsed: "yesterday", usedBy: "env", version: "v4", lastRotated: "12 days ago", allowedRepos: ["background-agent-ui", "api-server"] },
  { name: "STRIPE_SECRET_KEY", scope: "repo", status: "missing", lastUsed: "never", usedBy: "env" },
  { name: "REGISTRY_TOKEN", scope: "org", status: "active", lastUsed: "3 days ago", usedBy: "docker", version: "v2", lastRotated: "30 days ago", allowedRepos: ["background-agent-ui", "api-server", "job-board"] },
];

export type ApiKeyStatus = "active" | "revoked";

export interface DemoApiKey {
  name: string;
  template: string;
  scope: string;
  lastUsed: string;
  status: ApiKeyStatus;
}

export const DEMO_API_KEYS: DemoApiKey[] = [
  { name: "CI Repair Bot", template: "CI repair", scope: "draft_pr", lastUsed: "5 min ago", status: "active" },
  { name: "Read-only Agent", template: "analysis", scope: "read_only", lastUsed: "yesterday", status: "active" },
  { name: "Eval Runner", template: "evals", scope: "evals:run", lastUsed: "3 days ago", status: "active" },
  { name: "Old Demo Key", template: "custom", scope: "draft_pr", lastUsed: "never", status: "revoked" },
];

export interface DemoAuditEntry {
  time: string;
  actor: string;
  event: string;
  details: string;
}

export const DEMO_AUDIT: DemoAuditEntry[] = [
  { time: "10:42 AM", actor: "CI Repair Bot key", event: "run.created", details: "repo background-ui" },
  { time: "10:43 AM", actor: "sandbox run_1024", event: "secret.used", details: "DATABASE_URL injected" },
  { time: "10:44 AM", actor: "sandbox run_1024", event: "command.run", details: "pnpm test checkout" },
  { time: "10:45 AM", actor: "Kevin", event: "approval.ok", details: "approved draft PR" },
  { time: "10:45 AM", actor: "GitHub App", event: "pr.opened", details: "pull request #42" },
];

export interface DemoRepo {
  id: string;
  fullName: string;
  branch: string;
  runsToday?: number;
  lastTask?: string;
  note?: string;
}

export const DEMO_REPOS: DemoRepo[] = [
  { id: "background-agent-ui", fullName: "autoworkz/background-agent-ui", branch: "main", runsToday: 3, lastTask: "Fix auth tests" },
  { id: "resume-builder", fullName: "autoworkz/resume-builder", branch: "main", note: "environment verified", lastTask: "Explain repo" },
  { id: "job-board", fullName: "autoworkz/job-board", branch: "main", runsToday: 1, lastTask: "Review PR" },
];

export const DEMO_SUGGESTED_TASKS = [
  "Fix failed CI",
  "Explain repo",
  "Review a PR",
  "Set up env",
  "Generate docs",
  "Find TODOs",
];

export interface DemoProviderKey {
  provider: string;
  label: string;
  status: "active" | "inactive";
  detail: string;
}

export const DEMO_PROVIDER_KEYS: DemoProviderKey[] = [
  { provider: "OpenAI", label: "production-key", status: "active", detail: "last checked 1h ago" },
  { provider: "Anthropic", label: "team-key", status: "active", detail: "last checked 2h ago" },
  { provider: "OpenRouter", label: "fallback-key", status: "inactive", detail: "not configured" },
];

export const DEMO_MODEL_DEFAULTS = [
  { role: "Planner model", value: "OpenAI / GPT-5.5" },
  { role: "Coding model", value: "OpenAI / GPT-5.5 mini" },
  { role: "Reviewer model", value: "OpenAI / GPT-5.5" },
  { role: "Summarizer model", value: "small fast model" },
];

export const DEMO_USAGE = {
  month: "Current month",
  totals: [
    { label: "Agent runs", value: "128" },
    { label: "Sandbox runtime", value: "41h 12m" },
    { label: "Estimated model spend", value: "$214.38" },
    { label: "Platform spend", value: "$38.90" },
    { label: "Artifact storage", value: "2.4 GB" },
  ],
  byRepo: [
    { name: "background-agent-ui", spend: "$92.14", runs: 52 },
    { name: "resume-builder", spend: "$61.28", runs: 34 },
    { name: "job-board", spend: "$39.21", runs: 20 },
    { name: "docs-site", spend: "$21.75", runs: 22 },
  ],
  byKey: [
    { name: "CI Repair Bot", spend: "$120.52", runs: 73 },
    { name: "Read-only Agent", spend: "$31.90", runs: 19 },
    { name: "Kevin UI", spend: "$61.96", runs: 36 },
  ],
};

export const DEMO_ENVIRONMENT = {
  name: "staging",
  baseImage: "node:22-bookworm",
  commands: {
    install: ["corepack enable", "pnpm install"],
    test: ["pnpm test", "pnpm test checkout"],
    lint: ["pnpm lint"],
    build: ["pnpm build"],
  },
  services: [
    { name: "postgres:16", state: "configured" },
    { name: "redis:7", state: "configured" },
    { name: "minio", state: "optional" },
  ],
  requiredSecrets: [
    { name: "DATABASE_URL", state: "active" as const },
    { name: "OPENAI_API_KEY", state: "active" as const },
    { name: "STRIPE_SECRET_KEY", state: "missing" as const },
  ],
  validation: { status: "passing", lastVerified: "2 hours ago", commit: "a81c3d" },
};

export function findRun(id: string): DemoRun | undefined {
  return DEMO_RUNS.find((r) => r.id === id);
}

export function findRepo(id: string): DemoRepo | undefined {
  return DEMO_REPOS.find((r) => r.id === id);
}
