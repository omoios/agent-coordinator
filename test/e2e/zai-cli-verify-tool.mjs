// Authoritative tool-call verifier — drives a prompt through the SAME SDK the
// CLI is built on (packages/sdk) and inspects the raw stream events.
//
// The CLI's one-shot `ask` view collapses tool output to a status glyph, so we
// use the SDK directly to assert the unforgeable fact: a `tool_call` event came
// back carrying the tool's actual `output` (opencode's real stdout), plus a
// final assistant answer that incorporates it.
//
// Env:
//   AC_URL, AC_API_KEY, AC_MODEL  (required)
//   AC_SESSION_ID                 (reuse an existing, already-started session)
//   PROMPT                        (the tool-triggering instruction)
//   NONCE                         (string the tool must echo; proves execution)
//   TIMEOUT_MS                    (default 180000)

import { pathToFileURL } from "node:url";
import { join } from "node:path";

const ROOT = process.env.AC_ROOT || process.cwd();
const sdkPath = join(ROOT, "packages", "sdk", "dist", "index.js");
const { AgentCoordinator } = await import(pathToFileURL(sdkPath).href);

const url = process.env.AC_URL;
const apiKey = process.env.AC_API_KEY;
const sessionId = process.env.AC_SESSION_ID;
const prompt = process.env.PROMPT || "Use the bash tool to run: echo READY. Then report what it printed.";
const nonce = process.env.NONCE || "";
const timeoutMs = Number(process.env.TIMEOUT_MS || 180_000);

if (!url || !apiKey || !sessionId) {
  console.error("verify-tool: AC_URL, AC_API_KEY, AC_SESSION_ID are required");
  process.exit(2);
}

const client = new AgentCoordinator({ apiKey, url });
const session = client.sessions.get(sessionId);

const toolCalls = new Map();
let text = "";
let reasoning = "";
let sawDone = false;

try {
  for await (const ev of session.stream(prompt, { authorId: "smoke-verifier", timeoutMs })) {
    if (ev.type === "token") {
      text = ev.accumulated;
    } else if (ev.type === "reasoning") {
      reasoning = ev.accumulated;
    } else if (ev.type === "tool_call") {
      const prev = toolCalls.get(ev.callId) || {};
      toolCalls.set(ev.callId, {
        callId: ev.callId,
        tool: ev.tool || prev.tool || "",
        status: ev.status || prev.status || "",
        // keep the longest output seen for this call id
        output: (ev.output && ev.output.length > (prev.output?.length || 0)) ? ev.output : (prev.output || ""),
      });
    } else if (ev.type === "done") {
      text = ev.text || text;
      sawDone = true;
    }
  }
} catch (e) {
  console.error("verify-tool: stream error:", e instanceof Error ? e.message : String(e));
  process.exit(1);
}

const calls = [...toolCalls.values()];
const withOutput = calls.filter((c) => c.output && c.output.trim().length > 0);
const nonceInOutput = nonce ? withOutput.some((c) => c.output.includes(nonce)) : withOutput.length > 0;
const nonceInText = nonce ? text.includes(nonce) : true;

console.log(JSON.stringify({
  sawDone,
  finalText: text.slice(0, 400),
  reasoningChars: reasoning.length,
  toolCalls: calls.map((c) => ({
    tool: c.tool,
    status: c.status,
    outputPreview: (c.output || "").slice(0, 200),
    outputChars: (c.output || "").length,
  })),
  checks: {
    sawToolCall: calls.length > 0,
    sawToolOutput: withOutput.length > 0,
    nonceInToolOutput: nonceInOutput,
    nonceInFinalText: nonceInText,
  },
}, null, 2));

// Pass criteria: at least one tool call returned with non-empty output, the
// nonce appears in that tool output (proves real execution), and the model's
// final answer reflects it.
const pass = calls.length > 0 && withOutput.length > 0 && nonceInOutput && nonceInText && sawDone;
process.exit(pass ? 0 : 1);
