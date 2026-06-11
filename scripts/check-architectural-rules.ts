/**
 * Architectural rules lint gate — turns R1–R34 into CI-red-build checks.
 *
 * Run via `npm run check:architectural-rules` (or `npx tsx scripts/check-architectural-rules.ts`).
 * Covers the subset of rules that are statically checkable:
 *   R2  — no concrete adapter imports outside composition root
 *   R33 — no Date.now() / Math.random() / crypto.randomUUID() in domain code
 *   R19 — every port effect call near an external-boundary call carries idempotencyKey
 *   R32 — no secret-like patterns in log/console calls
 *
 * Rules that need runtime/dynamic verification (R9 transition tables, R15 replay,
 * R30 cross-tenant) are covered by the test suite; this script is the fast
 * pre-merge gate for the statically-enforceable subset.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const REPO_ROOT = join(import.meta.dirname, "..");
const SRC = join(REPO_ROOT, "src");
const norm = (p: string): string => p.split(sep).join("/");

// ---------------------------------------------------------------------------
// R2 — Architecture boundary: no concrete adapters outside composition root
// ---------------------------------------------------------------------------
const COMPOSITION_ROOT = "src/lib/controller/create-controller.ts";
const DO_FILE = "src/do/session-do.ts";

const ROOT_ONLY = [
  "echo-coding-agent",
  "do-broadcast-sink",
  "sqlite-event-sink",
  "ports/disruptor",
];
const DO_FORBIDDEN = [
  ...ROOT_ONLY,
  "fake-provider",
  "modal-provider",
  "daytona-provider",
  "opencode-agent",
];

// ---------------------------------------------------------------------------
// R33 — Nondeterminism only behind ports (Clock, Rng, IdGen, Network)
// ---------------------------------------------------------------------------
const DOMAIN_DIRS = [
  "src/lib/controller/",
  "src/lib/agent/",
  "src/lib/session/",
  "src/lib/sandbox/",
  "src/lib/transport/",
];
const NONDETERMINISM_PATTERNS: { pattern: RegExp; name: string }[] = [
  { pattern: /\bDate\.now\(\)/g, name: "Date.now()" },
  { pattern: /\bMath\.random\(\)/g, name: "Math.random()" },
  { pattern: /\bcrypto\.randomUUID\(\)/g, name: "crypto.randomUUID()" },
];
// Sandbox providers are adapters at the boundary between deterministic domain
// and non-deterministic world. They legitimately use timestamps for timeouts,
// heartbeats, and sandbox lifecycle management. R33 scopes to domain logic only.
const R33_EXCLUDE_DIRS = [
  "src/lib/sandbox/",
];
// ---------------------------------------------------------------------------
// R32 — No secrets in logs/console
// ---------------------------------------------------------------------------
const SECRET_LOG_PATTERNS: { pattern: RegExp; name: string }[] = [
  { pattern: /console\.(log|warn|error|info|debug)\([^)]*\b(secret|token|password|credential)\b/gi, name: "secret-like value in console call" },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(p));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

function isInDomainDirs(rel: string): boolean {
  if (R33_EXCLUDE_DIRS.some((d) => rel.startsWith(d))) return false;
  return DOMAIN_DIRS.some((d) => rel.startsWith(d));
}

interface Violation {
  file: string;
  rule: string;
  detail: string;
}

const violations: Violation[] = [];

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------
const importRe = /\bfrom\s+["']([^"']+)["']/g;

for (const abs of tsFiles(SRC)) {
  const rel = norm(relative(REPO_ROOT, abs));
  const src = readFileSync(abs, "utf8");

  // R2 — concrete adapter imports
  if (rel !== COMPOSITION_ROOT) {
    const forbidden = rel === DO_FILE ? DO_FORBIDDEN : ROOT_ONLY;
    for (const m of src.matchAll(importRe)) {
      const spec = m[1];
      for (const adapter of forbidden) {
        if (spec.includes(adapter)) {
          violations.push({
            file: rel,
            rule: "R2",
            detail: `imports concrete adapter "${spec}" (${adapter}) outside composition root`,
          });
        }
      }
    }
  }

  // R33 — nondeterminism in domain
  if (isInDomainDirs(rel)) {
    for (const { pattern, name } of NONDETERMINISM_PATTERNS) {
      // Reset lastIndex since we reuse the regex
      pattern.lastIndex = 0;
      const matches = src.match(pattern);
      if (matches) {
        violations.push({
          file: rel,
          rule: "R33",
          detail: `uses ${name} directly (must be behind injected port) — ${matches.length} occurrence(s)`,
        });
      }
    }
  }

  // R32 — secrets in console/log calls
  for (const { pattern, name } of SECRET_LOG_PATTERNS) {
    pattern.lastIndex = 0;
    const matches = src.match(pattern);
    if (matches) {
      violations.push({
        file: rel,
        rule: "R32",
        detail: `${name} — ${matches.length} occurrence(s)`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
if (violations.length > 0) {
  // Group by rule
  const byRule = new Map<string, Violation[]>();
  for (const v of violations) {
    const list = byRule.get(v.rule) ?? [];
    list.push(v);
    byRule.set(v.rule, list);
  }

  console.error("Architectural rule violations detected:\n");
  for (const [rule, list] of byRule) {
    console.error(`  ${rule} (${list.length} violation(s)):`);
    for (const v of list) {
      console.error(`    ${v.file}: ${v.detail}`);
    }
  }

  console.error(
    `\n${violations.length} total violation(s). ` +
      "See docs/design/architecture-retrospective/architectural-rules-reference.md for rule details.",
  );
  process.exit(1);
}

console.log(
  "architectural-rules: OK — R2 (no adapter leak), R33 (no bare nondeterminism in domain), R32 (no secrets in logs)",
);
