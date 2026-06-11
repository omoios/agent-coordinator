// Prod SPA provisioning — set up everything the chat SPA needs to drive a real
// Tier C session against the DEPLOYED control plane, WITHOUT spawning a sandbox
// here (the SPA does the create/start/stream itself once it holds the key).
//
// Steps (all against prod, BYOK-direct gateway / MODEL_GATEWAY=direct):
//   1. sign up a throwaway prod account              -> Bearer session token
//   2. store the OpenRouter key as a tenant secret   -> POST /api/provider-keys
//   3. self-mint a least-privilege ac_ api-key        -> POST /api/me/api-key
//
// The ac_ key is the ONE secret the SPA needs (VITE_API_KEY). To keep it out of
// the transcript and the repo, it is written to a /tmp file (outside the repo)
// and only a MASKED preview is printed.
//
// Prereq: OPENROUTER_API_KEY in env. Run: `npx tsx scripts/prod-spa-provision.ts`
import { writeFileSync } from "node:fs";

const BASE = process.env.CP_BASE ?? "https://agent-coordinator.kevin-c73.workers.dev";
// Strip surrounding matched quotes + whitespace. Guards the #1 footgun: a value
// sourced from a quoted `.dev.vars` line (OPENROUTER_API_KEY="sk-or-…") via a
// naive `cut -d= -f2-` keeps the quotes, and a `Bearer "sk-or-…"` token is
// rejected by OpenRouter as "Missing Authentication header".
function cleanSecret(raw: string): string {
  const t = raw.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.at(-1) === '"') || (t[0] === "'" && t.at(-1) === "'"))) {
    return t.slice(1, -1);
  }
  return t;
}
const KEY = cleanSecret(process.env.OPENROUTER_API_KEY ?? "");
const OUT = process.env.SPA_SESSION_OUT ?? "/tmp/ac-spa-session.json";

function mask(s: string): string {
  if (s.length <= 10) return "***";
  return `${s.slice(0, 6)}…${s.slice(-4)} (len=${s.length})`;
}
function log(step: string, detail: string): void {
  console.log(`  \u25b8 ${step.padEnd(14)} ${detail}`);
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
  if (!KEY) throw new Error("OPENROUTER_API_KEY not in env");
  console.log(`== PROD SPA PROVISION -> ${BASE} ==\n`);

  // 1. throwaway account (Better Auth email sign-up)
  const email = `spa-${Date.now()}@example.com`;
  const password = `Sp!${Date.now()}xY9z`;
  const suRes = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ email, password, name: "SPA Tier C" }),
  });
  const su = (await body(suRes)) as { token?: string; user?: { id?: string } };
  const token = su.token ?? suRes.headers.get("set-auth-token") ?? "";
  if (!token) {
    throw new Error(`sign-up: no token. status=${suRes.status} body=${JSON.stringify(su).slice(0, 300)}`);
  }
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: BASE };
  log("account", email);

  // 2. store the OpenRouter key as a tenant secret (scoped to this account's org)
  const pk = (await body(
    await fetch(`${BASE}/api/provider-keys`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ provider: "openrouter", apiKey: KEY }),
    }),
  )) as Record<string, unknown>;
  log("provider-key", JSON.stringify(pk));

  // 3. self-mint a least-privilege ac_ api-key (DEFAULT_SCOPES: run create/manage/stream)
  const mintRes = await fetch(`${BASE}/api/me/api-key`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ name: "spa-tier-c" }),
  });
  const mint = (await body(mintRes)) as {
    id?: string;
    key?: string;
    organizationId?: string;
    scopes?: string[];
    error?: string;
  };
  if (!mint.key) {
    throw new Error(`mint api-key: status=${mintRes.status} body=${JSON.stringify(mint).slice(0, 300)}`);
  }
  log("api-key", `${mask(mint.key)} scopes=${JSON.stringify(mint.scopes)} org=${mint.organizationId}`);

  // Persist the session details OUTSIDE the repo (gitignored /tmp); never printed plain.
  writeFileSync(
    OUT,
    JSON.stringify({ baseUrl: BASE, apiKey: mint.key, apiKeyId: mint.id, email, organizationId: mint.organizationId }, null, 2),
  );
  log("written", OUT);

  console.log(
    `\nPROVISION OK — account + OpenRouter key + ac_ api-key ready.\n` +
      `The SPA reads VITE_API_KEY from ${OUT}. No spawn happened here (the SPA does that).`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("prod spa provision failed:", err);
  process.exit(1);
});
