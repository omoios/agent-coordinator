// Goal-State LIVE — exercises the env-profile composite-image end goal against
// the DEPLOYED control plane + REAL Modal. First-ever live run of this path, so
// it is a genuine test: it prints what actually happened at each gate.
//
//   detect/create a profile WITH base_image
//     -> POST /validate  -> REAL Modal builds the composite image, callback
//        persists provider_image_id            (G3-live: validation verified)
//     -> create a session bound to the profile, spawn it
//        -> spawn uses repo_image_id == providerImageId   (G4-payload: cf-logs spawn.image_source)
//        -> the run reaches execution_complete            (G5)
//        -> ready latency captured                        (G6 warm; cold baseline separate)
//
// Bearer-only (human owner has every scope+capability). WS uses the Bearer
// header (Node only). Prereq: OPENROUTER_API_KEY in env, deployed worker with
// the spawn.image_source log. G4-payload is asserted from a `wrangler tail`
// capture run AROUND this script (the Observability query API token is read-scoped
// out); this script prints sessionId/profileId so the surrounding bash can grep.
import { WebSocket } from "ws";

const BASE = process.env.CP_BASE ?? "https://agent-coordinator.kevin-c73.workers.dev";
const WS_BASE = BASE.replace(/^http/, "ws");
const RAW_KEY = (process.env.OPENROUTER_API_KEY ?? "").trim();
const KEY = RAW_KEY.length >= 2 && ((RAW_KEY[0] === '"' && RAW_KEY.at(-1) === '"') || (RAW_KEY[0] === "'" && RAW_KEY.at(-1) === "'")) ? RAW_KEY.slice(1, -1) : RAW_KEY;
const BASE_IMAGE = process.env.GS_BASE_IMAGE ?? "node:20-bookworm-slim";
const REPO_OWNER = process.env.GS_OWNER ?? "octocat";
const REPO_NAME = process.env.GS_REPO ?? "Hello-World";
const BRANCH = process.env.GS_BRANCH ?? "master";
const MODEL = process.env.GS_MODEL ?? "openrouter/openai/gpt-4o-mini";

function log(step: string, detail: string): void {
  console.log(`  \u25b8 ${step.padEnd(16)} ${detail}`);
}
async function body(res: Response): Promise<unknown> {
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  if (!KEY) throw new Error("OPENROUTER_API_KEY not in env");
  console.log(`== GOAL-STATE LIVE -> ${BASE} ==`);
  console.log(`   base_image=${BASE_IMAGE} repo=${REPO_OWNER}/${REPO_NAME}@${BRANCH} model=${MODEL}\n`);

  // 1. account + Bearer token
  const email = `gslive-${Date.now()}@example.com`;
  const su = (await body(
    await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ email, password: `Gs!${Date.now()}xY9z`, name: "GoalState Live" }),
    }),
  )) as { token?: string };
  const token = su.token ?? "";
  if (!token) throw new Error(`sign-up: no token (${JSON.stringify(su).slice(0, 200)})`);
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: BASE };
  const me = (await body(await fetch(`${BASE}/api/me`, { headers: auth }))) as { organizationId: string };
  log("account", `${email} org=${me.organizationId}`);

  // 2. store the OpenRouter key (tenant secret; the agent still needs a model cred)
  const pk = await body(await fetch(`${BASE}/api/provider-keys`, { method: "POST", headers: auth, body: JSON.stringify({ provider: "openrouter", apiKey: KEY }) }));
  log("provider-key", JSON.stringify(pk));

  // 3. create an environment profile WITH a base_image (the composite trigger).
  //    install is trivially-passing so validation verifies and the composite builds.
  const name = `gslive-${Date.now()}`;
  const prof = (await body(
    await fetch(`${BASE}/api/environments`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        repoOwner: REPO_OWNER,
        repoName: REPO_NAME,
        name,
        baseImage: BASE_IMAGE,
        packageManager: "npm",
        installCommands: ["node --version"],
        testCommands: [],
      }),
    }),
  )) as { id?: string; error?: string };
  if (!prof.id) throw new Error(`create profile: ${JSON.stringify(prof)}`);
  const profileId = prof.id;
  log("profile", `${profileId} (base_image=${BASE_IMAGE})`);

  // 4. validate -> REAL Modal builds the composite, callback finalizes the run
  const val = (await body(
    await fetch(`${BASE}/api/environments/${profileId}/validate`, { method: "POST", headers: auth, body: JSON.stringify({ branch: BRANCH }) }),
  )) as { runId?: string; status?: string; error?: string };
  if (!val.runId) throw new Error(`validate dispatch: ${JSON.stringify(val)}`);
  log("validate", `run=${val.runId} status=${val.status ?? val.error}`);

  // 5. poll the run until terminal (composite build can take a few minutes)
  let runStatus = "running";
  const valDeadline = Date.now() + 360_000;
  while (Date.now() < valDeadline) {
    await sleep(10_000);
    const runs = (await body(await fetch(`${BASE}/api/environments/${profileId}/runs`, { headers: auth }))) as Array<{ id: string; status: string }>;
    const run = Array.isArray(runs) ? runs.find((r) => r.id === val.runId) : undefined;
    runStatus = run?.status ?? runStatus;
    log("…validation", `run status=${runStatus}`);
    if (["passed", "failed", "error", "timed_out", "cancelled"].includes(runStatus)) break;
  }
  const prof2 = (await body(await fetch(`${BASE}/api/environments/${profileId}`, { headers: auth }))) as { validationStatus?: string; lastVerifiedCommit?: string };
  log("G3 result", `runStatus=${runStatus} validationStatus=${prof2.validationStatus} verifiedCommit=${prof2.lastVerifiedCommit ?? "(none)"}`);
  const g3 = prof2.validationStatus === "verified";

  // 6. session BOUND to the verified profile -> spawn should use the composite image
  const ses = (await body(
    await fetch(`${BASE}/api/sessions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ title: "goal-state live", repo_owner: REPO_OWNER, repo_name: REPO_NAME, base_branch: BRANCH, model: MODEL, environment_profile_id: profileId }),
    }),
  )) as { id?: string; error?: string };
  if (!ses.id) throw new Error(`create session: ${JSON.stringify(ses)}`);
  const sid = ses.id;
  log("session", `${sid} (bound to profile ${profileId})`);

  // 7. WS (Bearer header) then start then prompt — capture ready latency + completion
  const ws = new WebSocket(`${WS_BASE}/api/sessions/${sid}/ws`, { headers: { Authorization: `Bearer ${token}` } });
  const seen: string[] = [];
  let reply = "";
  let status = "";
  let errored = "";
  let startMs = 0;
  let readyMs = 0;
  const done = Promise.withResolvers<void>();
  ws.on("message", (raw: Buffer) => {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const ev = (m.event ?? m) as Record<string, unknown>;
    const t = (ev.type ?? m.type) as string;
    seen.push(t);
    if (t === "sandbox_status" || t === "status") {
      status = String(ev.status ?? ev.state ?? status);
      if (status === "ready" && readyMs === 0 && startMs > 0) readyMs = Date.now() - startMs;
    }
    if (t === "token") {
      const x = ev.content ?? ev.text;
      if (typeof x === "string") reply += x;
    }
    if (t === "error" || t === "fatal_error" || t === "sandbox_error") {
      errored = JSON.stringify(ev).slice(0, 600);
      done.resolve();
    }
    if (t === "execution_complete") done.resolve();
  });
  await new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });
  startMs = Date.now();
  log("ws open", "starting spawn from the composite image…");
  log("start", JSON.stringify(await body(await fetch(`${BASE}/api/sessions/${sid}/start`, { method: "POST", headers: auth }))));
  await fetch(`${BASE}/api/sessions/${sid}/messages`, { method: "POST", headers: auth, body: JSON.stringify({ author_id: "gslive", content: "Reply with exactly: GOALSTATE LIVE OK. No tools." }) });
  log("prompt", "enqueued");

  const timeout = setTimeout(() => done.resolve(), 360_000);
  const ticker = setInterval(() => log("…run", `${status || "pending"} / frames=${seen.length} / readyMs=${readyMs || "-"}`), 15_000);
  await done.promise;
  clearTimeout(timeout);
  clearInterval(ticker);
  ws.close();

  // 8. report
  const g5 = seen.includes("execution_complete") && reply.trim().length > 0;
  console.log(`\n===== GOAL-STATE LIVE REPORT =====`);
  console.log(`  profileId=${profileId}  sessionId=${sid}`);
  console.log(`  [${g3 ? "PASS" : "FAIL"}] G3-live   validation verified -> composite image built (validationStatus=${prof2.validationStatus})`);
  console.log(`  [GREP] G4-payload         assert from: wrangler tail --search spawn.image_source (sessionId=${sid})`);
  console.log(`  [${g5 ? "PASS" : "FAIL"}] G5        run reached execution_complete with a reply`);
  console.log(`  [${readyMs ? "INFO" : "n/a "}] G6-warm   ready latency = ${readyMs ? readyMs + "ms" : "(never reached ready)"}`);
  console.log(`  reply   <- "${reply.trim()}"`);
  if (errored) console.log(`  error   <- ${errored}`);
  console.log(`  status: ${status || "(none)"}  frames: ${JSON.stringify([...new Set(seen)])}`);
  console.log(`  SESSION_ID=${sid}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("goal-state live failed:", err);
  process.exit(1);
});
