// Bootstrap a local demo principal and print a fresh x-api-key on stdout.
//
//   AC_API_KEY=$(node scripts/demo/bootstrap.mjs)
//
// Uses the dev-only /api/inject-test-session (creates user+org+auth session),
// then mints an api-key via /api/me/api-key. Local dev worker only.
const BASE = process.env.AC_URL || "http://localhost:8787";

async function main() {
  const inj = await fetch(`${BASE}/api/inject-test-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }).then((r) => r.json());
  if (!inj?.token) throw new Error(`inject-test-session failed: ${JSON.stringify(inj)}`);

  const minted = await fetch(`${BASE}/api/me/api-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${inj.token}` },
    body: JSON.stringify({ name: "demo" }),
  }).then((r) => r.json());
  if (!minted?.key) throw new Error(`api-key mint failed: ${JSON.stringify(minted)}`);

  // Only the key goes to stdout; diagnostics go to stderr.
  process.stderr.write(`bootstrap: org=${inj.organizationId} user=${inj.userId}\n`);
  process.stdout.write(minted.key);
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
