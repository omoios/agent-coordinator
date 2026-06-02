// Secret-aware local data plane for the CLI smoke (stands in for Modal).
//
// Unlike scripts/demo/local-modal.mjs (which runs ONE shared `opencode serve`
// using the HOST's stored auth), this harness reproduces the credential path of
// the real Modal sandbox supervisor (packages/sandbox-runtime/.../entrypoint.py):
//
//   per /api-create-sandbox:
//     1. fresh, isolated $HOME  (the host's ~/.local/share/opencode/auth.json is
//        NEVER visible — the child env is built explicitly, not inherited)
//     2. run the REAL write-auth.js with the injected `user_env_vars`, so
//        opencode's auth.json is built SOLELY from the tenant secret
//        (ZAI_CODING_PLAN -> provider zai-coding-plan)
//     3. start a per-sandbox `opencode serve` in that isolated HOME
//     4. spawn the REAL packages/sandbox-runtime bridge against it
//
// This proves the request runs "on behalf of the user": the only credential the
// sandbox can possibly use is the one the control plane decrypted from the
// tenant's stored secret and forwarded as user_env_vars.
//
// Wire-compatible with src/lib/modal.ts -> modalEndpointUrl(localhost, fn):
// localhost bases route by path, so the endpoints are /api-create-sandbox,
// /api-stop-sandbox, /api-health.

import http from "node:http";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = Number(process.env.MOCK_MODAL_PORT || 8790);
const ROOT = process.env.AC_ROOT || process.cwd();
const SANDBOX_RUNTIME = join(ROOT, "packages", "sandbox-runtime");
const WRITE_AUTH = join(
  SANDBOX_RUNTIME,
  "src",
  "agent_coordinator_sandbox_runtime",
  "bin",
  "write-auth.js",
);
// Prefer the already-synced venv python (fast, no network). `uv run` can hang
// phoning home for its managed interpreter, which would blow the DO's 30s
// connecting window; fall back to it only if the venv is missing.
const VENV_PY = join(SANDBOX_RUNTIME, ".venv", "bin", "python");
const BRIDGE_CMD = existsSync(VENV_PY)
  ? { cmd: VENV_PY, pre: [] }
  : { cmd: "uv", pre: ["run", "python"] };
// opencode auto-allows tools in serve mode; mirrors entrypoint.py's config.
const OPENCODE_CONFIG = JSON.stringify({ permission: { "*": { "*": "allow" } } });

function log(event, extra = {}) {
  console.log(
    JSON.stringify({
      level: "info",
      service: "zai-dataplane",
      component: "harness",
      event,
      ts: Date.now(),
      ...extra,
    }),
  );
}

/** Resolve a free localhost TCP port. */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForOpencode(port, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.request(
        { host: "127.0.0.1", port, path: "/config", method: "GET", timeout: 2000 },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode < 500) return resolve();
          retry();
        },
      );
      req.on("error", retry);
      req.on("timeout", () => {
        req.destroy();
        retry();
      });
      req.end();
    };
    const retry = () => {
      if (Date.now() > deadline) return reject(new Error("opencode health timeout"));
      setTimeout(tick, 300);
    };
    tick();
  });
}

const sandboxes = new Map();

async function startSandbox(body, traceId) {
  const {
    session_id,
    sandbox_id,
    control_plane_url,
    sandbox_auth_token,
    model,
    user_env_vars,
  } = body;

  const home = mkdtempSync(join(tmpdir(), "ac-sbx-home-"));
  const workdir = mkdtempSync(join(tmpdir(), "ac-sbx-work-"));
  const ocPort = await freePort();
  const injectedKeys = Object.keys(user_env_vars || {});

  log("sandbox.create", {
    trace_id: traceId,
    session_id,
    sandbox_id,
    model,
    opencode_port: ocPort,
    injected_secret_keys: injectedKeys, // names only, never values
    home,
  });

  // Child env is built explicitly — NOT inherited — so the host's opencode
  // credentials cannot leak in. Only the isolated HOME + injected tenant
  // secrets + the PATH needed to find node/opencode/uv/git are present.
  const sbxEnv = {
    HOME: home,
    PATH: process.env.PATH,
    TERM: "dumb",
    OPENCODE_PORT: String(ocPort),
    ...(user_env_vars || {}),
  };

  // 1. Build opencode auth.json SOLELY from the injected tenant secrets.
  const wa = spawnSync("node", [WRITE_AUTH, "--cleanup"], {
    env: sbxEnv,
    encoding: "utf-8",
  });
  log("sandbox.write_auth", {
    trace_id: traceId,
    sandbox_id,
    code: wa.status,
    out: (wa.stdout || "").trim(),
    err: (wa.stderr || "").trim() || undefined,
  });

  // 2. Start the per-sandbox opencode server in the isolated HOME.
  const oc = spawn(
    "opencode",
    ["serve", "--port", String(ocPort), "--hostname", "127.0.0.1", "--print-logs"],
    {
      cwd: workdir,
      env: { ...sbxEnv, OPENCODE_CLIENT: "serve", OPENCODE_CONFIG_CONTENT: OPENCODE_CONFIG },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  oc.stdout.on("data", (d) => process.stdout.write(`[opencode ${ocPort}] ${d}`));
  oc.stderr.on("data", (d) => process.stdout.write(`[opencode ${ocPort}] ${d}`));
  oc.on("exit", (code) => log("opencode.exit", { trace_id: traceId, sandbox_id, code }));

  const entry = { home, workdir, ocPort, oc, bridge: null };
  sandboxes.set(sandbox_id, entry);

  // 3. Once opencode is healthy, spawn the REAL bridge against it.
  await waitForOpencode(ocPort);
  log("sandbox.opencode_ready", { trace_id: traceId, sandbox_id, opencode_port: ocPort });

  const bridge = spawn(
    BRIDGE_CMD.cmd,
    [
      ...BRIDGE_CMD.pre,
      "-m",
      "agent_coordinator_sandbox_runtime.bridge",
      "--sandbox-id",
      sandbox_id,
      "--session-id",
      session_id,
      "--control-plane",
      control_plane_url,
      "--token",
      sandbox_auth_token,
      "--opencode-port",
      String(ocPort),
    ],
    {
      cwd: SANDBOX_RUNTIME,
      env: { ...process.env, TRACE_ID: traceId || "" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  bridge.stdout.on("data", (d) => process.stdout.write(d));
  bridge.stderr.on("data", (d) => process.stdout.write(d));
  bridge.on("exit", (code) => log("bridge.exit", { trace_id: traceId, sandbox_id, code }));
  entry.bridge = bridge;
  log("sandbox.bridge_spawned", { trace_id: traceId, sandbox_id });
}

function stopSandbox(sandboxId) {
  const entry = sandboxes.get(sandboxId);
  if (!entry) return;
  try { entry.bridge?.kill(); } catch {}
  try { entry.oc?.kill(); } catch {}
  sandboxes.delete(sandboxId);
  log("sandbox.stopped", { sandbox_id: sandboxId });
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = {};
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString() || "{}") : {};
    } catch {}
    const traceId = String(req.headers["x-trace-id"] || "");
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/api-health") {
      res.end(JSON.stringify({ success: true, data: { status: "healthy", service: "zai-dataplane" } }));
      return;
    }
    if (req.url === "/api-create-sandbox") {
      // Fire-and-forget, matching real Modal: respond immediately, the bridge
      // dials back over WS once opencode is ready (well within the DO's 30s
      // connecting window).
      startSandbox(body, traceId).catch((e) =>
        log("sandbox.create.error", { trace_id: traceId, sandbox_id: body.sandbox_id, error: String(e?.message || e) }),
      );
      res.end(JSON.stringify({ success: true, data: { modal_object_id: `local-${body.sandbox_id}` } }));
      return;
    }
    if (req.url === "/api-stop-sandbox") {
      stopSandbox(body.sandbox_id);
      res.end(JSON.stringify({ success: true }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found", url: req.url }));
  });
});

function shutdown() {
  for (const id of [...sandboxes.keys()]) stopSandbox(id);
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(PORT, () => log("dataplane.listen", { port: PORT }));
