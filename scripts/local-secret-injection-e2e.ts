/**
 * LOCAL SECRET INJECTION E2E — proves on-the-fly secret injection into a real
 * local sandbox process working directory via the SecretsManager port (P1) and
 * SandboxFiles seam (P2), with zero cloud dependencies.
 *
 *   npx tsx scripts/local-secret-injection-e2e.ts
 *
 * Flow:
 *   mkdtemp → LocalProcessProvider (real node process) → FakeSecrets →
 *   injectSecretsIntoSandbox → verify .env in sandbox dir → destroy → verify cleanup.
 */
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

// MINIMAL_CONTRACT / MINIMAL_OPTS from the conformance suite, duplicated here
// because that file imports vitest (breaks outside `vitest run`).
// These are the same values as test/sandbox/provider-conformance-suite.ts.
const MINIMAL_CONTRACT = {
  tenantId: "fc_tenant",
  workspaceId: "fc_ws",
  runId: "fc_run",
  repo: { id: "repo_1", fullName: "conformance/repo", baseBranch: "main", workingBranch: "agent/fc_run" },
  environment: { id: "env_1", name: "default", profileId: "profile_1", setupCommands: [], testCommands: [] },
  model: {
    gateway: "litellm",
    baseUrl: "https://litellm.conformance",
    defaultRoute: "openai/gpt-4o",
    allowedRoutes: ["openai/gpt-4o"],
  },
  policy: { allowedPaths: [], blockedPaths: [], requireApprovalFor: [], maxRuntimeSeconds: 180, maxSpendCents: 50 },
  observability: { traceId: "trace_fc", logLevel: "normal", retainPrompts: false },
} as const;

const MINIMAL_OPTS = { sandboxAuthToken: "fc-auth-token", timeoutSeconds: 180 } as const;
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider";
import type { SandboxHandle } from "../src/lib/sandbox/provider";
import { FakeSecrets } from "../src/lib/secrets/fake-secrets";
import { injectSecretsIntoSandbox } from "../src/lib/secrets/inject-secrets";

// ── Helpers ──────────────────────────────────────────────────────────────────

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED — ${msg}`);
}

function stage(n: string, detail: string): void {
  console.log(`  ▸ ${n.padEnd(18)} ${detail}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  let workdirRoot = "";
  let provider: LocalProcessProvider | undefined;
  let handle: SandboxHandle | undefined;

  try {
    // 1. Temp working directory root
    workdirRoot = mkdtempSync(join(tmpdir(), "inj-e2e-"));
    stage("workdir", workdirRoot);

    // 2. Provider — real long-lived node process (no control plane needed)
    provider = new LocalProcessProvider({
      controlPlaneUrl: "ws://unused",
      workdirRoot,
      command: "node",
      args: ["-e", "setInterval(() => {}, 1_000_000_000)"],
    });
    stage("provider", "LocalProcessProvider instantiated");

    // 3. Create sandbox → handle with real pid
    handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
    stage("sandbox", handle.sandboxId);

    const proc = provider.processFor(handle.sandboxId);
    assert(proc !== undefined, "processFor must return a process");
    assert(typeof proc.pid === "number" && proc.pid > 0, `pid must be > 0, got ${proc.pid}`);
    stage("pid", String(proc.pid));

    const sandboxDir = join(workdirRoot, handle.sandboxId);
    assert(existsSync(sandboxDir), `sandbox dir must exist: ${sandboxDir}`);

    // 4. FakeSecrets — seed two tokens for tenant "t1"
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "t1", key: "GITHUB_TOKEN" }, "ghp_REAL");
    await secrets.set({ tenantId: "t1", key: "NPM_TOKEN" }, "npm_REAL");
    stage("secrets", "GITHUB_TOKEN + NPM_TOKEN seeded");

    // 5. Inject secrets into .env inside the sandbox
    const result = await injectSecretsIntoSandbox({
      secrets,
      files: provider,
      handle,
      tenantId: "t1",
      keys: ["GITHUB_TOKEN", "NPM_TOKEN"],
    });
    stage("injected", `${result.injected.length} keys (${result.injected.join(", ")})`);
    assert(result.path === ".env", `path must be .env, got ${result.path}`);
    assert(result.injected.length === 2, "must inject 2 keys");
    assert(result.missing.length === 0, "must have no missing keys");

    // 6. Verify .env content from inside the sandbox working dir
    const envContent = execFileSync("node", [
      "-e",
      "process.stdout.write(require('fs').readFileSync('.env','utf8'))",
    ], { cwd: sandboxDir, encoding: "utf8" });
    assert(envContent.includes(`GITHUB_TOKEN="ghp_REAL"`), '.env must contain GITHUB_TOKEN="ghp_REAL"');
    assert(envContent.includes(`NPM_TOKEN="npm_REAL"`), '.env must contain NPM_TOKEN="npm_REAL"');
    stage("verify", ".env content matches — GITHUB_TOKEN + NPM_TOKEN present");

    // 7. Destroy provider → kills process + removes dir
    await provider.destroy(handle);
    assert(!existsSync(sandboxDir), `sandbox dir must be removed after destroy: ${sandboxDir}`);
    stage("cleanup", "process killed + sandbox dir removed");

    console.log("\nLOCAL SECRET INJECTION E2E OK");
    // Return normally so finally block runs for workdirRoot cleanup
  } finally {
    // Always attempt cleanup regardless of success or failure
    try {
      if (provider && handle) {
        await provider.destroy(handle);
      }
    } catch {
      // Best-effort
    }
    try {
      if (workdirRoot && existsSync(workdirRoot)) {
        rmSync(workdirRoot, { recursive: true, force: true });
      }
    } catch {
      // Best-effort
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("LOCAL SECRET INJECTION E2E FAILED");
    console.error(err);
    process.exit(1);
  });
