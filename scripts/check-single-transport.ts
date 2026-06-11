/**
 * Single-transport guard (T1 — design §0.4: "one WS transport, not two parallel
 * stacks"). The naive `createWebSocketTransport` from `packages/acp-client` ends
 * the ACP readable on a socket close — it has NO reconnect/replay. ACP must run
 * over the DURABLE transport (`durableAcpStream` + `DurableFrameTransport`), never
 * the raw one. This forbids importing the naive transport anywhere under `src/`.
 *
 * Fails the build (exit 1) on violation. Run: `npx tsx scripts/check-single-transport.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const REPO_ROOT = join(import.meta.dirname, "..");
const SRC = join(REPO_ROOT, "src");
const norm = (p: string): string => p.split(sep).join("/");

// The naive ACP WS transport that skips the durable layer.
const FORBIDDEN = ["createWebSocketTransport", "acp-client/src/ws-transport", "acp-client/dist/ws-transport"];

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(p));
    else if (entry.name.endsWith(".ts")) out.push(p);
  }
  return out;
}

const violations: { file: string; needle: string }[] = [];
for (const abs of tsFiles(SRC)) {
  // Only real IMPORT lines count — a doc-comment mentioning the naive transport
  // (e.g. "the durable replacement for createWebSocketTransport") is not a violation.
  for (const raw of readFileSync(abs, "utf8").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("//") || line.startsWith("*") || line.startsWith("/*")) continue;
    if (!(line.startsWith("import") || line.includes("require("))) continue;
    for (const needle of FORBIDDEN) {
      if (line.includes(needle)) violations.push({ file: norm(relative(REPO_ROOT, abs)), needle });
    }
  }
}

if (violations.length > 0) {
  console.error(
    "Single-transport violation: ACP must run over the DURABLE transport\n" +
      "(durableAcpStream + DurableFrameTransport), never the naive acp-client WS transport.\n",
  );
  for (const v of violations) console.error(`  ${v.file}  references "${v.needle}"`);
  process.exit(1);
}

console.log("single-transport: OK — no naive ACP WS transport imported under src/.");
