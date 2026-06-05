/**
 * Dev-environment health check for agent-coordinator.
 *
 * A READ-ONLY doctor: it diagnoses the local dev stack and, for every problem,
 * prints the exact command that fixes it. It NEVER mutates anything — no
 * killing processes, no starting servers, no migrations, no writes. Run it,
 * read the checklist, then run the suggested fix(es) yourself.
 *
 *   node scripts/doctor.ts          # the checklist
 *   node scripts/doctor.ts --help
 *
 * The caller wires the `npm run doctor` alias to `node scripts/doctor.ts`.
 *
 * Exit code: 0 when there are zero hard failures (✖), 1 when any check fails.
 * Informational (•) and warning lines never affect the exit code.
 *
 * Node 23.6+ runs this .ts file directly via native type stripping (matches the
 * other scripts/*.ts in this repo). Zero runtime dependencies.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
// node:sqlite is a Node 23+/24 builtin; used only for best-effort, try/catch
// wrapped reads of the local D1 sqlite. Platform-specific builtin import.
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

const CP_PORT = 8789;
const CHAT_PORT = 5174;
const PG_PORT = 5440;
const PG_HOST = "127.0.0.1";

const MIN_NODE: [number, number, number] = [23, 6, 0];
// Local pg0 (the Hyperdrive localConnectionString in wrangler.jsonc). doctor is
// a LOCAL health check, so it deliberately ignores any ambient DATABASE_URL
// (which may point at prod Neon) and always probes pg0.
const LOCAL_PG_URL =
  "postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator";

const argv = process.argv.slice(2);
const help = argv.includes("--help") || argv.includes("-h");

// ── output ────────────────────────────────────────────────────────────────
let checks = 0;
let failures = 0;

const out = (m: string): void => void process.stdout.write(`${m}\n`);
/** A check that succeeded. */
const pass = (label: string): void => {
  checks += 1;
  out(`\u2713 ${label}`);
};
/** A check that failed, with the exact command that fixes it. */
const fail = (label: string, fix: string): void => {
  checks += 1;
  failures += 1;
  out(`\u2716 ${label} \u2014 fix: ${fix}`);
};
/** Informational / warning line — counts as a check but never fails the run. */
const info = (label: string, detail: string): void => {
  checks += 1;
  out(`\u2022 ${label}: ${detail}`);
};

function printHelp(): void {
  out(
    [
      "doctor \u2014 read-only health check for the local agent-coordinator stack",
      "",
      "  node scripts/doctor.ts        diagnose the dev environment",
      "  npm run doctor                (alias, once wired by the caller)",
      "",
      "It only reads — it never kills processes, starts servers, or migrates.",
      "Every failing line ends with the exact command that fixes it.",
      "Exit 0 when all green, 1 when any \u2716 failure.",
    ].join("\n"),
  );
}

// ── helpers (duplicated from dev-local.ts to keep this script standalone) ───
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

/** PIDs listening on a TCP port (empty when the port is free). */
function pidsOnPort(port: number): string[] {
  const r = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8",
  });
  return (r.stdout ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** GET a URL, returning true only on an ok response within `ms`. */
async function httpOk(url: string, ms: number): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Sorted basenames of `*.sql` files in `dir` (empty when unreadable). */
function listSql(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
  } catch {
    return [];
  }
}

/** First `*.sqlite` file found under `dir`, or null. Best-effort. */
function findSqlite(dir: string): string | null {
  try {
    if (!existsSync(dir)) return null;
    for (const entry of readdirSync(dir, { recursive: true })) {
      const rel = typeof entry === "string" ? entry : String(entry);
      if (rel.endsWith(".sqlite")) return join(dir, rel);
    }
    return null;
  } catch {
    return null;
  }
}

/** [major, minor, patch] of a `vX.Y.Z` string. */
function parseVersion(v: string): [number, number, number] {
  const p = v.replace(/^v/, "").split(".");
  return [Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0];
}

/** True if `a` is strictly older than `b`. */
function isOlder(
  a: [number, number, number],
  b: [number, number, number],
): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

// ── checks ──────────────────────────────────────────────────────────────────
async function main(): Promise<number> {
  if (help) {
    printHelp();
    return 0;
  }

  out("doctor \u2014 local dev environment health check\n");

  // 1. Node version (informational warn — these scripts need native TS strip).
  if (isOlder(parseVersion(process.version), MIN_NODE)) {
    info(
      "Node version",
      `${process.version} \u2014 older than v${MIN_NODE.join(".")}; ` +
        "these scripts rely on native TS type stripping, please upgrade Node",
    );
  } else {
    pass(`Node version ${process.version}`);
  }

  // 2. .dev.vars present (the control plane's local secrets).
  if (existsSync(join(ROOT, ".dev.vars"))) {
    pass(".dev.vars present");
  } else {
    fail(".dev.vars missing", "create .dev.vars (see AGENTS.md \u00a7 Configuration)");
  }

  // 3. Postgres (pg0) reachable on 127.0.0.1:5440.
  const pgUp = await checkPort(PG_PORT, PG_HOST);
  if (pgUp) {
    pass(`Postgres (pg0) reachable on ${PG_HOST}:${PG_PORT}`);
  } else {
    fail(`Postgres (pg0) unreachable on ${PG_HOST}:${PG_PORT}`, "./dev.sh up");
  }

  // 4. Control-plane port 8789: free / serving (healthy) / wedged.
  const cpPids = pidsOnPort(CP_PORT);
  let cpHealthy = false;
  if (cpPids.length === 0) {
    info(`Control-plane port ${CP_PORT}`, "free");
  } else if (await httpOk(`http://localhost:${CP_PORT}/api/config`, 2000)) {
    cpHealthy = true;
    info(
      `Control-plane port ${CP_PORT}`,
      `serving (healthy) \u2014 pid ${cpPids.join(", ")}`,
    );
  } else {
    fail(
      `Control-plane port ${CP_PORT} wedged \u2014 pid ${cpPids.join(", ")} not responding`,
      "npm run dev:local",
    );
  }

  // 5. Chat port 5174 (informational only).
  const chatPids = pidsOnPort(CHAT_PORT);
  if (chatPids.length === 0) {
    info(`Chat port ${CHAT_PORT}`, "free");
  } else {
    info(`Chat port ${CHAT_PORT}`, `in use (pid ${chatPids.join(", ")})`);
  }

  // 6. D1 migrations: file count + best-effort drift detection.
  const d1Files = listSql(join(ROOT, "drizzle"));
  const sqlitePath = findSqlite(join(ROOT, ".wrangler", "state", "v3", "d1"));
  if (sqlitePath) {
    try {
      const db = new DatabaseSync(sqlitePath, { readOnly: true });
      let applied: Set<string>;
      try {
        const rows = db
          .prepare("SELECT name FROM d1_migrations")
          .all() as Array<{ name: string }>;
        applied = new Set(rows.map((r) => r.name));
      } finally {
        db.close();
      }
      const pending = d1Files.filter((f) => !applied.has(f));
      if (pending.length > 0) {
        fail(
          `D1 migrations: ${pending.length} of ${d1Files.length} pending`,
          "npm run db:migrate:local",
        );
      } else {
        pass(`D1 migrations: ${d1Files.length} files, all applied`);
      }
    } catch {
      info(
        "D1 migrations",
        `${d1Files.length} files in drizzle/ \u2014 couldn't read applied state; ` +
          "run `npm run db:migrate:local` if unsure",
      );
    }
  } else {
    info(
      "D1 migrations",
      `${d1Files.length} files in drizzle/ \u2014 local D1 not initialized; ` +
        "run `npm run db:migrate:local`",
    );
  }

  // 7. pg migrations: file count + best-effort applied count (only if pg0 up).
  const pgFiles = listSql(join(ROOT, "drizzle-pg"));
  if (!pgUp) {
    info(
      "pg migrations",
      `${pgFiles.length} files in drizzle-pg/ \u2014 pg0 unreachable, can't verify applied state`,
    );
  } else {
    const client = new Client({
      connectionString: LOCAL_PG_URL,
      connectionTimeoutMillis: 2000,
    });
    try {
      await client.connect();
      const res = await client.query<{ c: number }>(
        "SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations",
      );
      const applied = res.rows[0]?.c ?? 0;
      const pending = pgFiles.length - applied;
      if (pending > 0) {
        fail(
          `pg migrations: ${applied} of ${pgFiles.length} applied`,
          "npm run pg:migrate:local",
        );
      } else {
        pass(`pg migrations: ${pgFiles.length} files, ${applied} applied`);
      }
    } catch {
      info(
        "pg migrations",
        `${pgFiles.length} files in drizzle-pg/ \u2014 couldn't read applied state`,
      );
    } finally {
      try {
        await client.end();
      } catch {
        // connection already gone
      }
    }
  }

  // 7b. DATABASE_URL safety: pg:migrate:local now hardcodes the loopback pg0 URL
  //     (ignores ambient DATABASE_URL, like db:reset:local). But pg:migrate:remote
  //     and raw drizzle-kit still honor ambient — a non-local value silently points
  //     them at a remote DB. Warn loudly (never fails the run).
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    let host: string | null = null;
    try {
      host = new URL(dbUrl).hostname;
    } catch {
      host = null;
    }
    const isLocal =
      host === "127.0.0.1" || host === "localhost" || host === "::1";
    if (host && !isLocal) {
      info(
        "DATABASE_URL points at a non-local host",
        `${host} \u2014 pg:migrate:remote / raw drizzle-kit would target it; unset DATABASE_URL for local work`,
      );
    }
  }

  // 7c. dev:real env safety: the chat reads VITE_BASE_URL (control-plane origin
  //     for the SDK + live events) and VITE_API_KEY. A non-local VITE_BASE_URL
  //     makes `dev:local --real` chat target that host; a missing VITE_API_KEY
  //     leaves SDK pages empty and disables live events. Warn (never fails).
  const viteBaseUrl = process.env.VITE_BASE_URL;
  if (viteBaseUrl) {
    let host: string | null = null;
    try {
      host = new URL(viteBaseUrl).hostname;
    } catch {
      host = null;
    }
    const isLocal =
      host === "127.0.0.1" || host === "localhost" || host === "::1";
    if (host && !isLocal) {
      info(
        "VITE_BASE_URL points at a non-local host",
        `${host} \u2014 dev:real chat would target it; unset it for local work (dev:local --real pins chat to localhost regardless)`,
      );
    }
  }
  if (process.env.VITE_CHAT_MODE === "real" && !process.env.VITE_API_KEY) {
    info(
      "VITE_CHAT_MODE=real but VITE_API_KEY is unset",
      "SDK pages (runs/secrets/api-keys/usage/models/environments) will be empty and live events disabled \u2014 mint a key via POST /api/me/api-key after signing in",
    );
  }

  // 8. Stale dev processes: repo wrangler/workerd/vite that are NOT part of a
  //    healthy running stack. Exclude the whole process GROUP of the healthy
  //    listeners (a live stack's esbuild/secondary-workerd siblings share it)
  //    so a running stack is never mis-flagged as stale.
  try {
    const r = spawnSync("ps", ["-eo", "pid,pgid,command"], { encoding: "utf8" });
    const rows: Array<{ pid: string; pgid: string; command: string }> = [];
    for (const line of (r.stdout ?? "").split("\n").slice(1)) {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
      if (m) rows.push({ pid: m[1], pgid: m[2], command: m[3] });
    }
    const pgidByPid = new Map(rows.map((p) => [p.pid, p.pgid]));
    const healthyPids = [...(cpHealthy ? cpPids : []), ...chatPids];
    const healthyPgids = new Set(
      healthyPids
        .map((pid) => pgidByPid.get(pid))
        .filter((g): g is string => g !== undefined),
    );
    const stale = rows
      .filter((p) => p.pid !== String(process.pid))
      .filter((p) => p.command.includes(ROOT))
      .filter((p) => /wrangler|workerd|vite/.test(p.command))
      .filter((p) => !healthyPids.includes(p.pid) && !healthyPgids.has(p.pgid))
      .map((p) => p.pid);
    if (stale.length > 0) {
      info(
        "Stale dev processes",
        `pid ${stale.join(", ")} from this repo \u2014 ` +
          "`npm run dev:local` group-kills stale dev servers before starting",
      );
    } else {
      pass("No stale dev processes");
    }
  } catch {
    info("Stale dev processes", "couldn't scan process table");
  }

  // ── summary ───────────────────────────────────────────────────────────────
  out("");
  out(`doctor: ${checks} checks, ${failures} failed`);
  if (failures > 0) {
    out("Run the suggested fix(es) above, then `npm run dev:local`.");
    return 1;
  }
  out("All clear \u2014 `npm run dev:local` to boot the stack.");
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    process.stderr.write(`\u2716 doctor crashed: ${String(e)}\n`);
    process.exit(1);
  });
