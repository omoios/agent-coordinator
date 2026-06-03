/**
 * Bifrost live integration smoke — drives the ACTUAL BifrostGateway adapter
 * (src/lib/model-gateway) against a real Bifrost instance via the neutral
 * ModelGateway interface, including BYOK.
 *
 * Prereq: a live Bifrost at http://localhost:8089 (see infra/bifrost/probe.sh).
 * Run:    npx tsx test/e2e/gateway-smoke-bifrost.ts
 *
 * No real provider key is used: the BYOK secret is a PLACEHOLDER, so there is
 * zero provider spend. Secrets are masked in all output.
 */
import { selectModelGateway } from "../../src/lib/model-gateway";
import type { Env } from "../../src/env";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mask a secret to first/last few chars so logs never carry the full value. */
function mask(s: string): string {
  if (!s) return "(empty)";
  if (s.length <= 8) return `${s.slice(0, 2)}…(${s.length})`;
  return `${s.slice(0, 6)}…${s.slice(-4)} (len=${s.length})`;
}

let failures = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) {
    console.log(`  ✓ ${label}${detail ? `  ${detail}` : ""}`);
  } else {
    failures++;
    console.log(`  ✗ ${label}  FAILED${detail ? `  ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
  const env = {
    MODEL_GATEWAY: "bifrost",
    BIFROST_BASE_URL: "http://localhost:8089",
  } as unknown as Env;

  const gateway = selectModelGateway(env);

  console.log("▶ adapter identity");
  check('name === "bifrost"', gateway.name === "bifrost", `(got "${gateway.name}")`);
  check("isConfigured() === true", gateway.isConfigured() === true);
  check("capabilities.byok === true", gateway.capabilities.byok === true);
  check(
    'sandboxBaseUrl() === "http://localhost:8089"',
    gateway.sandboxBaseUrl() === "http://localhost:8089",
    `(got "${gateway.sandboxBaseUrl()}")`,
  );

  console.log("▶ BYOK: registerProviderKey (PLACEHOLDER secret — no spend)");
  const keyRef = await gateway.registerProviderKey({
    provider: "openai",
    secret: "sk-tenant-byok-PLACEHOLDER",
    models: ["gpt-4o-mini"],
    name: "smoke-byok",
  });
  check("keyRef is uuid-ish", UUID_RE.test(keyRef), `keyRef=${keyRef}`);

  console.log("▶ createTenant (customer)");
  const tenant = await gateway.createTenant({ name: "smoke-customer", maxBudget: 100 });
  check("tenant id returned", typeof tenant === "string" && tenant.length > 0, `tenant=${tenant}`);

  console.log("▶ createGroup (team under tenant)");
  const group = await gateway.createGroup({ name: "smoke-team", tenantRef: tenant });
  check("group id returned", typeof group === "string" && group.length > 0, `group=${group}`);

  console.log("▶ mintRunKey (virtual key under team)");
  const minted = await gateway.mintRunKey({ runId: "smoke-r", tenantId: "smoke", groupRef: group });
  check(
    'minted.secret startsWith "sk-bf-"',
    minted.secret.startsWith("sk-bf-"),
    `secret=${mask(minted.secret)}`,
  );
  check("minted.ref is uuid", UUID_RE.test(minted.ref), `ref=${minted.ref}`);
  check("minted.ref !== minted.secret", minted.ref !== minted.secret);

  console.log("▶ revokeKey(minted.ref)");
  const ok = await gateway.revokeKey(minted.ref);
  check("revokeKey() === true", ok === true);

  console.log("");
  if (failures === 0) {
    console.log("RESULT: PASS — BifrostGateway drives live Bifrost via neutral interface (incl. BYOK)");
  } else {
    console.log(`RESULT: FAIL — ${failures} assertion(s) failed`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("RESULT: FAIL — smoke threw:", err?.message ?? err);
  process.exit(1);
});
