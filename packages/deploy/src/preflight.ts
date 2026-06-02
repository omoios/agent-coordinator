import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PreflightCheck, TargetName } from "./types.js";

/** True when `command args` runs and exits 0 (used for "is X installed/auth'd"). */
function commandSucceeds(command: string, args: readonly string[]): boolean {
  const result = spawnSync(command, args as string[], { stdio: "ignore" });
  return !result.error && result.status === 0;
}

const wranglerBin = (repoRoot: string): string =>
  join(repoRoot, "node_modules", ".bin", "wrangler");

/**
 * Prerequisite checks for a single concrete unit. The checks are cheap and
 * fail with an actionable `fix` so the operator never discovers a missing
 * login deep inside a 10-minute Modal build.
 */
export function preflightFor(
  unit: TargetName,
  repoRoot: string,
): PreflightCheck[] {
  switch (unit) {
    case "control-plane":
      return [
        {
          label: "wrangler installed (repo-root devDependency)",
          run: () => existsSync(wranglerBin(repoRoot)),
          fix: "Run `npm install` at the repo root.",
        },
        {
          label: "Cloudflare login (wrangler whoami)",
          run: () => commandSucceeds(wranglerBin(repoRoot), ["whoami"]),
          fix: "Run `npx wrangler login`.",
        },
      ];
    case "modal":
      return [
        {
          label: "modal CLI installed",
          run: () => commandSucceeds("modal", ["--version"]),
          fix: "Install it: `pip install modal`.",
        },
        {
          label: "Modal authenticated (modal profile current)",
          run: () => commandSucceeds("modal", ["profile", "current"]),
          fix: "Run `modal setup`.",
        },
        {
          label: "packages/modal-infra/deploy.py present",
          run: () =>
            existsSync(join(repoRoot, "packages", "modal-infra", "deploy.py")),
          fix: "Expected packages/modal-infra/deploy.py — check your branch.",
        },
      ];
    case "chat":
      return [
        {
          label: "void CLI installed (packages/chat)",
          run: () =>
            existsSync(
              join(repoRoot, "packages", "chat", "node_modules", ".bin", "void"),
            ),
          fix: "Run `npm install` in packages/chat.",
        },
        {
          label: "Void login (~/.void/config.json)",
          run: () => existsSync(join(homedir(), ".void", "config.json")),
          fix: "Run `npx void auth login` in packages/chat.",
        },
        {
          label: "Void project linked (packages/chat/.void/project.json)",
          run: () =>
            existsSync(
              join(repoRoot, "packages", "chat", ".void", "project.json"),
            ),
          fix: "Run `npx void project link` in packages/chat, or set VOID_PROJECT.",
        },
      ];
    case "all":
      // Callers expand `all` to concrete units before requesting checks.
      return [];
  }
}
