// Prod Tier C — drive the full pipeline against the DEPLOYED control plane using
// OpenRouter via the BYOK-direct gateway (MODEL_GATEWAY=direct). Provisions a
// throwaway prod account, stores the OpenRouter key as a tenant secret, then
// creates a repo-bound session, spawns a REAL Modal sandbox, and reads the reply.
//
// Prereq: OPENROUTER_API_KEY in env. Run: `npx tsx scripts/prod-tier-c.ts`
//   PROVISION_ONLY=1 → stop after storing the key (no Modal spawn, free, fast).
import { WebSocket } from "ws";

const BASE = process.env.CP_BASE ?? "https://agents.omoios.dev";
const WS_BASE = BASE.replace(/^http/, "ws");
// Strip surrounding matched quotes (a value sourced from a quoted `.dev.vars`
// line via `cut -d= -f2-` keeps the quotes; OpenRouter then rejects the
// `Bearer "sk-or-…"` token as "Missing Authentication header").
const _rawKey = (process.env.TIERC_API_KEY ?? process.env.OPENROUTER_API_KEY ?? "").trim();
const KEY =
  _rawKey.length >= 2 && ((_rawKey[0] === '"' && _rawKey.at(-1) === '"') || (_rawKey[0] === "'" && _rawKey.at(-1) === "'"))
    ? _rawKey.slice(1, -1)
    : _rawKey;
const MODEL = process.env.TIERC_MODEL ?? "openrouter/openai/gpt-4o-mini";
// Provider id for the tenant provider-key (PROVIDER_KEY_NAMES). Default openrouter;
// set TIERC_PROVIDER=zai-coding-plan (+ TIERC_API_KEY + TIERC_MODEL=zai-coding-plan/glm-4.6)
// to exercise the Z.ai BYOK path end-to-end against the deployed control plane.
const PROVIDER = process.env.TIERC_PROVIDER ?? "openrouter";
const REPO_OWNER = process.env.TIERC_OWNER ?? "autoworkz";
const REPO_NAME = process.env.TIERC_REPO ?? "agent-coordinator";
const BRANCH = process.env.TIERC_BRANCH ?? "main";
const PROMPT = process.env.PROMPT ?? "Reply with exactly the two words: TIER C-LIVE. Do not use any tools.";
const PROVISION_ONLY = process.env.PROVISION_ONLY === "1";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function log(step: string, detail: string) {
  console.log(`  \u25b8 ${step.padEnd(16)} ${detail}`);
}
async function body(res: Response): Promise<unknown> {
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

async function main(): Promise<void> {
  const reuseToken = (process.env.TIERC_TOKEN ?? "").trim();
  if (!KEY && !reuseToken)
    throw new Error("provider key not in env (set TIERC_API_KEY or OPENROUTER_API_KEY), or pass TIERC_TOKEN to reuse an existing account");
  console.log(`== PROD TIER C -> ${BASE} (model ${MODEL}) ==\n`);

  // 1. account — reuse an existing session token (TIERC_TOKEN) to verify a REAL
  //    org end-to-end, or provision a throwaway account.
  let token = reuseToken;
  if (!token) {
    const email = `tierc-${Date.now()}@example.com`;
    const suRes = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ email, password: `Tc!${Date.now()}xY9z`, name: "Tier C" }),
    });
    const su = (await body(suRes)) as { token?: string; user?: { id?: string } };
    token = su.token ?? suRes.headers.get("set-auth-token") ?? "";
    if (!token) throw new Error(`sign-up: no token. status=${suRes.status} body=${JSON.stringify(su).slice(0, 300)}`);
  }
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: BASE };

  // 2. store the provider key (skipped when reusing a token — that org is
  //    assumed already configured with its key + default model).
  if (!reuseToken) {
    const pk = await body(
      await fetch(`${BASE}/api/provider-keys`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ provider: PROVIDER, apiKey: KEY }),
      }),
    );
    log("store key", JSON.stringify(pk));
  }

  if (PROVISION_ONLY) {
    console.log("\nPROVISION OK — account + OpenRouter key stored. (no spawn)");
    process.exit(0);
  }

  // 3. repo-bound session on an openrouter model
  const ses = (await body(
    await fetch(`${BASE}/api/sessions`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        title: "tier c openrouter",
        repo_owner: REPO_OWNER,
        repo_name: REPO_NAME,
        base_branch: BRANCH,
        model: MODEL,
      }),
    }),
  )) as { id?: string; error?: string };
  if (!ses.id) throw new Error(`create session: ${JSON.stringify(ses)}`);
  const sid = ses.id;
  log("session", sid);

  // 4. WS first (so we catch the spawn lifecycle), then start, then prompt
  const ws = new WebSocket(`${WS_BASE}/api/sessions/${sid}/ws`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const seen: string[] = [];
  let reply = "";
  let status = "";
  let errored = "";
  const done = Promise.withResolvers<void>();
  ws.on("message", (raw: Buffer) => {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const ev = (m.event ?? m) as Record<string, unknown>;
    const t = (ev.type ?? m.type) as string;
    seen.push(t);
    if (t === "sandbox_status" || t === "status") status = String(ev.status ?? ev.state ?? status);
    if (t === "token") {
      const x = ev.content ?? ev.text;
      if (typeof x === "string") reply += x;
    }
    if (t === "error" || t === "fatal_error" || t === "sandbox_error") {
      errored = JSON.stringify(ev).slice(0, 500);
      done.resolve();
    }
    if (t === "execution_complete") done.resolve();
  });
  await new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });
  log("ws open", "spawning real Modal sandbox…");

  const st = await body(await fetch(`${BASE}/api/sessions/${sid}/start`, { method: "POST", headers: auth }));
  log("start", JSON.stringify(st));

  // 5. enqueue the prompt — the DO dispatches it once the sandbox reaches ready
  const msg = (await body(
    await fetch(`${BASE}/api/sessions/${sid}/messages`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ author_id: "tierc", content: PROMPT }),
    }),
  )) as { id?: string };
  log("prompt", `${msg.id ?? "(queued)"} :: "${PROMPT}"`);

  // 6. observe up to 5 min (real sandbox boot + clone + opencode + model call)
  const timeout = setTimeout(() => done.resolve(), 300_000);
  const statusTimer = setInterval(() => log("…status", `${status || "pending"} / frames=${seen.length}`), 15_000);
  await done.promise;
  clearTimeout(timeout);
  clearInterval(statusTimer);
  ws.close();

  console.log(`\n  REPLY   <- "${reply.trim()}"`);
  if (errored) console.log(`  ERROR   <- ${errored}`);
  console.log(`  status: ${status || "(none reached)"}`);
  console.log(`  frames (${seen.length}): ${JSON.stringify([...new Set(seen)])}`);
  console.log(
    reply.trim().length > 0
      ? "\nTIER C OK — real Modal sandbox ran the OpenRouter agent and streamed a reply back through the deployed control plane."
      : "\nNO REPLY — inspect status/error above (then `npm run logs` for the deployed trace).",
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("prod tier c failed:", err);
  process.exit(1);
});
