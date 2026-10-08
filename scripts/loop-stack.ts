/**
 * Rung 3a — the full-stack loop against a LIVE control plane, Modal-free.
 *
 * Boots (or reuses) a real `wrangler dev` control plane on :8789 with
 * SANDBOX_RUNTIME=controller (so the DO runs the in-process controller +
 * EchoCodingAgent instead of spawning Modal), then drives ONE prompt end-to-end
 * over the PUBLIC HTTP/WS surface and asserts the agent's tokens + a terminal
 * execution_complete stream back to a real WebSocket client:
 *
 *   signup → mint key → create session(model) → open client WS → POST prompt
 *          → collect frames until {type:"sandbox_event", event.execution_complete}
 *
 * Three modes:
 *   (default)      boot a wrangler dev CP, drive once, tear it down.
 *   --drive-only   assume a CP is already up on :8789, drive once, exit.
 *   --watch        assume a CP is up; re-drive on every src/ change (watch loop).
 *
 *   npm run loop:stack                     # boot + drive + teardown
 *   npm run cp:controller                  # (other terminal) long-lived CP
 *   npm run loop:stack:watch               # --watch against that CP
 *
 * Prereqs (same as dev:local): pg0 on :5440 (./dev.sh up) and .dev.vars present.
 * Run: tsx scripts/loop-stack.ts
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, writeFileSync, watch } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

const CP_PORT = 8789;
const CP_INSPECTOR_PORT = 9230; // avoid the chat Void worker's default 9229
const PG_PORT = 5440;
const BASE = `http://localhost:${CP_PORT}`;

const log = (m: string): void => void process.stdout.write(`▶ ${m}\n`);
const err = (m: string): void => void process.stderr.write(`✖ ${m}\n`);

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function checkPort(port: number, host: string): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const socket = new net.Socket();
  const settle = (open: boolean): void => {
    socket.destroy();
    resolve(open);
  };
  socket.setTimeout(800);
  socket.once("connect", () => settle(true));
  socket.once("timeout", () => settle(false));
  socket.once("error", () => settle(false));
  socket.connect(port, host);
  return promise;
}

async function waitForHttpOk(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await delay(1000);
  }
  return false;
}

// ── Wedge guard: free :8789 of any stale wrangler/workerd listener ──────────
function pidsOnPort(port: number): string[] {
  const r = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  return (r.stdout ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}
function pgidOf(pid: string): string | null {
  const r = spawnSync("ps", ["-o", "pgid=", "-p", pid], { encoding: "utf8" });
  const out = (r.stdout ?? "").trim().split(/\s+/)[0];
  return out && /^\d+$/.test(out) ? out : null;
}
async function freePort(port: number): Promise<void> {
  const pids = pidsOnPort(port);
  if (pids.length === 0) return;
  const selfGroup = pgidOf(String(process.pid));
  const groups = new Set<string>();
  for (const pid of pids) {
    const g = pgidOf(pid);
    if (g && g !== selfGroup && g !== "0" && g !== "1") groups.add(g);
  }
  log(`freeing :${port} — pid ${pids.join(", ")}`);
  const sweep = (sig: "SIGTERM" | "SIGKILL"): void => {
    for (const g of groups) { try { process.kill(-Number(g), sig); } catch { /* gone */ } }
    for (const pid of pids) { try { process.kill(Number(pid), sig); } catch { /* gone */ } }
  };
  sweep("SIGTERM");
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    await delay(200);
    if (pidsOnPort(port).length === 0) return;
  }
  sweep("SIGKILL");
}

// ── HTTP helpers (public surface) ───────────────────────────────────────────
interface ApiOpts { cookie?: string; key?: string; body?: unknown; }
async function api(method: string, path: string, opts: ApiOpts = {}): Promise<Response> {
  const headers: Record<string, string> = {
    // Better Auth's CSRF guard rejects requests with no Origin; send the trusted
    // baseURL origin (BETTER_AUTH_URL) so signup/mint behave like a real client.
    Origin: BASE,
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  if (opts.key) headers["x-api-key"] = opts.key;
  return fetch(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

interface SandboxEvent { type: string; event?: { type?: string; text?: string; messageId?: string; seq?: number }; }
interface Verdict { ok: boolean; detail: string; tokens: string[]; }

// Two turns on the SAME session = two separate requests → two separate DO IO
// contexts. This is what catches a Postgres connection wrongly reused across
// IO contexts (the workerd stale-socket hang), which a single prompt cannot.
const PROMPTS = ["echo me back now", "and one more turn"];

// pg0 (the local dev DB wrangler dev's Hyperdrive binds to). Loopback-pinned,
// matching db:reset:local / pg:migrate:local — never reads ambient DATABASE_URL.
const PG0 = "postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator";

/**
 * Assert the run + its event log actually landed in Postgres. The controller's
 * terminal flush is waitUntil/best-effort, so poll briefly. Proves the
 * run-record path works end-to-end in controller mode (the durability promise),
 * and that the on-start `running` row makes the run queryable.
 */
async function assertRunPersisted(runId: string): Promise<{ ok: boolean; detail: string }> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: PG0 });
  try {
    await client.connect();
    for (let i = 0; i < 25; i++) {
      const run = await client.query("SELECT status FROM agent_runs WHERE run_id = $1", [runId]);
      if (run.rows.length > 0) {
        const ev = await client.query(
          "SELECT seq FROM agent_run_events WHERE run_id = $1 ORDER BY seq ASC",
          [runId],
        );
        if (ev.rows.length === 0) return { ok: false, detail: "pg0 agent_runs row but 0 agent_run_events" };
        const seqs = ev.rows.map((r) => Number(r.seq));
        const ascending = seqs.every((s, j) => j === 0 || s > seqs[j - 1]);
        if (!ascending) return { ok: false, detail: `pg0 event seq not ascending: [${seqs.join(",")}]` };
        return { ok: true, detail: `pg0: agent_runs(${run.rows[0].status}) + ${ev.rows.length} events` };
      }
      await delay(200);
    }
    return { ok: false, detail: "no agent_runs row in pg0 within 5s" };
  } catch (e) {
    return { ok: false, detail: `pg0 query failed: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    try { await client.end(); } catch { /* noop */ }
  }
}

/**
 * Drive one prompt end-to-end over the public surface. Returns a verdict.
 * `quiet` suppresses the per-step / per-frame trace (used by the watch loop).
 */
async function drive(quiet: boolean): Promise<Verdict> {
  const email = `loop-${crypto.randomUUID().slice(0, 8)}@example.com`;

  // 1 — signup (Better Auth) → cookie
  const su = await api("POST", "/api/auth/sign-up/email", {
    body: { email, password: "testpass123", name: "Loop User" },
  });
  if (su.status !== 200) return { ok: false, detail: `signup ${su.status}: ${await su.text()}`, tokens: [] };
  const setCookies = (su.headers as unknown as { getSetCookie?(): string[] }).getSetCookie?.() ?? [];
  const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  if (!cookie) return { ok: false, detail: "no auth cookie from signup", tokens: [] };

  // 2 — mint an API key with the scopes the loop needs
  const mk = await api("POST", "/api/me/api-key", {
    cookie,
    body: { scopes: ["sessions:write", "sessions:connect", "sessions:read"] },
  });
  if (mk.status !== 200) return { ok: false, detail: `mint key ${mk.status}: ${await mk.text()}`, tokens: [] };
  const key = ((await mk.json()) as { key: string }).key;

  // 3 — create a session WITH a model + repo. The DO /init seeding (which stores
  //     the model the controller reads) is gated on repo presence
  //     (sessions.ts: `if (hasOwner && hasName)`), so a repo is required even in
  //     controller mode. Entitlement runs in shadow mode locally, so a
  //     placeholder repo is warn-and-allowed; the echo agent never clones it.
  const cs = await api("POST", "/api/sessions", {
    key,
    body: { title: "loop:stack", model: "openai/gpt-4o", repo_owner: "acme", repo_name: "web" },
  });
  if (cs.status !== 201) return { ok: false, detail: `create session ${cs.status}: ${await cs.text()}`, tokens: [] };
  const sessionId = ((await cs.json()) as { id: string }).id;
  if (!quiet) log(`session ${sessionId.slice(0, 8)}… created (controller mode, no Modal)`);

  // 4 — open a real client WebSocket through the live Worker route. Track
  //     execution_complete per messageId so we can drive several turns.
  const ws = new WebSocket(
    `ws://localhost:${CP_PORT}/api/sessions/${sessionId}/ws?key=${encodeURIComponent(key)}`,
  );
  const frames: string[] = [];
  const doneByMsg = new Set<string>();
  const waiters = new Map<string, () => void>();
  const opened = new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), 8000);
    ws.addEventListener("open", () => { clearTimeout(t); resolve(true); });
    ws.addEventListener("error", () => { clearTimeout(t); resolve(false); });
  });
  ws.addEventListener("message", (ev: MessageEvent) => {
    const data = typeof ev.data === "string" ? ev.data : "";
    frames.push(data);
    if (!quiet) process.stdout.write(`  ⟵ ${data.slice(0, 140)}\n`);
    try {
      const p = JSON.parse(data) as SandboxEvent;
      if (p.type === "sandbox_event" && p.event?.type === "execution_complete" && p.event.messageId) {
        doneByMsg.add(p.event.messageId);
        waiters.get(p.event.messageId)?.();
      }
    } catch { /* non-JSON frame */ }
  });
  if (!(await opened)) return { ok: false, detail: "client WS did not open", tokens: [] };
  if (!quiet) log("client WS open");
  await delay(300); // let the client socket register on the DO before we prompt

  // 5 — drive each turn as its OWN request, waiting for that turn's
  //     execution_complete before sending the next (separate IO contexts).
  for (let i = 0; i < PROMPTS.length; i++) {
    const mm = await api("POST", `/api/sessions/${sessionId}/messages`, {
      key,
      body: { author_id: "loop", content: PROMPTS[i] },
    });
    if (mm.status !== 201) {
      try { ws.close(); } catch { /* noop */ }
      return { ok: false, detail: `turn ${i + 1} post ${mm.status}: ${await mm.text()}`, tokens: [] };
    }
    const messageId = ((await mm.json()) as { id: string }).id;
    if (!quiet) log(`turn ${i + 1} posted (msg ${messageId.slice(0, 8)}…) — waiting…`);

    const done = await new Promise<boolean>((resolve) => {
      if (doneByMsg.has(messageId)) return resolve(true);
      const t = setTimeout(() => resolve(false), 15000);
      waiters.set(messageId, () => { clearTimeout(t); resolve(true); });
    });
    if (!done) {
      try { ws.close(); } catch { /* noop */ }
      return { ok: false, detail: `turn ${i + 1} no execution_complete within 15s`, tokens: [] };
    }
  }
  try { ws.close(); } catch { /* noop */ }

  // 6 — verdict: every turn completed, and the per-run seq stayed ascending.
  const events = frames
    .map((f) => { try { return JSON.parse(f) as SandboxEvent; } catch { return null; } })
    .filter((p): p is SandboxEvent => p?.type === "sandbox_event" && !!p.event);
  const tokens = events.filter((e) => e.event!.type === "token").map((e) => e.event!.text ?? "");
  const seqs = events.map((e) => e.event!.seq).filter((s): s is number => typeof s === "number");
  const ascending = seqs.every((s, i) => i === 0 || s > seqs[i - 1]);
  if (!ascending) return { ok: false, detail: `seq not strictly ascending across turns: [${seqs.join(",")}]`, tokens };

  // 7 — durability: the run + its events must have landed in Postgres (pg0).
  const pg = await assertRunPersisted(sessionId);
  if (!pg.ok) return { ok: false, detail: pg.detail, tokens };
  return { ok: true, detail: `${PROMPTS.length} turns → execution_complete; ${tokens.length} tokens; ${pg.detail}`, tokens };
}

/** One compact GREEN/RED line — used by drive-only and the watch loop. */
function verdictLine(v: Verdict, secs: string): string {
  const tag = v.ok ? "🟢 GREEN" : "🔴 RED  ";
  const body = `${tag}  ${secs}s  tokens=${v.tokens.length} "${v.tokens.join("").trim()}"`;
  return v.ok ? body : `${body}  — ${v.detail}`;
}

/**
 * Watch loop: re-drive the prompt against the already-running CP on every src/
 * change. `npm run cp:controller` (wrangler dev) hot-reloads the worker on save;
 * this just re-runs the assertion so you SEE the change land. Ctrl-C to stop.
 */
async function watchLoop(): Promise<number> {
  log("watch mode — re-driving the loop on every src/ change (Ctrl-C to stop)");
  process.on("SIGINT", () => process.exit(0));

  const runCycle = async (): Promise<void> => {
    const t = Date.now();
    let v = await drive(true);
    // Absorb the wrangler reload race: a save triggers BOTH a worker reload and
    // this re-drive; if we landed mid-reload, retry once after it settles.
    if (!v.ok) { await delay(1500); v = await drive(true); }
    const stamp = new Date().toLocaleTimeString();
    process.stdout.write(`[${stamp}] ${verdictLine(v, ((Date.now() - t) / 1000).toFixed(1))}\n`);
  };

  await runCycle(); // baseline once at start

  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let pending = false;
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      if (running) { pending = true; return; } // coalesce saves during a cycle
      running = true;
      do {
        pending = false;
        await runCycle();
      } while (pending);
      running = false;
    }, 1000); // debounce so wrangler finishes reloading first
  };

  watch(join(ROOT, "src"), { recursive: true }, (_event, file) => {
    if (file && /\.(ts|tsx)$/.test(String(file))) schedule();
  });

  return new Promise<number>(() => { /* runs until Ctrl-C */ });
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const driveOnly = argv.includes("--drive-only");
  const watchMode = argv.includes("--watch");

  // ── Modes that reuse an already-running CP (npm run cp:controller) ─────────
  if (driveOnly || watchMode) {
    console.log(
      `== LOOP:STACK ${watchMode ? "(watch)" : "(drive-only)"} — driving the warm control plane on :${CP_PORT} ==`,
    );
    if (!(await waitForHttpOk(`${BASE}/api/config`, watchMode ? 20_000 : 6_000))) {
      err(`control plane not reachable on :${CP_PORT}.`);
      err("  Start it in another terminal first:  npm run cp:controller");
      return 1;
    }
    if (watchMode) return watchLoop();
    const t = Date.now();
    const v = await drive(false);
    console.log(`\n${verdictLine(v, ((Date.now() - t) / 1000).toFixed(1))}`);
    return v.ok ? 0 : 1;
  }

  // ── Default: boot a throwaway CP, drive once, tear it down ─────────────────
  console.log("== LOOP:STACK — full prompt loop through a LIVE control plane (controller mode, no Modal) ==");
  const started = Date.now();

  if (!existsSync(join(ROOT, ".dev.vars"))) {
    err(".dev.vars missing — the control plane needs local secrets (see AGENTS.md).");
    return 1;
  }
  if (!(await checkPort(PG_PORT, "127.0.0.1"))) {
    err(`Postgres (pg0) not reachable on :${PG_PORT}. Start it first:  ./dev.sh up`);
    return 1;
  }

  await freePort(CP_PORT);
  log("starting control plane (wrangler dev, SANDBOX_RUNTIME=controller)…");
  const cpLines: string[] = [];
  const cp: ChildProcess = spawn(
    "npx",
    [
      "wrangler", "dev",
      "--port", String(CP_PORT),
      "--inspector-port", String(CP_INSPECTOR_PORT),
      "--var", "SANDBOX_RUNTIME:controller",
    ],
    { cwd: ROOT, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  const onChunk = (b: Buffer): void => {
    for (const line of b.toString().split("\n")) if (line.length > 0) cpLines.push(line);
  };
  cp.stdout?.on("data", onChunk);
  cp.stderr?.on("data", onChunk);

  const teardown = (): void => {
    if (cp.pid) {
      try { process.kill(-cp.pid, "SIGTERM"); } catch { /* gone */ }
      setTimeout(() => { try { process.kill(-cp.pid!, "SIGKILL"); } catch { /* gone */ } }, 1200);
    }
  };
  process.on("SIGINT", () => { teardown(); process.exit(130); });

  let verdict: Verdict;
  try {
    const ready = await waitForHttpOk(`${BASE}/api/config`, 90_000);
    if (!ready) {
      err("control plane not ready within 90s — last wrangler output:");
      console.error(cpLines.slice(-30).join("\n"));
      teardown();
      return 1;
    }
    log(`control plane ready (${((Date.now() - started) / 1000).toFixed(1)}s) — driving the loop`);
    verdict = await drive(false);
  } catch (e) {
    err(`loop driver threw: ${e instanceof Error ? e.message : String(e)}`);
    console.error(cpLines.slice(-30).join("\n"));
    teardown();
    return 1;
  }

  teardown();
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  console.log("\n== Verdict ==");
  console.log(`  control plane:           live wrangler dev :${CP_PORT}     ✓`);
  console.log(`  modal on path:           none (controller mode)   ✓`);
  console.log(`  tokens streamed:         ${verdict.tokens.length}  ["${verdict.tokens.join("").trim()}"]`);
  console.log(`  execution_complete:      ${verdict.ok ? "✓" : "✗"}  (${verdict.detail})`);
  console.log(`  total:                   ${secs}s`);

  if (!verdict.ok) {
    writeFileSync("/tmp/loop-stack-cp.log", cpLines.join("\n"));
    err("\nLOOP:STACK FAILED");
    console.error("— last wrangler output (full log: /tmp/loop-stack-cp.log) —");
    console.error(cpLines.slice(-30).join("\n"));
    return 1;
  }
  console.log("\nLOOP:STACK OK — full prompt loop proven through the live control plane.");
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    err(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
