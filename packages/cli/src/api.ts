// Config loading and an SDK client factory. The HTTP / WS plumbing
// itself lives in @agent-coordinator/sdk; this module only deals with
// turning environment variables into a ready-to-use AgentCoordinator.

import { AgentCoordinator } from "@agent-coordinator/sdk";

export interface Config {
  url: string;
  key: string;
  repo: string;        // "owner/name"
  branch: string;
  model: string;
}

export function loadConfig(): Config {
  // Default to the local dev control plane. Deployments must set AC_URL.
  const url = process.env.AC_URL ?? "http://localhost:8789";
  const key = process.env.AC_API_KEY;
  if (!key) {
    throw new Error(
      [
        "AC_API_KEY is required. Mint one via the Settings page or the API:",
        "",
        `  AC_URL=${url}  (default — override via AC_URL)`,
        "",
        "  1. Start the control plane:  npm run dev  (from the repo root)",
        "  2. Open in a browser:        http://localhost:8789/settings",
        "  3. Mint a key and:           export AC_API_KEY=ac_...",
        "",
        "Then re-run agentctl. Provider neutrality: AC_MODEL and AC_REPO have",
        "no defaults — set them explicitly, e.g.",
        "  AC_MODEL=<provider>/<model> AC_REPO=<owner>/<name> agentctl",
      ].join("\n"),
    );
  }
  // No default model (provider neutrality) and no default repo: the caller
  // must supply both. Empty values surface a clear error at session create.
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
