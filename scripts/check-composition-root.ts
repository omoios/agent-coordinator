/**
 * Composition-root guard (enforcement over prose — L-002 / fault-catalog F5).
 *
 * Architectural rule (.opencode/rules/architectural-rules.md:12-14,
 * docs/design/architecture-retrospective/registry-governance.md §3): the
 * controller's concrete adapters are constructed in EXACTLY ONE module —
 * src/lib/controller/create-controller.ts. No other src/ file may import them;
 * the SessionDO and everything else routes through buildControllerRuntime().
 *
 * Fails the build (exit 1) on violation. Run via `npm run check:composition-root`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const REPO_ROOT = join(import.meta.dirname, "..");
const SRC = join(REPO_ROOT, "src");

const norm = (p: string): string => p.split(sep).join("/");
const COMPOSITION_ROOT = "src/lib/controller/create-controller.ts";
const DO_FILE = "src/do/session-do.ts";

// Modules only the composition root may import (the controller's concrete
// adapters + fault decorators). These are imported nowhere else in src/ today.
const ROOT_ONLY = ["echo-coding-agent", "do-broadcast-sink", "sqlite-event-sink", "ports/disruptor"];
// The SessionDO must additionally never import ANY sandbox/agent concrete
// adapter — it routes through buildControllerRuntime(). (fake-provider /
// modal-provider / daytona-provider are scoped to the DO so the pre-existing
// dead selectProvider in sandbox/registry.ts is not flagged here.)
const DO_FORBIDDEN = [
  ...ROOT_ONLY,
  "fake-provider",
  "modal-provider",
  "daytona-provider",
  "opencode-agent",
];

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(p));
    else if (entry.name.endsWith(".ts")) out.push(p);
  }
  return out;
}

const importRe = /\bfrom\s+["']([^"']+)["']/g;
const violations: { file: string; spec: string; adapter: string }[] = [];

for (const abs of tsFiles(SRC)) {
  const rel = norm(relative(REPO_ROOT, abs));
  if (rel === COMPOSITION_ROOT) continue;
  const forbidden = rel === DO_FILE ? DO_FORBIDDEN : ROOT_ONLY;
  const src = readFileSync(abs, "utf8");
  for (const m of src.matchAll(importRe)) {
    const spec = m[1];
    for (const adapter of forbidden) {
      if (spec.includes(adapter)) violations.push({ file: rel, spec, adapter });
    }
  }
}

if (violations.length > 0) {
  console.error(
    "Composition-root violation: concrete controller adapters must be imported\n" +
      `ONLY in ${COMPOSITION_ROOT}. Route construction through buildControllerRuntime().\n`,
  );
  for (const v of violations) {
    console.error(`  ${v.file}  imports "${v.spec}"  (adapter: ${v.adapter})`);
  }
  process.exit(1);
}

console.log(
  `composition-root: OK — no concrete controller adapter imported outside ${COMPOSITION_ROOT}`,
);
