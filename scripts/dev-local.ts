/**
 * Local full-stack launcher for agent-coordinator.
 *
 * Brings up the local CONTROL PLANE (`wrangler dev` on :8789) and the CHAT
 * frontend (`vite` on :5174) together, with a wedged-port guard so a stale dev
 * server (the classic orphaned-workerd / esbuild tree) can never block a fresh
 * boot. This is the local counterpart to `./deploy.sh` — which only targets
 * prod — so there is one repeatable command for a fully-green local stack.
 *
 *   npm run dev:local                # control plane + chat (mock mode)
 *   npm run dev:local -- --real      # chat in live mode (VITE_CHAT_MODE=real)
 *   npm run dev:local -- --cp-only   # only the control plane (:8789)
 *   npm run dev:local -- --migrate   # apply local D1 + pg migrations first
 *   npm run dev:local -- --help
 *
 * Prereqs (checked at start, with the exact fix command on failure):
 *   - Postgres (pg0) reachable on :5440 — `./dev.sh up`
 *   - `.dev.vars` present (the control plane's local secrets)
 *
 * Node 23.6+ runs this .ts file directly via native type stripping (matches the
 * other scripts/*.ts in this repo). Zero runtime dependencies.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CHAT_DIR = join(ROOT, "packages", "chat");

const CP_PORT = 8789;
const CHAT_PORT = 5174;
// The chat's Void worker defaults its workerd inspector to 9229; keep the
// control plane's inspector off that port so both can run under --real.
const CP_INSPECTOR_PORT = 9230;
const PG_PORT = 5440;

const argv = process.argv.slice(2);
const flags = {
  real: argv.includes("--real"),
  cpOnly: argv.includes("--cp-only"),
  migrate: argv.includes("--migrate"),
  help: argv.includes("--help") || argv.includes("-h"),
};

const log = (m: string): void => void process.stdout.write(`\u25b6 ${m}\n`);
const err = (m: string): void => void process.stderr.write(`\u2716 ${m}\n`);

/** Hostname of `value` when it is set AND not a loopback host, else null. */
function nonLocalHost(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const host = new URL(value).hostname.replace(/^\[|\]$/g, "");
    const local =
      host === "localhost" || host === "127.0.0.1" || host === "::1";
    return local ? null : host;
  } catch {
    return null;
  }
}

function printHelp(): void {
  process.stdout.write(
    [
      "dev:local \u2014 run the local agent-coordinator stack",
      "",
      "  npm run dev:local                control plane (:8789) + chat (:5174), mock mode",
      "  npm run dev:local -- --real      chat in live mode (VITE_CHAT_MODE=real)",
      "  npm run dev:local -- --cp-only   only the control plane",
      "  npm run dev:local -- --migrate   apply local D1 + pg migrations first",
      "",
      "Prereqs: pg0 on :5440 (./dev.sh up) and .dev.vars present.",
      "",
    ].join("\n"),
  );
}

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** True if something is accepting TCP connections on host:port. */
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

async function waitForPort(
  port: number,
  host: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkPort(port, host)) return true;
    await delay(800);
  }
  return false;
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

function pidsOnPort(port: number): string[] {
  const r = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8",
  });
  return (r.stdout ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Process-group id of a pid, or null if it can't be resolved. */
function pgidOf(pid: string): string | null {
  const r = spawnSync("ps", ["-o", "pgid=", "-p", pid], { encoding: "utf8" });
  const out = (r.stdout ?? "").trim().split(/\s+/)[0];
  return out && /^\d+$/.test(out) ? out : null;
}

/**
 * Wedge guard: free `port` of any stale listener. Kills the whole supervising
 * process GROUP (not just the listening pid) so a respawning supervisor — e.g.
 * the `wrangler dev` cli, which restarts its workerd when the socket dies —
 * cannot grab the port back. SIGTERM first, then SIGKILL anything still bound.
 */
async function freePort(port: number): Promise<void> {
  const pids = pidsOnPort(port);
  if (pids.length === 0) return;
  const selfGroup = pgidOf(String(process.pid));
  const groups = new Set<string>();
  for (const pid of pids) {
    const g = pgidOf(pid);
    if (g && g !== selfGroup && g !== "0" && g !== "1") groups.add(g);
  }
  const groupList = [...groups];
  log(
    `freeing :${port} \u2014 pid ${pids.join(", ")}` +
      (groupList.length > 0 ? ` (group ${groupList.join(", ")})` : ""),
  );
  const sweep = (sig: "SIGTERM" | "SIGKILL"): void => {
    for (const g of groupList) {
      try {
        process.kill(-Number(g), sig);
      } catch {
        // group already gone
      }
    }
    for (const pid of pids) {
      try {
        process.kill(Number(pid), sig);
      } catch {
        // already gone
      }
    }
  };
  sweep("SIGTERM");
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    await delay(200);
    if (pidsOnPort(port).length === 0) return;
  }
  log(`force-killing :${port}`);
  sweep("SIGKILL");
}

function applyMigrations(): void {
  log("applying local D1 migrations (npm run db:migrate:local)\u2026");
  spawnSync("npm", ["run", "db:migrate:local"], { cwd: ROOT, stdio: "inherit" });
  log("applying local pg migrations (npm run pg:migrate:local)\u2026");
  spawnSync("npm", ["run", "pg:migrate:local"], { cwd: ROOT, stdio: "inherit" });
}

const children: ChildProcess[] = [];

/**
 * Spawn a long-lived dev server as its own process group (`detached`) and
 * prefix every output line with `tag`. The group lets us tear down the whole
 * subtree (wrangler -> esbuild + workerd) on exit instead of leaking orphans.
 */
function spawnServer(
  tag: string,
  cmd: string,
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = {},
): ChildProcess {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const onChunk = (buf: Buffer): void => {
    const lines = buf.toString().split("\n");
    for (const line of lines) {
      if (line.length > 0) process.stdout.write(`${tag} ${line}\n`);
    }
  };
  child.stdout?.on("data", onChunk);
  child.stderr?.on("data", onChunk);
  children.push(child);
  return child;
}

async function main(): Promise<number> {
  if (flags.help) {
    printHelp();
    return 0;
  }

  // ── Preflight ──────────────────────────────────────────────────────────
  if (!existsSync(join(ROOT, ".dev.vars"))) {
    err(".dev.vars missing \u2014 the control plane needs local secrets.");
    err("  See AGENTS.md (Configuration) for the required keys, then retry.");
    return 1;
  }
  if (!(await checkPort(PG_PORT, "127.0.0.1"))) {
    err(`Postgres (pg0) not reachable on :${PG_PORT}.`);
    err("  Start local deps first:  ./dev.sh up");
    return 1;
  }

  if (flags.migrate) applyMigrations();

  // ── Wedge guard: own the ports we are about to bind ────────────────────
  await freePort(CP_PORT);
  if (!flags.cpOnly) await freePort(CHAT_PORT);

  // ── Lifecycle barrier ──────────────────────────────────────────────────
  const { promise: finished, resolve: finish } = Promise.withResolvers<number>();
  let shuttingDown = false;
  const shutdown = (code: number): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    const pids = children
      .map((c) => c.pid)
      .filter((p): p is number => typeof p === "number");
    for (const pid of pids) {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        // group already gone
      }
    }
    setTimeout(() => {
      for (const pid of pids) {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // group already gone
        }
      }
      finish(code);
    }, 1500);
  };
  process.on("SIGINT", () => {
    log("shutting down\u2026");
    shutdown(0);
  });
  process.on("SIGTERM", () => shutdown(0));

  // ── Control plane ──────────────────────────────────────────────────────
  log(`starting control plane \u2192 http://localhost:${CP_PORT}`);
  // Pin a dedicated inspector port: the chat's Void worker also runs a
  // workerd and defaults to 9229, so the control plane must not collide.
  const cp = spawnServer("[cp]  ", "npx", [
    "wrangler",
    "dev",
    "--port",
    String(CP_PORT),
    "--inspector-port",
    String(CP_INSPECTOR_PORT),
  ], ROOT);
  cp.on("exit", (code) => {
    log(`control plane exited (${code ?? "signal"})`);
    shutdown(code ?? 1);
  });

  // ── Chat ───────────────────────────────────────────────────────────────
  if (!flags.cpOnly) {
    const env: Record<string, string> = {};
    if (flags.real) {
      env.VITE_CHAT_MODE = "real";
      // Local-safe by default (mirrors db:reset:local ignoring ambient
      // DATABASE_URL): pin the chat's control-plane base URL to the LOCAL
      // worker, ignoring any ambient VITE_BASE_URL. Without this a stray prod
      // VITE_BASE_URL in the shell would make dev:real silently send local
      // traffic (secret reads/writes, run approvals, live events) to PROD.
      const remote = nonLocalHost(process.env.VITE_BASE_URL);
      if (remote) {
        err(
          `ignoring ambient VITE_BASE_URL (non-local: ${remote}) — dev:real pins chat to http://localhost:${CP_PORT}`,
        );
      }
      env.VITE_BASE_URL = `http://localhost:${CP_PORT}`;
      // SDK-backed pages + live events still need an API key.
      if (!process.env.VITE_API_KEY) {
        err("real mode without VITE_API_KEY:");
        err(
          "  SDK pages (runs/secrets/api-keys/usage/models/environments) will be empty; live events disabled.",
        );
        err(
          `  Fix: sign in at http://localhost:${CHAT_PORT}, mint a key (POST /api/me/api-key), export VITE_API_KEY, restart.`,
        );
      }
    }
    log(
      `starting chat \u2192 http://localhost:${CHAT_PORT}` +
        (flags.real ? " (real mode)" : " (mock mode)"),
    );
    const chat = spawnServer("[chat]", "npm", ["run", "dev"], CHAT_DIR, env);
    chat.on("exit", (code) => {
      log(`chat exited (${code ?? "signal"})`);
      shutdown(code ?? 1);
    });
  }

  // ── Readiness banner ───────────────────────────────────────────────────
  const cpReady = await waitForHttpOk(
    `http://localhost:${CP_PORT}/api/config`,
    90_000,
  );
  if (cpReady) log(`\u2705 control plane ready: http://localhost:${CP_PORT}`);
  else err("control plane not ready within 90s \u2014 see [cp] logs above");

  if (!flags.cpOnly) {
    const chatReady = await waitForPort(CHAT_PORT, "::1", 60_000);
    if (chatReady) log(`\u2705 chat ready: http://localhost:${CHAT_PORT}`);
    else err("chat not ready within 60s \u2014 see [chat] logs above");
  }
  log("stack is live \u2014 Ctrl-C to stop everything");

  return finished;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    err(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
