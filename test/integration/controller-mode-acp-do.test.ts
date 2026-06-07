/**
 * ACP-mode cutover — prompt → ACP tokens through the REAL SessionDO.
 *
 * The sibling of controller-mode-do.test.ts, but the agent is driven via the
 * REAL ACP stack (AcpClient over the durable transport, an in-DO AcpRouter as the
 * echo agent — the production variant swaps the in-DO router for a real sandbox
 * WS via CfWsFrameTransport.feed). Flip the DO into `acp` mode, POST a prompt,
 * and assert the agent's tokens stream to the client over the SAME
 * sandbox_event broadcast path — no Modal, no sandbox WS, no network.
 *
 * If green: the DO's ACP dispatch + AcpClient handler + durable transport +
 * broadcast are wired end-to-end through the actual SessionDO.
 *
 * @rule R28 — ACP runs over the durable transport through the real DO
 */
import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { signupPrincipal, mintApiKey, authFetch } from "../helpers/auth";

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function collectFramesUntil(ws: WebSocket, done: (d: string) => boolean, ms: number): Promise<string[]> {
  const frames: string[] = [];
  const { promise, resolve } = Promise.withResolvers<string[]>();
  const timer = setTimeout(() => resolve(frames), ms);
  ws.addEventListener("message", (ev: MessageEvent) => {
    const data = typeof ev.data === "string" ? ev.data : "";
    frames.push(data);
    if (done(data)) {
      clearTimeout(timer);
      resolve(frames);
    }
  });
  return promise;
}

describe("acp-mode cutover — prompt → ACP tokens through the real DO", () => {
  let cookie: string;
  let orgId: string;
  let apiKey: string;
  let sessionId: string;

  beforeAll(async () => {
    const principal = await signupPrincipal("acp-mode");
    cookie = principal.cookie;
    orgId = principal.orgId;
    apiKey = await mintApiKey(cookie, ["sessions:connect"]);
    const createRes = await authFetch("POST", "/api/sessions", cookie, { title: "ACP Mode Session" });
    expect(createRes.status).toBe(201);
    sessionId = ((await createRes.json()) as { id: string }).id;
  });

  it("streams the ACP agent's tokens to a Worker-route client with no sandbox", async () => {
    const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${orgId}:${sessionId}`));

    const initRes = await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo_owner: "acme", repo_name: "web", organization_id: orgId, model: "openai/gpt-4o" }),
    });
    expect(initRes.status).toBe(200);

    const modeRes = await stub.fetch("http://localhost/?action=__set_runtime_mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "acp" }),
    });
    expect(modeRes.status).toBe(200);
    expect(((await modeRes.json()) as { mode: string }).mode).toBe("acp");

    const clientRes = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/ws?key=${encodeURIComponent(apiKey)}`,
      { headers: { Upgrade: "websocket" } },
    );
    expect(clientRes.status).toBe(101);
    const clientWs = clientRes.webSocket!;
    clientWs.accept();

    const framesP = collectFramesUntil(
      clientWs,
      (d) => d.includes("sandbox_event") && d.includes("execution_complete"),
      3000,
    );
    await delay(50);

    const msgRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "test-user", content: "echo me back now" }),
    });
    expect(msgRes.status).toBe(201);

    const frames = await framesP;
    clientWs.close();

    const sandboxEvents = frames
      .map((f) => {
        try {
          return JSON.parse(f) as { type: string; event?: { type?: string; text?: string } };
        } catch {
          return null;
        }
      })
      .filter((p): p is { type: string; event: { type?: string; text?: string } } => p?.type === "sandbox_event" && !!p.event);

    const tokenTexts = sandboxEvents.filter((e) => e.event.type === "token").map((e) => e.event.text ?? "");
    expect(tokenTexts.length).toBeGreaterThan(0);
    expect(tokenTexts.join("")).toContain("echo me back now"); // ACP agent echoed the prompt

    const kinds = sandboxEvents.map((e) => e.event.type);
    expect(kinds).toContain("execution_complete");
    expect(kinds.at(-1)).toBe("execution_complete");
  });
});
