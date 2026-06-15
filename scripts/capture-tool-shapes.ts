// Capture REAL OpenCode tool-call payloads from the deployed stack so we can
// wire the chat tool cards to the exact { tool, args, output } shapes instead of
// guessing. Reuses an existing org via TIERC_TOKEN (no signup), spawns a real
// Modal sandbox, drives one multi-tool prompt, and prints a per-tool summary.
//
//   TIERC_TOKEN=<session token> TIERC_MODEL=zai-coding-plan/glm-5.2 \
//   TIERC_OWNER=octocat TIERC_REPO=Hello-World TIERC_BRANCH=master \
//   npx tsx scripts/capture-tool-shapes.ts
import { WebSocket } from "ws";
import { writeFileSync } from "node:fs";

const BASE = process.env.CP_BASE ?? "https://agents.omoios.dev";
const WS_BASE = BASE.replace(/^http/, "ws");
const TOKEN = (process.env.TIERC_TOKEN ?? "").trim();
const MODEL = process.env.TIERC_MODEL ?? "zai-coding-plan/glm-5.2";
const REPO_OWNER = process.env.TIERC_OWNER ?? "octocat";
const REPO_NAME = process.env.TIERC_REPO ?? "Hello-World";
const BRANCH = process.env.TIERC_BRANCH ?? "master";
const READY_TIMEOUT_MS = 150_000;
const TURN_TIMEOUT_MS = 300_000;

if (!TOKEN) throw new Error("set TIERC_TOKEN to reuse an existing org");
const auth = {
  Authorization: `Bearer ${TOKEN}`,
  "Content-Type": "application/json",
  Origin: BASE,
};

const PROMPT = [
  "Use your tools to do EACH of these steps in order — exactly one tool call per",
  "step, and do not skip any:",
  "1. bash: run the command `pwd && ls -la`",
  "2. grep: search for the pattern `the` across the repository",
  "3. glob: find files matching `**/*`",
  "4. list: list the files in the current directory",
  "5. read: read the README file",
  "6. write: create a new file SHAPES.txt with the content `hello shapes`",
  "7. edit: in SHAPES.txt replace `hello shapes` with `world shapes`",
  "After all 7 steps, reply with the single word DONE.",
].join("\n");

async function body(res: Response): Promise<unknown> {
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

async function main(): Promise<void> {
  console.log(`== CAPTURE -> ${BASE} (model ${MODEL}, repo ${REPO_OWNER}/${REPO_NAME}) ==\n`);
  const ses = (await body(
    await fetch(`${BASE}/api/sessions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "shape capture",
        repo_owner: REPO_OWNER,
        repo_name: REPO_NAME,
        base_branch: BRANCH,
        model: MODEL,
      }),
    }),
  )) as { id?: string };
  if (!ses.id) throw new Error(`create session: ${JSON.stringify(ses)}`);
  const sid = ses.id;
  console.log("session", sid);

  const ws = new WebSocket(`${WS_BASE}/api/sessions/${sid}/ws`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const events: Record<string, unknown>[] = [];
  let ready = false;
  const readyP = Promise.withResolvers<void>();
  const doneP = Promise.withResolvers<void>();

  ws.on("message", (raw: Buffer) => {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const ev = (m.event ?? m) as Record<string, unknown>;
    const t = (ev.type ?? m.type) as string;
    if (t === "ready" && !ready) {
      ready = true;
      readyP.resolve();
    }
    if (t === "tool_call" || t === "tool_result") {
      events.push(ev);
      console.log(`  [${t}] ${(ev.tool ?? ev.toolName ?? "?") as string}`);
    }
    if (t === "execution_complete") doneP.resolve();
  });
  await new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });

  await fetch(`${BASE}/api/sessions/${sid}/start`, { method: "POST", headers: auth });
  console.log("spawn: waiting for ready…");
  const rt = setTimeout(() => readyP.resolve(), READY_TIMEOUT_MS);
  await readyP.promise;
  clearTimeout(rt);
  if (!ready) {
    console.error("never reached ready");
    ws.close();
    process.exit(1);
  }
  console.log("ready; sending multi-tool prompt\n");

  await fetch(`${BASE}/api/sessions/${sid}/messages`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ author_id: "capture", content: PROMPT }),
  });
  const tt = setTimeout(() => doneP.resolve(), TURN_TIMEOUT_MS);
  await doneP.promise;
  clearTimeout(tt);
  ws.close();

  writeFileSync("/tmp/tool-shapes.json", JSON.stringify(events, null, 2));
  console.log(`\ncaptured ${events.length} tool events -> /tmp/tool-shapes.json\n`);

  const byTool = new Map<string, Record<string, unknown>>();
  for (const ev of events) {
    const name = (ev.tool ?? ev.toolName ?? "?") as string;
    if (!byTool.has(name)) byTool.set(name, ev);
  }
  for (const [name, ev] of byTool) {
    const args = (ev.args ?? {}) as Record<string, unknown>;
    const out = typeof ev.output === "string" ? ev.output : JSON.stringify(ev.output);
    console.log(`=== ${name} ===`);
    console.log(`  arg keys: [${Object.keys(args).join(", ")}]`);
    console.log(`  args: ${JSON.stringify(args).slice(0, 300)}`);
    console.log(`  output[0:500]: ${(out ?? "").slice(0, 500).replace(/\n/g, "\\n")}`);
    console.log();
  }
}

main().catch((err) => {
  console.error("capture failed:", err);
  process.exit(1);
});
