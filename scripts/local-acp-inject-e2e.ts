/**
 * LIVE CONTROL-PLANE SECRET INJECTION E2E — proves the P3 trigger end to end
 * against a REAL local sandbox process, with zero cloud dependencies.
 *
 *   npx tsx scripts/local-acp-inject-e2e.ts
 *
 * This is the on-the-fly path through the LIVE control plane (not the bare
 * orchestrator of local-secret-injection-e2e.ts):
 *
 *   AcpControlPlane (node WS server, the SessionDO's local twin) holds a
 *   SecretsManager (FakeSecrets here; PgSecretsManager in prod)
 *     → provisionSandbox({ tenantId }) mints the sandbox id + tenant binding
 *     → LocalProcessProvider spawns a REAL long-lived OS process in an isolated
 *       per-sandbox working dir (no agent binary needed)
 *     → cp.bindSandboxFiles(id, provider, handle) registers the delivery seam
 *       (the LocalProcessProvider is itself the SandboxFiles adapter)
 *     → cp.injectSecrets(id, keys) resolves the tenant's secrets and writes a
 *       dotenv file INTO the running sandbox's working dir
 *
 * We then read `.env` straight off disk to prove it landed in the live box, and
 * re-inject after a rotation to prove freshness. Opt-in; not part of `npm test`
 * (the deterministic twin is test/node/acp-control-plane-inject.test.ts).
 */
import { mkdtempSync, existsSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AcpControlPlane } from "../src/lib/sandbox/local-bridge/acp-control-plane";
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider";
import { FakeSecrets } from "../src/lib/secrets/fake-secrets";
import { parseRunContract } from "../src/contracts/agent-run-contract";
import type { SandboxHandle } from "../src/lib/sandbox/provider";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED — ${msg}`);
}
function stage(n: string, detail: string): void {
  console.log(`  ▸ ${n.padEnd(18)} ${detail}`);
}

function makeContract(runId: string) {
  return parseRunContract({
    tenantId: "tenant-local",
    workspaceId: "acme/web",
    runId,
    repo: { id: "acme/web", fullName: "acme/web", baseBranch: "main", workingBranch: `agent/${runId}` },
    environment: { id: "env-local", name: "local", profileId: "prof-1" },
    model: { gateway: "litellm", baseUrl: "https://gateway.local", defaultRoute: "openai/gpt-4o", allowedRoutes: ["openai/gpt-4o"] },
    policy: { maxRuntimeSeconds: 3600, maxSpendCents: null },
    observability: { traceId: `trace-${runId}` },
    principal: { userId: "u_local" },
  });
}

async function main(): Promise<void> {
  let workdirRoot = "";
  let cp: AcpControlPlane | undefined;
  let provider: LocalProcessProvider | undefined;
  let handle: SandboxHandle | undefined;

  try {
    workdirRoot = mkdtempSync(join(tmpdir(), "acp-inj-e2e-"));
    stage("workdir", workdirRoot);

    // 1. Control plane holds the secrets store + provisions the sandbox/tenant.
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "tenant-local", key: "GITHUB_TOKEN" }, "ghp_v1");
    await secrets.set({ tenantId: "tenant-local", key: "NPM_TOKEN" }, "npm_v1");
    cp = await AcpControlPlane.start({ secrets });
    const prov = cp.provisionSandbox({ tenantId: "tenant-local" });
    stage("control plane", `up at ${prov.controlPlaneUrl}; provisioned ${prov.sandboxId.slice(0, 12)}… (tenant-local)`);

    // 2. Real long-lived sandbox process in an isolated workdir (no agent binary).
    provider = new LocalProcessProvider({
      controlPlaneUrl: prov.controlPlaneUrl,
      workdirRoot,
      command: "node",
      args: ["-e", "setInterval(() => {}, 1_000_000_000)"],
    });
    handle = await provider.create(makeContract(prov.sessionId), {
      sandboxAuthToken: prov.sandboxAuthToken,
      timeoutSeconds: 180,
      settings: { sandboxId: prov.sandboxId },
    });
    assert(handle.sandboxId === prov.sandboxId, "provider must honor the control-plane sandbox id");
    const proc = provider.processFor(handle.sandboxId);
    assert(proc && typeof proc.pid === "number" && proc.pid > 0, "sandbox process must be alive");
    stage("sandbox", `${handle.sandboxId.slice(0, 12)}… pid=${proc.pid}`);

    // 3. Bind the delivery seam (LocalProcessProvider IS the SandboxFiles).
    cp.bindSandboxFiles(prov.sandboxId, provider, handle);
    stage("bind", "files seam bound to the live provider");

    // 4. LIVE injection through the control plane.
    const res = await cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN", "NPM_TOKEN", "ABSENT_KEY"]);
    stage("inject", `path=${res.path} injected=[${res.injected.join(", ")}] missing=[${res.missing.join(", ")}]`);
    assert(res.path === ".env", "default path must be .env");
    assert(res.injected.length === 2, "must inject exactly the two present keys");
    assert(res.missing.length === 1 && res.missing[0] === "ABSENT_KEY", "absent key must be reported missing");

    // 5. Read .env straight off the live sandbox's working dir.
    const envPath = join(workdirRoot, handle.sandboxId, ".env");
    assert(existsSync(envPath), `.env must exist in the live sandbox dir: ${envPath}`);
    const env1 = readFileSync(envPath, "utf8");
    assert(env1.includes('GITHUB_TOKEN="ghp_v1"'), '.env must contain GITHUB_TOKEN="ghp_v1"');
    assert(env1.includes('NPM_TOKEN="npm_v1"'), '.env must contain NPM_TOKEN="npm_v1"');
    assert(!env1.includes("ABSENT_KEY"), "absent key must not appear");
    stage("verify", "live .env carries the freshly-injected secrets");

    // 6. Rotate + re-inject → freshness (the running box gets the new value).
    await secrets.set({ tenantId: "tenant-local", key: "GITHUB_TOKEN" }, "ghp_v2");
    await cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"]);
    const env2 = readFileSync(envPath, "utf8");
    assert(env2.includes('GITHUB_TOKEN="ghp_v2"'), "re-injection must reflect the rotated value");
    assert(!env2.includes("ghp_v1"), "stale value must be gone after re-injection");
    stage("rotate", "re-injection delivered the rotated value (no staleness)");

    console.log("\nLIVE CONTROL-PLANE SECRET INJECTION E2E OK");
  } finally {
    try {
      if (provider && handle) await provider.destroy(handle);
    } catch {
      /* best-effort */
    }
    await cp?.close().catch(() => {});
    try {
      if (workdirRoot && existsSync(workdirRoot)) rmSync(workdirRoot, { recursive: true, force: true });
    } catch {
      /* best-effort */
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("LIVE CONTROL-PLANE SECRET INJECTION E2E FAILED:", (err as Error)?.message ?? err);
    process.exit(1);
  });
