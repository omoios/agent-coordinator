/**
 * Adapter-coverage tripwire (enforcement over prose — sibling of the registry
 * bijection in test/ports/conformance-registry.test.ts).
 *
 * The registry test proves every PORT has a FAKE. This proves every REAL adapter
 * is either run through a conformance suite OR carries a written waiver. Without
 * it, the pre-flight gate stays green while real adapters (Modal, OpenCode,
 * LocalProvider, durable sinks) are never held to their port contract — a false
 * sense of safety (.opencode/rules/architectural-rules.md, fault-catalog F5).
 *
 * An adapter is "covered" when its class name is referenced (outside comments)
 * in a test file whose name contains `conformance` or `golden` — i.e. a suite
 * that executes the shared port contract against it.
 *
 * The gate boundary is REACHABILITY, not existence: an adapter no composition
 * root constructs is dead code in flight — it cannot break production. So:
 *   covered                                   → ✅ green
 *   waived (written reason)                   → 🟡 deliberate deferred debt
 *   reachable from a composition root, but
 *     neither covered nor waived              → ❌ RED BUILD (uncovered adapter went live)
 *   exists but wired nowhere, uncovered       → 🆕 WIP (non-fatal, auto-escalates
 *                                                 to ❌ the moment it is wired in)
 * This lets agents SCAFFOLD adapters freely but never let one GO LIVE uncovered.
 *
 * Fails the build (exit 1) only on a reachable, uncovered, unwaived adapter.
 * Run via `npx tsx scripts/check-adapter-coverage.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { PORT_REGISTRY } from "../src/lib/ports/registry";

const REPO_ROOT = join(import.meta.dirname, "..");
const SRC_LIB = join(REPO_ROOT, "src", "lib");
const TEST = join(REPO_ROOT, "test");
const norm = (p: string): string => p.split(sep).join("/");

// Port interface identifiers we judge coverage for (the registry's port names
// are the implemented-interface names for every real adapter that exists today).
const PORT_INTERFACES = new Set(PORT_REGISTRY.map((p) => p.port));
// Fakes are proven by the registry bijection; disruptors are test doubles. Skip.
const FAKES = new Set(PORT_REGISTRY.map((p) => p.fakeAdapter));

// ── Waivers: a real adapter MAY be uncovered only with a written reason. ──────
// Keep this list honest — each entry is a debt the conformance suite has not yet
// absorbed. LocalProvider + OpenCodeAgent are DELIBERATELY absent: they are the
// "real local loop, no Modal" path, so the build must scream until they are run
// through their contract (provider-conformance / coding-agent-conformance).
const WAIVERS: Readonly<Record<string, string>> = {
  ModalProvider: "cloud provider — deferred to S5-cloud cutover (ADR-0004)",
  DaytonaProvider: "cloud provider — deferred to S5-cloud cutover (ADR-0004)",
  LiteLLMGateway: "model-gateway BYOK work deferred (memory: byok-gateway-deferred)",
  BifrostGateway: "model-gateway BYOK work deferred (memory: byok-gateway-deferred)",
  PgEventSink: "durable sink — S2 landed; EventSink conformance not yet parameterized over durable adapters",
  SqlEventSink: "durable sink — S2 landed; EventSink conformance not yet parameterized over durable adapters",
  DoEventBroadcaster: "DO fan-out wrapper — no standalone port contract yet (covered indirectly by DO tests)",
  DoSqliteSessionState: "S3 landed; SessionStateLog conformance suite not yet built",
  DoWebSocketChannel: "S4 landed; TransportChannel conformance suite not yet built",
};

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(p));
    else if (entry.name.endsWith(".ts")) out.push(p);
  }
  return out;
}

// ── 1. Discover real adapters: `export class X implements <PortInterface>`. ───
const classRe = /export\s+class\s+(\w+)\s+implements\s+(\w+)/g;
type Adapter = { cls: string; port: string; file: string };
const realAdapters: Adapter[] = [];
const adaptersByPort = new Map<string, Set<string>>();

for (const abs of tsFiles(SRC_LIB)) {
  const rel = norm(relative(REPO_ROOT, abs));
  if (rel.includes("ports/disruptor")) continue; // test doubles
  const src = readFileSync(abs, "utf8");
  for (const m of src.matchAll(classRe)) {
    const [, cls, iface] = m;
    if (!PORT_INTERFACES.has(iface)) continue;
    const set = adaptersByPort.get(iface) ?? new Set();
    set.add(cls);
    adaptersByPort.set(iface, set);
    if (FAKES.has(cls)) continue; // proven by the registry bijection
    realAdapters.push({ cls, port: iface, file: rel });
  }
}

// ── 2. Collect class names referenced (outside comments) in conformance/golden
//       test files. That reference == "this adapter is run through a contract". ─
const covered = new Set<string>();
for (const abs of tsFiles(TEST)) {
  const name = abs.toLowerCase();
  if (!(name.includes("conformance") || name.includes("golden"))) continue;
  const lines = readFileSync(abs, "utf8").split("\n");
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) continue;
    for (const a of realAdapters) {
      if (new RegExp(`\\b${a.cls}\\b`).test(line)) covered.add(a.cls);
    }
  }
}

// ── 3. Reachability: which adapters does a composition root actually construct?
//       (`new X(` in a create-*controller root). That is the live/dead line. ───
const COMPOSITION_ROOTS = [
  "src/lib/controller/create-controller.ts",
  "src/lib/controller/create-local-controller.ts",
];
const reachable = new Set<string>();
for (const rel of COMPOSITION_ROOTS) {
  let src: string;
  try {
    src = readFileSync(join(REPO_ROOT, rel), "utf8");
  } catch {
    continue; // root may not exist yet
  }
  for (const m of src.matchAll(/new\s+(\w+)\s*\(/g)) reachable.add(m[1]);
}

// ── 4. Classify + report. ─────────────────────────────────────────────────────
const coveredList: Adapter[] = [];
const waivedList: Adapter[] = [];
const wip: Adapter[] = [];
const fatal: Adapter[] = [];
for (const a of realAdapters) {
  if (covered.has(a.cls)) coveredList.push(a);
  else if (a.cls in WAIVERS) waivedList.push(a);
  else if (reachable.has(a.cls)) fatal.push(a);
  else wip.push(a);
}

const byPort = (a: Adapter) => `${a.port}.${a.cls}`;
console.log(`adapter-coverage: ${realAdapters.length} real adapters across ${adaptersByPort.size} ports\n`);
console.log(`  ✅ covered by a conformance suite (${coveredList.length}):`);
for (const s of coveredList.map(byPort).sort()) console.log(`     ${s}`);
console.log(`\n  🟡 waived — uncovered with a written reason (${waivedList.length}):`);
for (const a of waivedList) console.log(`     ${byPort(a)}  — ${WAIVERS[a.cls]}`);
console.log(`\n  🆕 WIP — exists but wired into no composition root yet (${wip.length}):`);
for (const a of wip) console.log(`     ${byPort(a)}  (${a.file})  — cover it before it is wired in`);

// ── 5. Registry drift (warnings, non-fatal): a real adapter exists in code but
//       the ledger's realAdapters never named it. The reverse ("ledger lists a
//       class that does not exist yet") is NOT drift — realAdapters is allowed
//       to name unbuilt roadmap adapters (see PortEntry.realAdapters doc). ─────
const drift: string[] = [];
for (const entry of PORT_REGISTRY) {
  const found = adaptersByPort.get(entry.port) ?? new Set();
  for (const a of found) {
    if (a === entry.fakeAdapter) continue;
    if (!entry.realAdapters.includes(a)) {
      drift.push(`  ${entry.port}: code has "${a}" but registry.realAdapters omits it`);
    }
  }
}
if (drift.length) {
  console.log(`\n  ⚠️  registry.realAdapters drift (non-fatal — add the built adapter to the ledger):`);
  for (const d of drift) console.log(d);
}

// ── 6. Verdict — only a REACHABLE uncovered adapter is fatal. ─────────────────
if (fatal.length > 0) {
  console.error(
    `\n❌ ${fatal.length} adapter(s) are WIRED INTO a composition root but have NO` +
      ` conformance coverage and NO waiver:`,
  );
  for (const a of fatal) console.error(`   ${byPort(a)}  (${a.file})`);
  console.error(
    `\nAn uncovered adapter is live. Fix one of:\n` +
      `  • run it through its conformance suite (parameterize provider-conformance,\n` +
      `    or add a runCodingAgentConformanceSuite("${fatal[0].cls}", …) line), OR\n` +
      `  • add a written waiver to WAIVERS in scripts/check-adapter-coverage.ts, OR\n` +
      `  • stop constructing it in the composition root until it is covered.`,
  );
  process.exit(1);
}

console.log(
  `\n✅ adapter-coverage: OK — every adapter wired into a composition root is` +
    ` covered or waived (${wip.length} WIP adapter(s) tracked, not yet wired).`,
);
