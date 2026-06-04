// SDK end-to-end smoke test against production.
//
// Skipped unless AC_API_KEY is set. CI / local-dev runs `vitest run` and gets
// the pass/skip line; manually setting AC_API_KEY makes it actually exercise
// the deployed worker, Modal sandbox, and Fireworks model.

import { describe, expect, it, beforeAll } from "vitest";
import { AgentCoordinator, type StreamEvent } from "../src/index.js";

const AC_API_KEY = process.env.AC_API_KEY;
const AC_URL = process.env.AC_URL;

const describeIfKey = AC_API_KEY ? describe : describe.skip;

describeIfKey("agent-coordinator SDK e2e", () => {
  // Constructed in beforeAll, not at suite-body level: a skipped suite still
  // executes its body during collection, and `new AgentCoordinator` throws on a
  // missing apiKey — which would fail collection whenever AC_API_KEY is unset.
  let client: AgentCoordinator;
  beforeAll(() => {
    client = new AgentCoordinator({
      apiKey: AC_API_KEY!,
      // This suite is explicitly "against production": when AC_URL is unset we
      // target the deployed worker. The prod URL lives here, in the opt-in prod
      // smoke test — NOT as a global SDK default every consumer silently inherits.
      url: AC_URL ?? "https://agent-coordinator.kevin-c73.workers.dev",
    });
  });

  it("ask() round-trip returns a non-empty answer", async () => {
    const me = await client.me();
    expect(me.userId).toBeTruthy();
    expect(me.organizationId).toBeTruthy();

    const session = await client.sessions.create({
      title: "sdk-smoke ask",
      repo: "octocat/Hello-World",
      model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
    });
    await session.start();

    const reply = await session.ask("Reply with one word: pong", {
      timeoutMs: 180_000,
    });
    expect(reply.length).toBeGreaterThan(0);
    expect(reply.toLowerCase()).toContain("pong");
  }, 240_000);

  it("stream() yields multiple typed events ending in `done`", async () => {
    const session = await client.sessions.create({
      title: "sdk-smoke stream",
      repo: "octocat/Hello-World",
      model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
    });
    await session.start();

    const events: StreamEvent[] = [];
    let lastDone: StreamEvent | undefined;
    for await (const ev of session.stream(
      "Write three short bullets about typewriters.",
      { timeoutMs: 180_000 },
    )) {
      events.push(ev);
      if (ev.type === "done") {
        lastDone = ev;
        break;
      }
    }

    expect(lastDone?.type).toBe("done");
    if (lastDone?.type === "done") {
      expect(lastDone.success).toBe(true);
      expect(lastDone.text.length).toBeGreaterThan(0);
    }

    // We expect to see at least one token event (the bridge always emits
    // at least one cumulative-text event before execution_complete).
    expect(events.some((e) => e.type === "token")).toBe(true);
  }, 240_000);

  it("files.put writes to /workspace and the agent can read it back", async () => {
    const session = await client.sessions.create({
      title: "sdk-smoke files",
      repo: "octocat/Hello-World",
      model: "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
    });
    await session.start();

    // Wait for sandbox to come up before putting a file.
    const deadline = Date.now() + 120_000;
    let put: { success: boolean; bytes?: number } | null = null;
    while (Date.now() < deadline) {
      try {
        put = await session.files.put(
          "/workspace/Hello-World/SDK_NOTES.md",
          "# SDK Smoke\n\nWritten by the SDK e2e test.\n",
        );
        break;
      } catch (e: unknown) {
        // 409 SandboxNotConnected — keep polling
        if ((e as { status?: number }).status === 409) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        throw e;
      }
    }
    expect(put?.success).toBe(true);
    expect(put?.bytes).toBeGreaterThan(0);

    const reply = await session.ask(
      "Read SDK_NOTES.md and return its content verbatim.",
      { timeoutMs: 180_000 },
    );
    expect(reply).toContain("SDK Smoke");
  }, 300_000);
});
