/**
 * LiteLLM live-integration smoke for the neutral model-gateway layer.
 *
 * Exercises the ACTUAL src/lib/model-gateway module (selectModelGateway) against
 * a live LiteLLM proxy on :4000, proving the neutral layer mints/uses/revokes a
 * run-scoped key end-to-end and that BYOK fails closed.
 *
 * Manual smoke (not part of `npm test`). Requires the local proxy up:
 *   npm run smoke:gateway
 *
 * Reads the master key from infra/litellm/.env. Never prints a full secret —
 * keys are masked to their first ~10 chars.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { Env } from "../../src/env";
import { selectModelGateway, GatewayUnsupportedError } from "../../src/lib/model-gateway";

const PROXY = "http://localhost:4000";
const MODEL = "dev-mock";
const EXPECTED_CONTENT = "pong-from-litellm";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

/** Show only the first ~10 chars of any secret, never the rest. */
function mask(secret: string): string {
  if (!secret) return "<empty>";
  return `${secret.slice(0, 10)}***`;
}

/** Read LITELLM_MASTER_KEY from infra/litellm/.env (gitignored). */
function readMasterKey(): string {
  const envPath = resolve(repoRoot, "infra", "litellm", ".env");
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split("\n")) {
    const m = line.match(/^\s*LITELLM_MASTER_KEY\s*=\s*(.+?)\s*$/);
    if (m) return m[1];
  }
  throw new Error(`LITELLM_MASTER_KEY not found in ${envPath}`);
}

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}${detail ? `  (${detail})` : ""}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}${detail ? `  (${detail})` : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("=== LiteLLM gateway live smoke ===");

  const masterKey = readMasterKey();
  console.log(`proxy: ${PROXY}  master-key: ${mask(masterKey)}`);

  // Minimal env: only the keys the LiteLLM adapter reads.
  const env = {
    MODEL_GATEWAY: "litellm",
    LITELLM_BASE_URL: PROXY,
    LITELLM_MASTER_KEY: masterKey,
  } as unknown as Env;

  // --- gateway selection + capabilities ---
  const gateway = selectModelGateway(env);
  check("gateway.name === 'litellm'", gateway.name === "litellm", gateway.name);
  check("gateway.isConfigured() === true", gateway.isConfigured() === true);
  check("gateway.capabilities.byok === false", gateway.capabilities.byok === false);
  check(
    "gateway.sandboxBaseUrl() === proxy",
    gateway.sandboxBaseUrl() === PROXY,
    String(gateway.sandboxBaseUrl()),
  );

  // --- mint a run-scoped key ---
  const runId = `smoke-${Date.now()}`;
  const minted = await gateway.mintRunKey({
    runId,
    tenantId: "smoke-org",
    models: [MODEL],
  });
  console.log(`minted run key: ${mask(minted.secret)}  (runId=${runId})`);
  check("minted.secret starts with 'sk-'", minted.secret.startsWith("sk-"));
  check("minted.ref === minted.secret (LiteLLM)", minted.ref === minted.secret);

  // --- use the minted key against the live proxy ---
  let content: unknown;
  try {
    const res = await fetch(`${PROXY}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${minted.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: "ping" }],
      }),
    });
    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    content = body.choices?.[0]?.message?.content;
    check(
      `chat completion content === '${EXPECTED_CONTENT}'`,
      content === EXPECTED_CONTENT,
      `status=${res.status} content=${JSON.stringify(content)}`,
    );
  } catch (err) {
    check("chat completion via minted key", false, String(err));
  }

  // --- revoke, then confirm the key is gone ---
  const revoked = await gateway.revokeKey(minted.ref);
  check("gateway.revokeKey(ref) === true", revoked === true);

  // /key/info should 404 for a deleted key.
  const infoRes = await fetch(
    `${PROXY}/key/info?key=${encodeURIComponent(minted.ref)}`,
    { headers: { Authorization: `Bearer ${masterKey}` } },
  );
  check("revoked key /key/info returns 404", infoRes.status === 404, `status=${infoRes.status}`);

  // The revoked key must no longer authenticate against the proxy.
  const reuseRes = await fetch(`${PROXY}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${minted.secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "ping" }] }),
  });
  check(
    "revoked key no longer authenticates",
    reuseRes.status === 401 || reuseRes.status === 403,
    `status=${reuseRes.status}`,
  );

  // --- BYOK is unsupported on the LiteLLM (OSS) adapter: must fail closed ---
  let byokRejected = false;
  let byokErrName = "";
  try {
    await gateway.registerProviderKey({ provider: "openai", secret: "x" });
  } catch (err) {
    byokRejected = err instanceof GatewayUnsupportedError;
    byokErrName = err instanceof Error ? err.name : typeof err;
  }
  check(
    "registerProviderKey rejects with GatewayUnsupportedError",
    byokRejected,
    byokErrName,
  );

  console.log("");
  console.log(`=== RESULT: ${failed === 0 ? "PASS" : "FAIL"}  (${passed} passed, ${failed} failed) ===`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("smoke crashed:", err);
  process.exitCode = 1;
});
