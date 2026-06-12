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

// SECRET subset of the worker's UNCONDITIONALLY-required env (mirror of the
// always-required REQUIRED_KEYS in src/lib/env-validator.ts and the wrangler.jsonc
// required-secrets comment). These live in the encrypted store, never in `vars`,
// so a deploy must confirm they exist or the worker boots misconfigured. The
// path-conditional secrets (GITHUB_APP_PRIVATE_KEY — only without GITHUB_CLONE_TOKEN;
// GITHUB_WEBHOOK_SECRET — optional; AUTUMN_SECRET_KEY — billing; LITELLM_MASTER_KEY
// — gateway) are intentionally NOT preflight-checked here. Keep in sync.
const REQUIRED_SECRETS = [
  "BETTER_AUTH_SECRET",
  "ENCRYPTION_KEY",
  "GITHUB_CLIENT_SECRET",
  "MODAL_API_SECRET",
  "RESEND_API_KEY",
] as const;

/**
 * Names of REQUIRED_SECRETS absent from `wrangler secret list`. Returns [] when
 * the list can't be read (not logged in, worker not yet created, malformed
 * output) — login is already covered by the whoami check, and we don't block a
 * deploy on a flaky/early secret-list call. Best-effort guard, not a hard gate.
 */
function missingControlPlaneSecrets(repoRoot: string): string[] {
  // --format json explicitly (wrangler v4 defaults to it, but pin it so a future
  // default flip can't make this guard silently parse-fail → [] → pass).
  const result = spawnSync(wranglerBin(repoRoot), ["secret", "list", "--format", "json"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (result.error || result.status !== 0 || !result.stdout) return [];
  let names: string[];
  try {
    const parsed = JSON.parse(result.stdout) as Array<{ name?: string }>;
    names = parsed
      .map((s) => s.name)
      .filter((n): n is string => typeof n === "string");
  } catch {
    return [];
  }
  const present = new Set(names);
  return REQUIRED_SECRETS.filter((s) => !present.has(s));
}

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
        {
          label: "Required wrangler secrets present (boot-config)",
          run: () => missingControlPlaneSecrets(repoRoot).length === 0,
          fix:
            "Set any missing secret with `npx wrangler secret put <NAME>`. Required: " +
            REQUIRED_SECRETS.join(", ") +
            ".",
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
