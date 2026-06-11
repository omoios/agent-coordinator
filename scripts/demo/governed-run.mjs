#!/usr/bin/env node
// T4 — "one API call → governed run" demo (the API-first pitch).
//
// Uses ONLY @agent-coordinator/sdk to drive a full governed run and then read
// the durable Run History row it produced, proving the governance loop:
//
//     mint scoped key → create session → stream the agent → durable run
//     (tenant, status, model spend, trace) is queryable via the same SDK.
//
// Run against a local worker (Tier 1 mock or Tier 2 local agent, see docs/demo.md):
//     npm run dev                          # control plane on :8787
//     bash scripts/demo/run-governed.sh    # wrapper: mock data plane + this script
//
// Or standalone with your own key + a running data plane:
//     AC_URL=… AC_API_KEY=… node scripts/demo/governed-run.mjs "your prompt"
//
// The SDK is consumed as its built dist (like the web + CLI packages do).
import { AgentCoordinator } from "../../packages/sdk/dist/index.js";

const BASE = process.env.AC_URL || "http://localhost:8787";
const REPO = process.env.AC_REPO || "octocat/Hello-World";
const BRANCH = process.env.AC_BRANCH || "master";
const MODEL = process.env.AC_MODEL || "mock";
const PROMPT = process.argv.slice(2).join(" ").trim() || "Say hello and confirm the pipeline works.";
const WEB_URL = process.env.WEB_URL || "http://localhost:5173/runs";

const log = (...a) => console.log(...a);

/** Mint a scoped api-key via the dev-only inject path (local worker only). */
async function mintKey() {
  if (process.env.AC_API_KEY) return process.env.AC_API_KEY;
  const inj = await fetch(`${BASE}/api/inject-test-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }).then((r) => r.json());
  if (!inj?.token) throw new Error(`inject-test-session failed: ${JSON.stringify(inj)}`);
  const minted = await fetch(`${BASE}/api/me/api-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${inj.token}` },
    body: JSON.stringify({ name: "governed-run-demo" }),
  }).then((r) => r.json());
  if (!minted?.key) throw new Error(`api-key mint failed: ${JSON.stringify(minted)}`);
  console.error(`▶ minted scoped key (scopes: ${minted.scopes?.join(", ")})`);
  return minted.key;
}

/** Poll the durable Run History row until the terminal flush lands it. */
async function awaitRun(client, runId, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return await client.runs.get(runId);
    } catch (err) {
      if (!/not found/i.test(String(err?.message))) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return null;
}

async function main() {
  const apiKey = await mintKey();
  const client = new AgentCoordinator({ apiKey, url: BASE });

  const me = await client.me();
  log(`▶ principal: user=${me.userId} org=${me.organizationId}`);

  // One call: create a governed session bound to a repo (owner/name + branch).
  const [owner, name] = REPO.split("/");
  const session = await client.sessions.create({
    title: "governed-run demo",
    repo: { owner, name, branch: BRANCH },
    model: MODEL,
  });
  log(`▶ run id (= session id): ${session.id}`);

  await session.start();
  log(`▶ streaming "${PROMPT}"\n`);

  let answer = "";
  for await (const ev of session.stream(PROMPT, { timeoutMs: 120_000 })) {
    if (ev.type === "token") {
      const delta = ev.accumulated.slice(answer.length);
      process.stdout.write(delta);
      answer = ev.accumulated;
    } else if (ev.type === "done") {
      answer = ev.text || answer;
    } else if (ev.type === "error") {
      throw new Error(`stream error: ${ev.message}`);
    }
  }
  log("\n");

  // The governance payoff: the same SDK reads the durable run record.
  const run = await awaitRun(client, session.id);
  if (!run) {
    log("⚠ run not yet in Run History (flush still pending) — re-check the page in a moment.");
    return;
  }
  log("▶ durable run record (Run History):");
  log(`    status        ${run.status}`);
  log(`    repo          ${run.repoOwner}/${run.repoName} @ ${run.baseBranch}`);
  log(`    api key        ${run.apiKeyId ?? "—"}`);
  log(`    model spend   $${run.modelSpendUsd.toFixed(4)}`);
  log(`    runtime       ${run.runtimeMs ?? "—"} ms`);
  log(`    provider      ${run.sandboxProvider}`);
  log(`    trace id      ${run.traceId ?? "—"}`);
  log(`    pr            ${run.prUrl ?? "—"}`);
  log(`    events        ${run.events.length}`);
  log(`\n▶ open ${WEB_URL} — this run is now in the table, tenant-scoped to ${me.organizationId}.`);
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
