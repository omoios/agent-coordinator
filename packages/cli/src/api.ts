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

export type Client = AgentCoordinator;

// Re-export SDK types the CLI surfaces in `index.tsx` (sessions list).
export type { SessionRow } from "@agent-coordinator/sdk";
