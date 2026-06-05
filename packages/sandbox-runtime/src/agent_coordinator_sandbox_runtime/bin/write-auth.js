#!/usr/bin/env node
/**
 * write-auth — Rebuild ~/.local/share/opencode/auth.json from environment
 * variables. Scans for known LLM provider API keys and OAuth tokens, reads
 * any existing auth.json, merges, and writes with secure 0600 permissions.
 *
 * Supports TENANT_-prefixed environment variables with precedence over
 * unprefixed counterparts.  Tenant vars always win when both forms exist.
 *
 * Usage:
 *   write-auth                     rebuild auth.json (merge with existing)
 *   write-auth --dry-run           preview changes (no write)
 *   write-auth --cleanup           remove stale API entries not backed by env vars
 *   write-auth --smoke <model>     rebuild + send test prompt
 *   write-auth --help              show help
 *
 * Env var → provider mapping (both TENANT_* and direct forms):
 *   [TENANT_]ANTHROPIC_API_KEY         → anthropic       (api)
 *   [TENANT_]OPENAI_API_KEY            → openai          (api)
 *   [TENANT_]FIREWORKS_API_KEY         → fireworks-ai    (api)
 *   [TENANT_]GEMINI_API_KEY            → google          (api)
 *   [TENANT_]GROQ_API_KEY              → groq            (api)
 *   [TENANT_]OPENROUTER_API_KEY        → openrouter      (api)
 *   [TENANT_]DEEPSEEK_API_KEY          → deepseek        (api)
 *   [TENANT_]TOGETHER_API_KEY          → together        (api)
 *   [TENANT_]ZAI_API_KEY               → zai-coding-plan (api)
 *   [TENANT_]ZAI_CODING_PLAN           → zai-coding-plan (api)  (alias)
 *   [TENANT_]OLLAMA_API_KEY            → ollama-cloud    (api)
 *
 * OAuth tokens (written as sentinel, real token stays in env):
 *   OPENAI_OAUTH_REFRESH_TOKEN → openai         (oauth)
 *
 * LiteLLM gateway (T5): when the control plane runs a sandbox through the
 * gateway it injects OPENAI_BASE_URL (the gateway URL) + OPENAI_API_KEY (a
 * short-lived, run-scoped virtual key) and strips all raw provider keys. The
 * OPENAI_API_KEY mapping below then registers the virtual key as the `openai`
 * provider, and the model client honours OPENAI_BASE_URL — so the agent reaches
 * models only through the gateway, never with a raw BYOK secret. See
 * src/lib/litellm.ts + DEVIATIONS.md ("Model credential path").
 */

import { readFileSync, writeFileSync, mkdirSync, chmodSync, renameSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { request as httpReq } from "node:http";

// Single source of truth for the provider → env-var mapping, shared with
// bridge.py via provider_secret_map.json (in the runtime package root).
// Adding a provider means editing only that JSON. Provider-neutral: no default
// provider. The `alias` flag marks an extra env-var name for an existing
// provider (e.g. ZAI_CODING_PLAN); it carries no semantic difference here
// because resolveFromEnv() scans all entries in order regardless.
//
// Resolution is robust to where this script runs from. In tests it runs in
// place at src/.../bin/write-auth.js, so `../provider_secret_map.json` resolves
// directly. In the sandbox it is COPIED to /usr/local/bin/write-auth, so the
// relative path no longer points at the package — there we fall back to the
// runtime root (RUNTIME_DIR override, else /app/agent_coordinator_sandbox_runtime,
// matching entrypoint.py's _RUNTIME_DIR).
function providerSecretMapCandidates() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const runtimeRoot = process.env.RUNTIME_DIR || "/app/agent_coordinator_sandbox_runtime";
  return [
    join(scriptDir, "..", "provider_secret_map.json"),
    join(runtimeRoot, "provider_secret_map.json"),
  ];
}

function loadProviderSecretMap() {
  let lastErr;
  for (const candidate of providerSecretMapCandidates()) {
    try {
      const raw = JSON.parse(readFileSync(candidate, "utf-8"));
      return raw.providers.map((entry) => ({ var: entry.var, provider: entry.provider }));
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `write-auth: could not load provider_secret_map.json from any known location: ${lastErr?.message ?? "unknown error"}`,
  );
}

const API_KEY_MAPPINGS = loadProviderSecretMap();

function buildScanList() {
  const entries = [];
  for (const m of API_KEY_MAPPINGS) {
    entries.push({ var: `TENANT_${m.var}`, provider: m.provider, isTenant: true });
    entries.push({ var: m.var, provider: m.provider, isTenant: false });
  }
  entries.push({
    var: "OPENAI_OAUTH_REFRESH_TOKEN",
    provider: "openai",
    isTenant: false,
    isOAuth: true,
  });
  return entries;
}

const SCAN_LIST = buildScanList();

function apiEntry(key) {
  return { type: "api", key };
}

function oauthEntry(refresh, accountId) {
  const entry = { type: "oauth", refresh: refresh ?? "", access: "", expires: 0 };
  if (accountId) entry.accountId = accountId;
  return entry;
}

function mask(val) {
  if (!val || typeof val !== "string" || val.length < 8) return "***";
  return val.slice(0, 4) + "***" + val.slice(-4);
}

function redact(text) {
  return text.replace(/(key["']?\s*[:=]\s*["']?)([\w\-+/=]{8,})/gi, "$1***")
    .replace(/(refresh["']?\s*[:=]\s*["']?)([\w\-+/=]{8,})/gi, "$1***");
}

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

function resolveFromEnv() {
  const resolved = {};
  const warnings = [];
  let foundCount = 0;
  const providerSeen = new Map();

  for (const entry of SCAN_LIST) {
    const raw = process.env[entry.var];
    if (!raw) continue;

    if (entry.isOAuth) {
      const accountId = process.env.OPENAI_OAUTH_ACCOUNT_ID ?? null;
      resolved[entry.provider] = oauthEntry("managed-by-control-plane", accountId);
      foundCount++;
      continue;
    }

    const prev = providerSeen.get(entry.provider);
    if (prev) {
      if (entry.isTenant) {
        warnings.push(
          `Both TENANT_${entry.var} and ${entry.var} set for provider "${entry.provider}"; ` +
          `TENANT_ takes precedence`
        );
        resolved[entry.provider] = apiEntry(raw);
        providerSeen.set(entry.provider, { varName: entry.var, value: raw });
      } else {
        warnings.push(
          `Both TENANT_${entry.var} and ${entry.var} set for provider "${entry.provider}"; ` +
          `TENANT_ takes precedence`
        );
      }
    } else {
      resolved[entry.provider] = apiEntry(raw);
      providerSeen.set(entry.provider, { varName: entry.var, value: raw });
      foundCount++;
    }
  }

  return { resolved, warnings, foundCount };
}

function cleanupStale(existing) {
  const backedProviders = new Set();
  for (const m of API_KEY_MAPPINGS) {
    if (process.env[`TENANT_${m.var}`] || process.env[m.var]) {
      backedProviders.add(m.provider);
    }
  }
  if (process.env.OPENAI_OAUTH_REFRESH_TOKEN) {
    backedProviders.add("openai");
  }

  const cleaned = {};
  const kept = {};

  for (const [provider, entry] of Object.entries(existing)) {
    if (entry.type === "oauth") {
      kept[provider] = entry;
    } else if (entry.type === "api" && !backedProviders.has(provider)) {
      cleaned[provider] = entry;
    } else {
      kept[provider] = entry;
    }
  }

  return { cleaned, kept };
}

function smokeTest(smokeModel, resolved) {
  const [providerId, ...rest] = smokeModel.split("/");
  const modelId = rest.join("/");
  if (!providerId || !modelId) {
    console.error(`write-auth: invalid model "${redact(smokeModel)}" — use "provider/model" format`);
    process.exit(1);
  }

  const providerEntry = resolved[providerId];
  if (!providerEntry) {
    console.error(`write-auth: provider "${providerId}" has no credentials in auth.json`);
    process.exit(1);
  }

  const ocPort = process.env.OPENCODE_PORT || "4096";
  const base = `http://localhost:${ocPort}`;
  const start = Date.now();

  httpReq(`${base}/session`, { method: "POST", headers: { "Content-Type": "application/json" } }, (createRes) => {
    let createData = "";
    createRes.on("data", (c) => { createData += c; });
    createRes.on("end", () => {
      let sessionId;
      try { sessionId = JSON.parse(createData).id; } catch {}
      if (!sessionId) {
        console.log(`write-auth: smoke test ✗ FAIL — could not create session`);
        console.log(`  Raw: ${redact(createData.slice(0, 200))}`);
        process.exit(1);
        return;
      }

      const promptBody = JSON.stringify({
        parts: [{ type: "text", text: "Reply with one word: pong" }],
        model: { providerID: providerId, modelID: modelId },
      });

      httpReq(
        `${base}/session/${sessionId}/prompt_async`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
        (promptRes) => {
          let promptData = "";
          promptRes.on("data", (c) => { promptData += c; });
          promptRes.on("end", () => {
            const elapsed = Date.now() - start;
            try {
              const j = JSON.parse(promptData);
              const ok = j.success !== false;
              const text = (j.parts || []).map((p) => p.text || "").join("").trim();
              console.log(`write-auth: smoke test ${ok ? "✓ PASS" : "✗ FAIL"} (${elapsed}ms)`);
              console.log(`  Provider: ${providerId}`);
              if (text) console.log(`  Response: ${redact(text.slice(0, 200))}`);
              process.exit(ok ? 0 : 1);
            } catch {
              console.log(`write-auth: smoke test ? UNKNOWN (${elapsed}ms)`);
              console.log(`  Raw: ${redact(promptData.slice(0, 200))}`);
              process.exit(1);
            }
          });
        },
      ).on("error", (err) => {
        console.error(`write-auth: smoke test ✗ FAIL — ${err.message}`);
        process.exit(1);
      }).end(promptBody);
    });
  }).on("error", (err) => {
    console.error(`write-auth: smoke test ✗ FAIL — ${err.message}`);
    process.exit(1);
  }).end("{}");
}

function main() {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    console.log(`write-auth — Rebuild auth.json from environment variables

Usage:
  write-auth                     rebuild auth.json (merge)
  write-auth --dry-run           preview changes (no write)
  write-auth --cleanup           remove stale API entries not in env
  write-auth --smoke <model>     rebuild + send test prompt (e.g. anthropic/claude-sonnet-4)
  write-auth --help              show help

TENANT_ prefix:
  Variables prefixed with TENANT_ take precedence over unprefixed forms.
  Example: TENANT_FIREWORKS_API_KEY beats FIREWORKS_API_KEY.

Cleanup:
  --cleanup removes API-key entries from auth.json that have no matching
  env var.  OAuth entries are always preserved.

Supported vars ([TENANT_] prefix optional):
${API_KEY_MAPPINGS.map((m) => `  [TENANT_]${m.var}  →  ${m.provider}`).join("\n")}
  OPENAI_OAUTH_REFRESH_TOKEN → openai (oauth)
`);
    return;
  }

  const dryRun = args.includes("--dry-run");
  const doCleanup = args.includes("--cleanup");
  const smokeIdx = args.indexOf("--smoke");
  const smokeModel = smokeIdx !== -1 && args[smokeIdx + 1] ? args[smokeIdx + 1] : null;

  const filePath = authJsonPath();
  const existing = readExisting(filePath);

  const { resolved: envEntries, warnings, foundCount } = resolveFromEnv();

  for (const w of warnings) {
    console.error(`write-auth: WARNING: ${w}`);
  }

  const resolved = { ...existing, ...envEntries };

  let staleRemoved = {};
  if (doCleanup) {
    const result = cleanupStale(existing);
    staleRemoved = result.cleaned;
    const merged = { ...result.kept, ...envEntries };
    for (const k of Object.keys(merged)) {
      if (!merged[k]) delete merged[k];
    }
    for (const k of Object.keys(resolved)) {
      delete resolved[k];
    }
    Object.assign(resolved, merged);
  }

  let changedCount = 0;
  for (const [provider, entry] of Object.entries(resolved)) {
    const oldStr = JSON.stringify(existing[provider] ?? null);
    const newStr = JSON.stringify(entry);
    if (oldStr !== newStr) changedCount++;
  }

  if (dryRun) {
    console.log(`write-auth [dry-run]`);
    console.log(`  File: ${filePath}`);
    console.log(`  Found ${foundCount} variable(s) from env`);
    console.log(`  ${changedCount} entry/entries would change`);
    if (doCleanup && Object.keys(staleRemoved).length > 0) {
      console.log(`  ${Object.keys(staleRemoved).length} stale entry/entries would be removed:`);
      for (const k of Object.keys(staleRemoved)) {
        console.log(`    - ${k}`);
      }
    }
    for (const key of Object.keys(resolved)) {
      const e = resolved[key];
      const summary = e.type === "api"
        ? `api key=${mask(e.key)}`
        : `${e.type} refresh=${mask(e.refresh)}`;
      console.log(`  ${key}: ${summary}`);
    }
    return;
  }

  if (Object.keys(resolved).length === 0 && !existsSync(filePath)) {
    console.log("write-auth: no providers found and no existing auth.json — nothing to do");
    return;
  }

  writeAtomically(filePath, resolved);
  const count = Object.keys(resolved).length;
  console.log(`write-auth: ${count} provider(s) written to ${filePath}`);
  if (changedCount > 0) {
    console.log(`write-auth: ${changedCount} entry/entries updated`);
  }
  if (doCleanup && Object.keys(staleRemoved).length > 0) {
    console.log(`write-auth: ${Object.keys(staleRemoved).length} stale entry/entries removed`);
  }

  if (smokeModel) {
    smokeTest(smokeModel, resolved);
    return;
  }
}

main();
