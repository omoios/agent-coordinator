// Prod Journey — full user-journey gate against the DEPLOYED control plane.
//
// Proves, headlessly (no UI), the things a real user actually does in one chat
// session against a REAL Modal sandbox + model:
//   1. single-turn reply
//   2. MULTI-TURN on the same session (proves session persistence + the FIFO
//      queue re-dispatching a second prompt after execution_complete)
//   3. a TOOL CALL executing in the sandbox and its output returning through the
//      stream (proves the agent can actually *do work*, not just chat)
//
// Reuses an existing account (TIERC_TOKEN — verify a REAL org) or provisions a
// throwaway one and stores TIERC_API_KEY under TIERC_PROVIDER. Same env knobs as
// scripts/prod-tier-c.ts so the two share a contract.
//
//   TIERC_TOKEN=<session token> TIERC_PROVIDER=zai-coding-plan \
//   TIERC_MODEL=zai-coding-plan/glm-5.2 TIERC_OWNER=octocat TIERC_REPO=Hello-World \
//   TIERC_BRANCH=master npx tsx scripts/prod-journey.ts
//
// Exit code: 0 = every check passed, 1 = any check failed (CI-gateable).
import { WebSocket } from "ws";

const BASE = process.env.CP_BASE ?? "https://agents.omoios.dev";
const WS_BASE = BASE.replace(/^http/, "ws");
// Strip surrounding matched quotes (a value sourced from a quoted .dev.vars line
// via `cut -d= -f2-` keeps the quotes and the provider then 401s the token).
const _rawKey = (process.env.TIERC_API_KEY ?? process.env.OPENROUTER_API_KEY ?? "").trim();
const KEY =
  _rawKey.length >= 2 && ((_rawKey[0] === '"' && _rawKey.at(-1) === '"') || (_rawKey[0] === "'" && _rawKey.at(-1) === "'"))
    ? _rawKey.slice(1, -1)
    : _rawKey;
const MODEL = process.env.TIERC_MODEL ?? "openrouter/openai/gpt-4o-mini";
const PROVIDER = process.env.TIERC_PROVIDER ?? "openrouter";
const REPO_OWNER = process.env.TIERC_OWNER ?? "octocat";
const REPO_NAME = process.env.TIERC_REPO ?? "Hello-World";
const BRANCH = process.env.TIERC_BRANCH ?? "master";
const TURN_TIMEOUT_MS = Number(process.env.TURN_TIMEOUT_MS ?? 180_000);
const READY_TIMEOUT_MS = Number(process.env.READY_TIMEOUT_MS ?? 150_000);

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

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  \u2705 ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  \u274c ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function finish(): never {
  console.log(`\n  RESULT: ${passed} passed / ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

interface Turn {
  reply: string;
  frames: Set<string>;
  toolFrames: string[];
  error: string;
  resolve: () => void;
}

async function main(): Promise<void> {
  console.log(`== PROD JOURNEY -> ${BASE} (model ${MODEL}, repo ${REPO_OWNER}/${REPO_NAME}) ==\n`);
  const reuseToken = (process.env.TIERC_TOKEN ?? "").trim();
  if (!KEY && !reuseToken)
    throw new Error("set TIERC_API_KEY/OPENROUTER_API_KEY, or TIERC_TOKEN to reuse an existing org");

  // ── auth: reuse an existing session token, or provision a throwaway account ──
  let token = reuseToken;
  if (!token) {
    const email = `journey-${Date.now()}@example.com`;
    const su = (await body(
      await fetch(`${BASE}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({ email, password: `Jr!${Date.now()}xY9z`, name: "Journey" }),
      }),
    )) as { token?: string };
    token = su.token ?? "";
    if (!token) throw new Error(`sign-up failed: ${JSON.stringify(su).slice(0, 200)}`);
  }
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: BASE };
  if (!reuseToken) {
    await fetch(`${BASE}/api/provider-keys`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ provider: PROVIDER, apiKey: KEY }),
    });
  }

  // ── session + spawn ─────────────────────────────────────────────────────────
  const ses = (await body(
    await fetch(`${BASE}/api/sessions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "prod journey",
        repo_owner: REPO_OWNER,
        repo_name: REPO_NAME,
        base_branch: BRANCH,
        model: MODEL,
      }),
    }),
  )) as { id?: string; error?: string };
  if (!ses.id) throw new Error(`create session: ${JSON.stringify(ses)}`);
  const sid = ses.id;
  log("session", sid);

  const ws = new WebSocket(`${WS_BASE}/api/sessions/${sid}/ws`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  let ready = false;
  const readyP = Promise.withResolvers<void>();
  let turn: Turn | null = null;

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
    if (!turn) return;
    turn.frames.add(t);
    if (t === "token") {
      const x = ev.content ?? ev.text;
      if (typeof x === "string") turn.reply += x;
    }
    if (t === "tool_call" || t === "tool_result") turn.toolFrames.push(JSON.stringify(ev));
    if (t === "error" || t === "fatal_error" || t === "sandbox_error") {
      turn.error = JSON.stringify(ev).slice(0, 300);
      turn.resolve();
    }
    if (t === "execution_complete") turn.resolve();
  });
  await new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });

  await fetch(`${BASE}/api/sessions/${sid}/start`, { method: "POST", headers: auth });
  log("spawn", "waiting for ready…");
  const readyTimer = setTimeout(() => readyP.resolve(), READY_TIMEOUT_MS);
  await readyP.promise;
  clearTimeout(readyTimer);
  if (!ready) {
    check("sandbox ready", false, "never reached ready (spawn/clone/boot failed)");
    ws.close();
    finish();
  }
  check("sandbox ready", true);

  // Post a prompt and resolve on the NEXT execution_complete/error (FIFO: one in
  // flight at a time, so the next terminal frame is this turn's).
  async function runTurn(prompt: string): Promise<Turn> {
    const d = Promise.withResolvers<void>();
    const cur: Turn = { reply: "", frames: new Set(), toolFrames: [], error: "", resolve: d.resolve };
    turn = cur;
    const to = setTimeout(() => d.resolve(), TURN_TIMEOUT_MS);
    await fetch(`${BASE}/api/sessions/${sid}/messages`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ author_id: "journey", content: prompt }),
    });
    await d.promise;
    clearTimeout(to);
    turn = null;
    return cur;
  }

  // ── 1. single-turn ───────────────────────────────────────────────────────────
  const t1 = await runTurn("Reply with exactly this token and nothing else: ALPHA-OK");
  check("turn 1 — single-turn reply", t1.reply.includes("ALPHA-OK") && !t1.error, t1.error || `reply="${t1.reply.trim().slice(0, 40)}"`);

  // ── 2. multi-turn (same session) ──────────────────────────────────────────────
  const t2 = await runTurn("Reply with exactly this token and nothing else: BETA-OK");
  check("turn 2 — multi-turn reply", t2.reply.includes("BETA-OK") && !t2.error, t2.error || `reply="${t2.reply.trim().slice(0, 40)}"`);

  // ── 3. tool call (real bash exec in the sandbox) ──────────────────────────────
  const nonce = `NONCE_${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const t3 = await runTurn(
    `Use the bash tool to run exactly this command: echo ${nonce} — then reply with only what the command printed.`,
  );
  const toolFired = t3.frames.has("tool_call") || t3.frames.has("tool_result");
  const nonceBack = t3.reply.includes(nonce) || t3.toolFrames.some((r) => r.includes(nonce));
  check("turn 3 — tool executed in sandbox", toolFired, `frames=[${[...t3.frames].join(",")}]`);
  check("turn 3 — tool output returned", nonceBack, t3.error || `reply="${t3.reply.trim().slice(0, 60)}"`);

  // ── 4. environment autodiscovery (server-side file-fetch via the GitHub App) ──
  // Optional — needs a repo the caller's org is ENTITLED to (App installed on it).
  // Set TIERC_DETECT_OWNER/TIERC_DETECT_REPO to exercise the live /detect path.
  const detectOwner = process.env.TIERC_DETECT_OWNER ?? "";
  const detectRepo = process.env.TIERC_DETECT_REPO ?? "";
  if (detectOwner && detectRepo) {
    const res = await fetch(`${BASE}/api/environments/detect`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ repoOwner: detectOwner, repoName: detectRepo }),
    });
    const d = (await body(res)) as {
      suggestion?: { packageManager: string | null; installCommands: string[] };
      source?: string;
      filesDetected?: string[];
      error?: string;
    };
    const ok = res.status === 200 && d.source === "github-app" && Array.isArray(d.filesDetected) && d.filesDetected.length > 0;
    check(
      `autodiscovery — server-side detect ${detectOwner}/${detectRepo}`,
      ok,
      ok
        ? `pm=${d.suggestion?.packageManager ?? "?"} files=${d.filesDetected?.length} install=[${(d.suggestion?.installCommands ?? []).join(" ")}]`
        : `HTTP ${res.status} ${d.error ?? JSON.stringify(d).slice(0, 80)}`,
    );
  } else {
    console.log("  \u2796 autodiscovery — skipped (set TIERC_DETECT_OWNER/TIERC_DETECT_REPO to an entitled repo)");
  }

  ws.close();
  finish();
}

main().catch((err) => {
  console.error("prod journey failed:", err);
  process.exit(1);
});
