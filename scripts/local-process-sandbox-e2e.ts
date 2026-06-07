/**
 * ACCEPTANCE SPEC (Epic-04 / S1) — the green-line for the local-process sandbox,
 * written contract-first. RED today (imports the unbuilt LocalProcessProvider +
 * fake control plane); goes GREEN, unchanged, when S2–S5 land.
 *
 *   npx tsx scripts/local-process-sandbox-e2e.ts
 *
 * What it pins (behavior via the WIRE PROTOCOL only — no peeking at internals):
 *   1. LocalProcessProvider.create() spawns a REAL OS process that hosts the ACP
 *      agent and dials the (fake) control plane over the bridge → `ready`.
 *   2. A prompt streams real agent tokens back as bridge events → terminal
 *      `execution_complete`.
 *   3. THE LOAD-BEARING INVARIANT — "works regardless of what's up": a mid-stream
 *      WS disconnect → reconnect resumes from the last `seq` with ZERO lost and
 *      ZERO duplicated events (critical events re-sent until ack'd + deduped).
 *
 * The fake control plane is the TS inverse of
 * packages/sandbox-runtime/tests/harness/fake_control_plane.py — it speaks the DO
 * side of the bridge so disconnects can be injected DETERMINISTICALLY (a real
 * miniflare DO can't easily drop a socket mid-stream). It validates the
 * `auth_token_hash` + `X-Sandbox-ID` handshake exactly as the DO does.
 *
 * NOTE (contract-first): the precise LocalProcessProvider constructor / CreateOpts
 * shape is locked in S2+S4. This spec asserts BEHAVIOR; if a field name shifts,
 * update the call here — never weaken the reconnect-resume assertion to go green.
 */
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider"; // ← built in S4 (RED until then)
import { startFakeControlPlane } from "../src/lib/sandbox/local-bridge/fake-control-plane"; // ← built in S2 (RED until then)
import { parseRunContract } from "../src/contracts/agent-run-contract";

const stage = (n: string, detail: string) => console.log(`  ▸ ${n.padEnd(18)} ${detail}`);
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED — ${msg}`);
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
  });
}

async function main() {
  console.log("== LOCAL-PROCESS SANDBOX — acceptance spec (Epic-04 green-line) ==\n");

  // ── The control plane pre-provisions the sandbox identity (mirrors the DO
  //    storing auth_token_hash in sandbox_state BEFORE spawn, session-do.ts:2517-2530).
  const cp = await startFakeControlPlane();
  const { sandboxId, sessionId, sandboxAuthToken, controlPlaneUrl } = cp.provisionSandbox();
  stage("control plane", `up at ${controlPlaneUrl}; provisioned sandbox ${sandboxId.slice(0, 12)}…`);

  const provider = new LocalProcessProvider({ controlPlaneUrl });
  const runId = sessionId; // run == session (1:1): the runtime dials /api/sessions/{runId}/ws, which must equal the provisioned sessionId

  try {
    // ── 1. SPAWN + DIAL-BACK ────────────────────────────────────────────────
    const handle = await provider.create(makeContract(runId), {
      sandboxAuthToken,
      timeoutSeconds: 180,
      // S4 settles how sandboxId reaches create(); the DO pre-generates it.
      settings: { sandboxId },
    });
    assert(handle.sandboxId, "create() returns a non-empty sandboxId");
    await cp.waitForReady(handle.sandboxId, 30_000);
    stage("spawn", `process up; bridge sent ready for ${handle.sandboxId.slice(0, 12)}…`);
    assert((await provider.getStatus(handle)).state === "running", "sandbox is running after ready");

    // ── 2. HAPPY PATH: prompt → token stream → execution_complete ───────────
    const turn1 = await cp.prompt("Say hello in exactly three words.");
    const reply = turn1.events.filter((e) => e.type === "token").map((e) => e.text).join("");
    stage("turn 1", `${turn1.events.length} events; reply=${JSON.stringify(reply.trim())}`);
    assert(turn1.events.some((e) => e.type === "token"), "at least one token streamed back");
    assert(turn1.events.at(-1)?.type === "execution_complete", "stream terminates with execution_complete");

    // ── 3. THE INVARIANT: disconnect mid-stream → reconnect → resume-from-seq ─
    //    Drop the bridge WS partway through turn 2, then let it reconnect inside
    //    the DO's reconnect window. Nothing lost, nothing duplicated.
    stage("turn 2", "prompt sent; control plane will DROP the socket mid-stream");
    const turn2 = await cp.promptThenDropMidStream(
      "Now count slowly from one to ten, one number per line.",
      { dropAfterEvents: 3, reconnectWithinMs: 30_000 },
    );
    stage("disrupt", `dropped after ${turn2.droppedAfter} events; reconnected=${turn2.reconnected}`);
    assert(turn2.reconnected, "bridge reconnected within the reconnect window");

    // Resume-from-seq: the run-monotonic seq sequence has no gap and no duplicate,
    // and the terminal critical event survived the drop (re-sent until ack'd).
    const seqs = turn2.events.map((e) => e.seq);
    const unique = new Set(seqs);
    assert(unique.size === seqs.length, "no DUPLICATE events after reconnect (ackId dedupe held)");
    for (let i = 1; i < seqs.length; i++) {
      assert(seqs[i] === seqs[i - 1] + 1, `no GAP in seq after reconnect (got ${seqs[i - 1]}→${seqs[i]})`);
    }
    assert(turn2.events.at(-1)?.type === "execution_complete", "terminal survived the disconnect (re-sent post-reconnect)");
    stage("resume", `${turn2.events.length} events, seq ${seqs[0]}…${seqs.at(-1)} — zero loss, zero dup ✓`);

    // ── 4. CLEANUP ──────────────────────────────────────────────────────────
    await provider.stop(handle);
    assert((await provider.getStatus(handle)).state !== "running", "stop() → terminal; process torn down");
    stage("cleanup", "provider.stop → agent + process exited");

    console.log("\nLOCAL-PROCESS SANDBOX OK — full bridge loop + reconnect-resume proven.");
  } finally {
    await provider.destroy?.({ provider: "local-process", sandboxId, providerObjectId: sandboxId }).catch(() => {});
    await cp.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nLOCAL-PROCESS SANDBOX E2E FAILED:", err?.message ?? err);
    process.exit(1);
  });
