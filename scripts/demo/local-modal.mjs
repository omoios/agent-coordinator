// Local real-agent data plane for the demo (tier 2).
//
// Stands in for Modal on localhost, but runs the REAL stack: one local
// `opencode serve` (using your stored Z.ai Coding Plan auth) plus, per
// api_create_sandbox, the REAL packages/sandbox-runtime bridge process — with
// TRACE_ID threaded from the x-trace-id header. The bridge dials the local
// control plane (X-Trace-ID handshake) and OpenCode, so a real GLM response
// streams back to the CLI, fully traced.
//
// Run via scripts/demo/run-local.sh.
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = Number(process.env.MOCK_MODAL_PORT || 8790);
const OPENCODE_PORT = Number(process.env.OPENCODE_PORT || 4096);
const ROOT = process.env.AC_ROOT || process.cwd();
const SANDBOX_RUNTIME = join(ROOT, "packages", "sandbox-runtime");
const WORKDIR = mkdtempSync(join(tmpdir(), "ac-demo-ws-"));

function log(event, extra = {}) {
  console.log(JSON.stringify({ level: "info", service: "local-modal", component: "harness", event, ts: Date.now(), ...extra }));
}

// ── one shared OpenCode server (picks up ~/.local/share/opencode/auth.json) ──
function startOpenCode() {
  log("opencode.start", { port: OPENCODE_PORT, workdir: WORKDIR });
  const oc = spawn(
    "opencode",
    ["serve", "--port", String(OPENCODE_PORT), "--hostname", "127.0.0.1", "--print-logs"],
    {
      cwd: WORKDIR,
      env: {
        ...process.env,
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { "*": { "*": "allow" } } }),
        OPENCODE_CLIENT: "serve",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  oc.stdout.on("data", (d) => process.stdout.write(`[opencode] ${d}`));
  oc.stderr.on("data", (d) => process.stdout.write(`[opencode] ${d}`));
  oc.on("exit", (code) => log("opencode.exit", { code }));
  return oc;
}

// ── per-sandbox: the REAL bridge ──
function startBridge({ session_id, sandbox_id, control_plane_url, sandbox_auth_token, trace_id }) {
  log("bridge.spawn", { trace_id, session_id, sandbox_id });
  const args = [
    "run", "python", "-m", "agent_coordinator_sandbox_runtime.bridge",
    "--sandbox-id", sandbox_id,
    "--session-id", session_id,
    "--control-plane", control_plane_url,
    "--token", sandbox_auth_token,
    "--opencode-port", String(OPENCODE_PORT),
  ];
  const proc = spawn("uv", args, {
    cwd: SANDBOX_RUNTIME,
    env: { ...process.env, TRACE_ID: trace_id || "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // The bridge's JSON logs (service=sandbox, trace_id) flow to our stdout.
  proc.stdout.on("data", (d) => process.stdout.write(d));
  proc.stderr.on("data", (d) => process.stdout.write(d));
  proc.on("exit", (code) => log("bridge.exit", { trace_id, code }));
  return proc;
}

const opencode = startOpenCode();
const bridges = [];

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = {};
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString() || "{}") : {}; } catch {}
    const traceId = (req.headers["x-trace-id"] || "") + "";
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/api-health") {
      res.end(JSON.stringify({ success: true, data: { status: "healthy", service: "local-modal" } }));
      return;
    }
    if (req.url === "/api-create-sandbox") {
      log("modal.create_sandbox", { trace_id: traceId, session_id: body.session_id, sandbox_id: body.sandbox_id });
      try {
        bridges.push(startBridge({
          session_id: body.session_id,
          sandbox_id: body.sandbox_id,
          control_plane_url: body.control_plane_url,
          sandbox_auth_token: body.sandbox_auth_token,
          trace_id: traceId,
        }));
      } catch (e) {
        log("modal.create_sandbox.error", { trace_id: traceId, error: String(e?.message || e) });
      }
      res.end(JSON.stringify({ success: true, data: { modal_object_id: `local-${body.sandbox_id}` } }));
      return;
    }
    if (req.url === "/api-stop-sandbox") {
      res.end(JSON.stringify({ success: true }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found", url: req.url }));
  });
});

function shutdown() {
  for (const b of bridges) { try { b.kill(); } catch {} }
  try { opencode.kill(); } catch {}
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(PORT, () => log("local_modal.listen", { port: PORT }));
