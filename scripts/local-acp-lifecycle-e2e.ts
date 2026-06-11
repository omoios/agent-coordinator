/**
 * LIVE SANDBOX LIFECYCLE E2E — the session-owned create -> ready -> stop ->
 * destroy flow through the control plane, against a REAL local process, with
 * secrets auto-injected on create. Zero cloud dependencies.
 *
 *   npx tsx scripts/local-acp-lifecycle-e2e.ts
 *
 * AcpControlPlane (the SessionDO's local twin) owns a SandboxFactory that builds
 * a LocalProcessProvider wired to its own dial-back URL. `createSandbox`:
 *   provision (id + tenant) -> provider.create (REAL OS process, isolated workdir)
 *     -> bind the SandboxFiles seam -> auto-inject the tenant's secrets as .env
 * We then read .env off disk, check the provider FSM status, stop (-> completed),
 * and destroy (process killed + dir removed). Opt-in; not part of `npm test`
 * (deterministic twin: test/node/acp-control-plane-lifecycle.test.ts).
 */
import { mkdtempSync, existsSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AcpControlPlane } from "../src/lib/sandbox/local-bridge/acp-control-plane";
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider";
import { FakeSecrets } from "../src/lib/secrets/fake-secrets";
import { parseRunContract } from "../src/contracts/agent-run-contract";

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

  try {
    workdirRoot = mkdtempSync(join(tmpdir(), "acp-lifecycle-e2e-"));
    stage("workdir", workdirRoot);

    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "tenant-local", key: "GITHUB_TOKEN" }, "ghp_v1");
    await secrets.set({ tenantId: "tenant-local", key: "NPM_TOKEN" }, "npm_v1");

    // Control plane owns the factory: it builds the provider wired to its own URL.
    cp = await AcpControlPlane.start({
      secrets,
      sandboxFactory: (controlPlaneUrl) => {
        provider = new LocalProcessProvider({
          controlPlaneUrl,
          workdirRoot,
          command: "node",
          args: ["-e", "setInterval(() => {}, 1_000_000_000)"],
        });
        return { provider, files: provider };
      },
    });
    stage("control plane", `up at ${cp.url}; factory wired`);

    // ── create: provision + spawn REAL process + bind + auto-inject ──────────
    const runId = `run-${Date.now()}`;
    const { provisioned, handle, injection } = await cp.createSandbox({ contract: makeContract(runId) });
    assert(handle.sandboxId === provisioned.sandboxId, "provider must honor the control-plane id");
    assert(provider !== undefined, "factory must have built the provider");
    const proc = provider.processFor(handle.sandboxId);
    assert(proc && typeof proc.pid === "number" && proc.pid > 0, "real sandbox process must be alive");
    assert(injection !== null && injection.injected.length === 2, "create must auto-inject both tenant keys");
    stage("create", `${handle.sandboxId.slice(0, 12)}… pid=${proc.pid}; injected=[${injection!.injected.join(", ")}]`);

    // ── ready: provider FSM status ───────────────────────────────────────────
    const status = await cp.sandboxStatus(provisioned.sandboxId);
    assert(status.state === "running", `expected running, got ${status.state}`);
    stage("ready", `provider FSM = ${status.state}`);

    // ── verify the auto-injected .env on the live sandbox dir ────────────────
    const envPath = join(workdirRoot, handle.sandboxId, ".env");
    assert(existsSync(envPath), `.env must exist on create: ${envPath}`);
    const env = readFileSync(envPath, "utf8");
    assert(env.includes('GITHUB_TOKEN="ghp_v1"'), '.env must carry GITHUB_TOKEN');
    assert(env.includes('NPM_TOKEN="npm_v1"'), '.env must carry NPM_TOKEN');
    stage("verify", "live .env present at boot (auto-injected)");

    // ── stop -> completed ────────────────────────────────────────────────────
    await cp.stopSandbox(provisioned.sandboxId);
    assert((await cp.sandboxStatus(provisioned.sandboxId)).state === "completed", "stop must reach completed");
    stage("stop", "provider FSM = completed");

    // ── destroy: process killed + dir removed + state dropped ────────────────
    await cp.destroySandbox(provisioned.sandboxId);
    assert(!existsSync(join(workdirRoot, handle.sandboxId)), "destroy must remove the sandbox dir");
    let threw = false;
    try {
      await cp.sandboxStatus(provisioned.sandboxId);
    } catch {
      threw = true;
    }
    assert(threw, "status of a destroyed sandbox must throw");
    stage("destroy", "process killed, dir removed, state dropped");

    console.log("\nLIVE SANDBOX LIFECYCLE E2E OK");
  } finally {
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
    console.error("LIVE SANDBOX LIFECYCLE E2E FAILED:", (err as Error)?.message ?? err);
    process.exit(1);
  });
