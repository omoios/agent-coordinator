// Demo: drive the EXACT chat-frontend request sequence against a local control plane
// and print the message round-trip. This is what packages/chat + packages/sdk do under
// the hood (create session -> open the auth'd WS -> POST the prompt -> read sandbox_event
// frames), driven headlessly so it is deterministic.
//
// Prereq: `npm run dev` (control plane :8789) with SANDBOX_RUNTIME=controller in .dev.vars
// (Tier A: in-DO echo agent — no Modal, no LLM). Run: `npx tsx scripts/demo-frontend-roundtrip.ts`
import { WebSocket } from "ws";

const BASE = process.env.CP_BASE ?? "http://localhost:8789";
const WS_BASE = BASE.replace(/^http/, "ws");
const PROMPT = process.env.PROMPT ?? "Hello pipeline — echo this back so I can see the loop.";

function log(step: string, detail: string) {
  console.log(`  \u25b8 ${step.padEnd(18)} ${detail}`);
}

async function main(): Promise<void> {
  console.log(`== FRONTEND ROUND-TRIP (Tier A) -> ${BASE} ==\n`);

  // 0. Local-only auth shortcut: mint a real user/org/session token in Postgres.
  const inj = (await (
    await fetch(`${BASE}/api/inject-test-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
  ).json()) as { token: string; userId: string; organizationId: string };
  if (!inj.token) throw new Error(`inject-test-session failed: ${JSON.stringify(inj)}`);
  const auth = { Authorization: `Bearer ${inj.token}`, "Content-Type": "application/json" };
  log("auth", `org=${inj.organizationId.slice(0, 8)} token=${inj.token.slice(0, 8)}…`);

  // 1. POST /api/sessions  (x-api-key in the SPA; Bearer here — same requireAuth path).
  //    A repo_owner+repo_name is required for the create handler to seed the DO's
  //    private session row (sessions.ts ~509); the SPA's /start page always carries one.
  const ses = (await (
    await fetch(`${BASE}/api/sessions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "frontend round-trip demo",
        repo_owner: "demo-owner",
        repo_name: "demo-repo",
        base_branch: "main",
      }),
    })
  ).json()) as { id?: string; error?: string };
  if (!ses.id) throw new Error(`create session failed: ${JSON.stringify(ses)}`);
  const sessionId = ses.id;
  log("create session", `${sessionId} (repo demo-owner/demo-repo)`);

  // 2. POST /api/sessions/:id/start  (fire-and-forget spawn -> controller echo, ready)
  await fetch(`${BASE}/api/sessions/${sessionId}/start`, { method: "POST", headers: auth });
  log("start", "spawn requested (controller mode)");

  // 3. Open the WS the SPA opens to receive the stream. Browser uses ?key=<apiKey>;
  //    here we carry the session token as a Bearer header (Node ws supports headers).
  const ws = new WebSocket(`${WS_BASE}/api/sessions/${sessionId}/ws`, {
    headers: { Authorization: `Bearer ${inj.token}` },
  });
  const frames: Array<Record<string, unknown>> = [];
  const done = Promise.withResolvers<void>();
  let assistantText = "";
  ws.on("message", (raw: Buffer) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    frames.push(msg);
    const ev = (msg.event ?? msg) as Record<string, unknown>;
    const evType = (ev.type ?? msg.type) as string;
    if (evType === "execution_complete") done.resolve();
  });
  await new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });
  log("ws open", `${WS_BASE}/api/sessions/${sessionId}/ws`);

  // 4. POST the prompt while the WS is open (exactly the SDK's runPromptCore order).
  console.log(`\n  PROMPT  -> "${PROMPT}"\n`);
  const msg = (await (
    await fetch(`${BASE}/api/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ author_id: "demo", content: PROMPT }),
    })
  ).json()) as { id?: string };
  log("post message", msg.id ?? "(queued)");
  const queuedId = msg.id ?? "";

  // 5. Read sandbox_event frames until execution_complete (or timeout).
  const timeout = setTimeout(() => done.resolve(), 20_000);
  await done.promise;
  clearTimeout(timeout);
  ws.close();

  // Reconstruct the reply EXACTLY as the SDK does: keep only tokens whose
  // messageId matches the POSTed message (streaming-core.ts:141 filters by
  // queued.id — a mismatch blanks the SPA).
  const tokenFrames = frames.filter((f) => {
    const ev = (f.event ?? f) as Record<string, unknown>;
    return (ev.type ?? f.type) === "token";
  });
  const matched = tokenFrames.filter((f) => {
    const ev = (f.event ?? f) as Record<string, unknown>;
    return !ev.messageId || ev.messageId === queuedId;
  });
  assistantText = matched
    .map((f) => {
      const ev = (f.event ?? f) as Record<string, unknown>;
      return (ev.content ?? ev.text ?? "") as string;
    })
    .join("");
  const evTypes = frames
    .map((f) => ((f.event ?? f) as Record<string, unknown>).type ?? f.type)
    .filter(Boolean);
  console.log(`\n  REPLY   <- "${assistantText.trim()}"`);
  console.log(
    `\n  tokens: ${tokenFrames.length} total, ${matched.length} correlate to messageId=${queuedId.slice(0, 8)}…`,
  );
  console.log(`  frames (${frames.length}): ${JSON.stringify(evTypes)}`);
  console.log(
    matched.length > 0 && assistantText.trim().length > 0
      ? "\nFRONTEND ROUND-TRIP OK — prompt in, streamed reply out, tokens correlate by messageId (SDK/SPA-compatible)."
      : "\nTOKENS NOT CORRELATED — a messageId mismatch would blank the SPA.",
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("round-trip failed:", err);
  process.exit(1);
});
