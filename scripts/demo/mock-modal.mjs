// Mock Modal data plane for the agent-coordinator demo (mock tier).
//
// Stands in for the real Modal app on localhost. On `api_create_sandbox` it
// launches a MOCK BRIDGE that connects back to the control plane over WS as the
// sandbox (Authorization + X-Sandbox-ID + X-Trace-ID — the real handshake), and
// replies to prompt commands with scripted reasoning + token + execution_complete
// events. This exercises the real trace path (DO → Modal x-trace-id → sandbox
// TRACE_ID → bridge X-Trace-ID → DO) without Modal or an LLM.
//
// Run via scripts/demo/run-mock.sh (it sets MODAL_API_URL=http://localhost:PORT).
import http from "node:http";
import { WebSocket } from "ws";

const PORT = Number(process.env.MOCK_MODAL_PORT || 8790);

function log(event, extra = {}) {
  console.log(JSON.stringify({ level: "info", service: "mock-sandbox", component: "mock-bridge", event, ts: Date.now(), ...extra }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chunk(text, n) {
  const out = [];
  for (let i = 0; i < text.length; i += n) out.push(text.slice(i, i + n));
  return out;
}

function startMockBridge({ control_plane_url, session_id, sandbox_id, sandbox_auth_token, trace_id }) {
  const wsUrl = `${control_plane_url.replace(/^http/, "ws")}/api/sessions/${session_id}/ws?type=sandbox`;
  const headers = { Authorization: `Bearer ${sandbox_auth_token}`, "X-Sandbox-ID": sandbox_id };
  if (trace_id) headers["X-Trace-ID"] = trace_id;
  const base = { trace_id, session_id, sandbox_id };

  const ws = new WebSocket(wsUrl, { headers });
  ws.on("open", () => log("bridge.connect", { ...base, outcome: "success" }));
  ws.on("message", async (raw) => {
    let cmd;
    try { cmd = JSON.parse(raw.toString()); } catch { return; }
    if (cmd.type === "prompt") await handlePrompt(ws, cmd, base);
    else if (cmd.type === "shutdown") ws.close();
  });
  ws.on("error", (e) => log("bridge.error", { ...base, error: String(e?.message || e) }));
  ws.on("close", () => log("bridge.close", base));
  return ws;
}

async function handlePrompt(ws, cmd, base) {
  const messageId = cmd.messageId;
  const ctx = { ...base, message_id: messageId };
  log("prompt.start", ctx);
  const send = (e) => ws.send(JSON.stringify({ ...e, messageId }));

  // Scripted chain-of-thought (streams as cumulative `reasoning` content).
  let reasoning = "";
  for (const c of chunk("The user said hello — I'll answer briefly and confirm the trace works.", 14)) {
    reasoning += c;
    send({ type: "reasoning", content: reasoning });
    await sleep(50);
  }

  // Scripted answer (streams as cumulative `token` content).
  let answer = "";
  const reply = `Hello! 👋 This is the MOCK agent. The full pipeline works${base.trace_id ? ` — trace ${base.trace_id}` : ""}.`;
  for (const c of chunk(reply, 6)) {
    answer += c;
    send({ type: "token", content: answer });
    await sleep(35);
  }

  send({ type: "execution_complete", success: true });
  log("prompt.complete", { ...ctx, chars: answer.length });
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = {};
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString() || "{}") : {}; } catch {}
    const traceId = (req.headers["x-trace-id"] || "") + "";
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/api-health") {
      res.end(JSON.stringify({ success: true, data: { status: "healthy", service: "mock-modal" } }));
      return;
    }
    if (req.url === "/api-create-sandbox") {
      log("modal.create_sandbox", { trace_id: traceId, session_id: body.session_id, sandbox_id: body.sandbox_id, user_env_var_keys: Object.keys(body.user_env_vars || {}) });
      try {
        startMockBridge({
          control_plane_url: body.control_plane_url,
          session_id: body.session_id,
          sandbox_id: body.sandbox_id,
          sandbox_auth_token: body.sandbox_auth_token,
          trace_id: traceId,
        });
      } catch (e) {
        log("modal.create_sandbox.error", { trace_id: traceId, error: String(e?.message || e) });
      }
      res.end(JSON.stringify({ success: true, data: { modal_object_id: `mock-${body.sandbox_id}` } }));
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

server.listen(PORT, () => log("mock_modal.listen", { port: PORT }));
