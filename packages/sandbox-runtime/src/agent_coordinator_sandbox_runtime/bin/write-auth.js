#!/usr/bin/env node
/**
 * write-auth — Rebuild ~/.local/share/opencode/auth.json from environment
 * variables. Scans for known LLM provider API keys and OAuth tokens, reads
 * any existing auth.json, merges, and writes with secure 0600 permissions.
 *
 * Usage:
 *   write-auth                     rebuild auth.json (merge with existing)
 *   write-auth --dry-run           preview changes (no write)
 *   write-auth --help              show help
 *
 * Supported env var → provider mapping:
 *   ANTHROPIC_API_KEY         → anthropic       (api)
 *   OPENAI_API_KEY            → openai          (api)
 *   FIREWORKS_API_KEY         → fireworks-ai    (api)
 *   GEMINI_API_KEY            → google          (api)
 *   GROQ_API_KEY              → groq            (api)
 *   OPENROUTER_API_KEY        → openrouter      (api)
 *   DEEPSEEK_API_KEY          → deepseek        (api)
 *   TOGETHER_API_KEY          → together        (api)
 *   ZAI_API_KEY               → zai-coding-plan (api)
 *   OLLAMA_API_KEY            → ollama-cloud    (api)
 *
 * OAuth tokens (written as sentinel, real token stays in env):
 *   OPENAI_OAUTH_REFRESH_TOKEN → openai         (oauth)
 */

import { readFileSync, writeFileSync, mkdirSync, chmodSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

// ── Mapping table ────────────────────────────────────────────────────────────
const ENV_TO_PROVIDER = [
  // API-key providers
  { var: "ANTHROPIC_API_KEY", provider: "anthropic", build: apiEntry },
  { var: "OPENAI_API_KEY", provider: "openai", build: apiEntry },
  { var: "FIREWORKS_API_KEY", provider: "fireworks-ai", build: apiEntry },
  { var: "GEMINI_API_KEY", provider: "google", build: apiEntry },
  { var: "GROQ_API_KEY", provider: "groq", build: apiEntry },
  { var: "OPENROUTER_API_KEY", provider: "openrouter", build: apiEntry },
  { var: "DEEPSEEK_API_KEY", provider: "deepseek", build: apiEntry },
  { var: "TOGETHER_API_KEY", provider: "together", build: apiEntry },
  { var: "ZAI_API_KEY", provider: "zai-coding-plan", build: apiEntry },
  { var: "OLLAMA_API_KEY", provider: "ollama-cloud", build: apiEntry },
  // OAuth providers
  {
    var: "OPENAI_OAUTH_REFRESH_TOKEN",
    provider: "openai",
    build: () => oauthEntry("managed-by-control-plane", process.env.OPENAI_OAUTH_ACCOUNT_ID ?? null),
  },
];

function apiEntry() {
  return { type: "api" };
}

function oauthEntry(refresh, accountId) {
  const entry = { type: "oauth", refresh: refresh ?? "", access: "", expires: 0 };
  if (accountId) entry.accountId = accountId;
  return entry;
}

// ── Path helpers ─────────────────────────────────────────────────────────────
function authJsonPath() {
  const home = process.env.HOME || process.env.USERPROFILE;
  if (!home) throw new Error("Cannot determine home directory");
  return join(home, ".local", "share", "opencode", "auth.json");
}

function readExisting(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf-8"));
  } catch {
    return {};
  }
}

function writeAtomically(filePath, data) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const tmp = filePath + ".tmp";
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, filePath);
  chmodSync(filePath, 0o600);
}

function mask(val) {
  if (!val || val.length < 8) return "***";
  return val.slice(0, 4) + "***" + val.slice(-4);
}

// ── Main ─────────────────────────────────────────────────────────────────────
function main() {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    console.log(`write-auth — Rebuild auth.json from environment variables

Usage:
  write-auth                     rebuild auth.json (merge)
  write-auth --dry-run           preview changes (no write)
  write-auth --help              show help

Scans env vars and writes matching entries to ~/.local/share/opencode/auth.json.
Existing entries are preserved; matching entries are overwritten with current
env values. File is written with 0600 permissions via atomic rename.

Supported vars:
${ENV_TO_PROVIDER.map((e) => `  \$${e.var}  →  ${e.provider}`).join("\n")}
`);
    process.exit(0);
  }

  const dryRun = args.includes("--dry-run");
  const filePath = authJsonPath();
  const existing = readExisting(filePath);
  const resolved = { ...existing };
  let changedCount = 0;

  for (const entry of ENV_TO_PROVIDER) {
    const raw = process.env[entry.var];
    if (!raw) continue;

    const value = entry.build();
    if (entry.var.endsWith("_API_KEY")) value.key = raw;

    const existingStr = JSON.stringify(existing[entry.provider] ?? {});
    const newStr = JSON.stringify(value);

    if (existingStr !== newStr) {
      resolved[entry.provider] = value;
      changedCount++;
    }
  }

  if (dryRun) {
    console.log(`write-auth [dry-run]`);
    console.log(`  File: ${filePath}`);
    console.log(`  Found ${ENV_TO_PROVIDER.filter((e) => process.env[e.var]).length} variable(s)`);
    console.log(`  ${changedCount} entry/entries would change`);
    for (const key of Object.keys(resolved)) {
      const e = resolved[key];
      const summary = e.type === "api" ? `api key=${mask(e.key)}` : `${e.type} refresh=${mask(e.refresh)}`;
      console.log(`  ${key}: ${summary}`);
    }
    return;
  }

  writeAtomically(filePath, resolved);
  const count = Object.keys(resolved).length;
  console.log(`write-auth: ${count} provider(s) written to ${filePath}`);
  if (changedCount > 0) {
    console.log(`write-auth: ${changedCount} entry/entries updated`);
  }
}

export { main };

if (process.argv[1] && (process.argv[1].endsWith("write-auth.js") || process.argv[1].endsWith("write-auth"))) {
  main();
}
