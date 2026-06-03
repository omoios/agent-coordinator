export const meta = {
  name: 'complete-environment-validation',
  description: 'Integrate the Modal validation job (Phase 4), build spawn consumption (Phase 5), verify green, adversarially review, then deploy + run real E2E',
  phases: [
    { title: 'Integrate', detail: 'review Phase 4 Modal job vs the worker contract; run pytest; fix' },
    { title: 'Phase5', detail: 'doSpawn consumes a verified profile (TS + coordinated Modal create_sandbox)' },
    { title: 'Verify', detail: 'tsc + npm test + pytest all green (loop-fix)' },
    { title: 'Review', detail: 'adversarial review of Phase 4+5; verify + fix confirmed findings' },
    { title: 'Deploy', detail: 'deploy Modal + worker, smoke, real E2E (or emit runbook if unauthed)' },
  ],
}

const REPO = '/Users/kevinhill/Coding/Projects/agent-coordinator'

// The control-plane contract the Modal side MUST match exactly.
const CONTRACT = `
CALLBACK CONTRACT (worker route POST /internal/environment-validation-callback):
- Auth header: "Authorization: Bearer <timestampMs>.<hex HMAC-SHA256(MODAL_API_SECRET, timestampMs)>" (sign ONLY the ms timestamp string). Worker verify is src/lib/modal-auth.ts:verifyModalToken (5-min window).
- Body (success): { "run_id", "tenant_id", "report": ValidationReport }
- Body (failure): { "run_id", "tenant_id", "failure": { "status": "error"|"timed_out"|"cancelled", "error": "<msg>" } }
- ValidationReport (CAMELCASE keys — the worker parses src/lib/environment-confidence.ts:ValidationReport):
  { "commands": [ { "phase":"install|setup|test|lint|build", "command":string, "exitCode":int, "durationMs":int, "outputTail":string } ],
    "servicesStarted":bool, "servicesMocked":bool, "secretsPresent":[string], "secretsMissing":[string],
    "generatedFilesUsed":[string], "testsSkipped":bool, "smokePassed":bool, "partiallyPassed":bool }
- The worker dispatch the Modal endpoint receives is in src/index.ts (POST /api/environments/:id/validate): snake_case
  { run_id, tenant_id, repo_owner, repo_name, branch, base_image, package_manager, install_commands[], setup_commands[],
    test_commands[], lint_commands[], build_commands[], required_secrets[], present_secrets[], missing_secrets[], callback_url }.
  The endpoint must return { "sandbox_id": "<id>" } synchronously.
`

const VERIFY_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    allGreen: { type: 'boolean' },
    tscOk: { type: 'boolean' },
    vitest: { type: 'string', description: 'e.g. "591 passed / 6 skipped / 0 failed"' },
    pytest: { type: 'string', description: 'pytest summary for both python packages' },
    failures: { type: 'array', items: { type: 'string' } },
  },
  required: ['allGreen', 'tscOk', 'vitest', 'pytest', 'failures'],
}

const FINDINGS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          severity: { type: 'string', enum: ['blocking', 'high', 'medium', 'low'] },
          file: { type: 'string' }, line: { type: 'string' },
          title: { type: 'string' }, detail: { type: 'string' }, suggestedFix: { type: 'string' },
        },
        required: ['severity', 'file', 'title', 'detail', 'suggestedFix'],
      },
    },
  },
  required: ['findings'],
}

const VERDICT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { isReal: { type: 'boolean' }, reasoning: { type: 'string' }, severity: { type: 'string', enum: ['blocking', 'high', 'medium', 'low'] } },
  required: ['isReal', 'reasoning', 'severity'],
}

const DEPLOY_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    modalDeployed: { type: 'boolean' },
    workerDeployed: { type: 'boolean' },
    smokePassed: { type: 'boolean' },
    e2eRan: { type: 'boolean' },
    e2eVerdict: { type: 'string', description: 'what the E2E observed: did a profile flip to verified/failed?' },
    blockers: { type: 'array', items: { type: 'string' }, description: 'e.g. "modal not authed", "wrangler not authed"' },
    runbook: { type: 'array', items: { type: 'string' }, description: 'exact commands for any manual step still needed' },
  },
  required: ['modalDeployed', 'workerDeployed', 'smokePassed', 'e2eRan', 'e2eVerdict', 'blockers', 'runbook'],
}

const IMPL = 'general-purpose'

// ── Phase A: integrate + verify the Phase 4 Modal job ──────────────────────────
phase('Integrate')
log('Reviewing the Modal validation job against the worker callback contract')
const integrate = await agent(
  `A background agent just built the Modal "environment validation" data plane in ${REPO} (packages/modal-infra: web_api.py api_validate_environment, scheduler/environment_validator.py, sandbox/manager.py create_validation_sandbox; packages/sandbox-runtime: entrypoint.py validation boot mode; + pytest files). Your job: make it CORRECT and TESTED.
${CONTRACT}
Do:
1. Read the new/changed Python files. Verify the assembled report + callback EXACTLY match the contract above — especially the CAMELCASE report keys (exitCode/durationMs/outputTail, servicesStarted, secretsPresent/Missing, generatedFilesUsed, testsSkipped, smokePassed, partiallyPassed) and the HMAC token format. Fix ANY mismatch (a wrong key name silently breaks the worker's scoring).
2. Verify the new endpoint + worker module are registered for deploy.py / -m src (mirror how scheduler/image_builder is wired) — the function must actually deploy.
3. Run the Python unit tests for BOTH packages (discover the exact command — likely \`uv run pytest\` in each of packages/modal-infra and packages/sandbox-runtime; respect their uv envs). Fix failures. Provider-neutral; namespace rename (agent_coordinator_sandbox_runtime); deploy via deploy.py only.
Report: each file touched (1-line purpose), the contract-match verdict (PASS/issues-fixed), and the pytest result for both packages.`,
  { agentType: IMPL, phase: 'Integrate' },
)

// ── Phase B: Phase 5 — spawn consumes a verified profile ───────────────────────
phase('Phase5')
log('Wiring doSpawn to consume a verified environment profile (TS + Modal create_sandbox)')
const phase5 = await agent(
  `Implement Phase 5 in ${REPO}: an agent run whose session is bound to a VERIFIED environment profile should spawn its sandbox using that profile's base image + setup commands. This is a COUPLED TS + Modal change — do BOTH so it can't half-break a spawn.

TS (src/do/session-do.ts, the doSpawn method ~L1740-2005):
- The session row already has environment_profile_id (opaque string today; used only for secret scoping at ~L1869). The DO has Postgres access: \`withPgDb(this.env.HYPERDRIVE.connectionString, ...)\` (already imported, used at ~L1096). Import environmentProfile from ../db/pg/schema.
- When session.environment_profile_id is set AND HYPERDRIVE is available, load the profile (tenant-scoped: tenantId == session.organization_id). If profile.validationStatus === "verified", take its baseImage (string|null) and setupCommands (JSON-text → string[]). Wrap in try/catch + log on failure; NEVER let a profile-load error abort the spawn.
- Add to createConfig (the object POSTed to Modal api_create_sandbox, ~L1989): environment_base_image (string|null) and environment_setup_commands (string[]). ONLY set them for a verified profile; otherwise omit/null.

Modal (packages/modal-infra/src/web_api.py api_create_sandbox + sandbox/manager.py create_sandbox + the create-sandbox pydantic request model, and packages/sandbox-runtime entrypoint if needed):
- The create-sandbox request model MUST accept the two new optional fields (pydantic will 422 on unknown fields otherwise — this is the load-bearing reason both sides change together). Add environment_base_image / environment_setup_commands as optional.
- create_sandbox: if environment_base_image is provided + safe, use it as the image (mirror how base_image/repo-image selection already works; for V1 you may keep the default base and just thread the setup commands if custom images are risky — but the fields MUST be accepted without error). Make the entrypoint run environment_setup_commands during setup if provided (mirror the .openinspect/setup.sh hook path), additively.

Tests:
- A TS test proving createConfig carries the profile's base_image + setup commands ONLY when the profile is verified (find how spawn/Modal-call is tested in test/session-do*.test.ts or routes-do; if a clean seam doesn't exist, add a minimal one — but keep all existing tests green).
- A Python test that create_sandbox accepts + honors the new fields.

Constraints: surgical edits to session-do.ts (it is a large critical actor — match its style, add a small private helper if needed, do not extract modules). Keep RESERVED_SYSTEM_KEYS merge order unchanged. Provider-neutral. Keep \`npx tsc --noEmit\` and \`npm test\` green.
Report: files touched, the new fields' names, how the test proves consumption, and any assumption (esp. custom base_image handling).`,
  { agentType: IMPL, phase: 'Phase5' },
)

// ── Phase C: full local verification gate (loop-fix until green) ───────────────
phase('Verify')
async function runVerify() {
  return agent(
    `In ${REPO}, run the full verification and report precisely. Ensure pg0 is up first (port 5440; the env tests need it — \`nc -z 127.0.0.1 5440\`; if down, note it). Run:
1. \`npx tsc --noEmit\` (TS typecheck).
2. \`npm test\` (vitest full suite) — capture "N passed / M skipped / K failed".
3. Python: \`uv run pytest\` in packages/modal-infra AND packages/sandbox-runtime — capture summaries.
allGreen = tsc exit 0 AND vitest 0 failed AND pytest 0 failed in both packages. List each concrete failure (file + test + reason) in failures[].`,
    { agentType: IMPL, phase: 'Verify', schema: VERIFY_SCHEMA },
  )
}
let verify = await runVerify()
let fixAttempts = 0
while (!verify.allGreen && fixAttempts < 3) {
  fixAttempts += 1
  log(`Verification RED (attempt ${fixAttempts}) — fixing ${verify.failures.length} failure(s)`)
  await agent(
    `In ${REPO}, fix EXACTLY these verification failures, then stop. Do not refactor unrelated code. Keep changes minimal and aligned with existing style. Failures:\n${JSON.stringify(verify.failures, null, 2)}\n\nThe new feature spans: src/lib/environment-*.ts, src/index.ts env/validate/callback routes, src/do/session-do.ts (Phase 5), packages/modal-infra + packages/sandbox-runtime (validation job + create_sandbox). Re-run the relevant checks as you go.`,
    { agentType: IMPL, phase: 'Verify' },
  )
  verify = await runVerify()
}

// ── Phase D: adversarial review of the new Phase 4+5 surface ───────────────────
phase('Review')
const DIMENSIONS = [
  { key: 'contract-match', prompt: `Review whether the Modal validation job's callback EXACTLY matches the worker contract below. Read packages/modal-infra/src/scheduler/environment_validator.py + web_api.py + entrypoint validation mode AND src/lib/environment-confidence.ts + src/index.ts callback route. Flag ANY key-name/type/HMAC mismatch (a wrong camelCase key = silent scoring corruption).\n${CONTRACT}` },
  { key: 'tenant-spawn-safety', prompt: `Review Phase 5 (src/do/session-do.ts doSpawn + Modal create_sandbox) for: (1) the verified-profile load is tenant-scoped (tenantId == session.organization_id) and a load error never aborts the spawn; (2) only validationStatus==="verified" profiles are consumed; (3) RESERVED_SYSTEM_KEYS merge order unchanged; (4) the new createConfig fields don't collide with system vars or leak across tenants; (5) the Modal create-sandbox pydantic model accepts the new fields (no 422). Report concrete defects with file:line.` },
  { key: 'python-correctness', prompt: `Review the Modal validation Python (web_api.py api_validate_environment, scheduler/environment_validator.py, sandbox/manager.py create_validation_sandbox, entrypoint validation mode) for: running ALL command phases even on non-zero exit (don't abort early), correct partiallyPassed logic, secret values NOT injected (only present/missing keys echoed), timeouts, redaction of outputTail, and infra-failure → failure callback. Report concrete defects with file:line.` },
]
const reviewed = await pipeline(
  DIMENSIONS,
  (d) => agent(d.prompt, { label: `review:${d.key}`, phase: 'Review', schema: FINDINGS_SCHEMA }),
  (r, d) => parallel((r.findings || []).map((f) => () =>
    agent(`Adversarially verify this finding by reading the actual code at ${REPO}. Default isReal=false if the code is correct. Finding:\n${JSON.stringify(f, null, 2)}`,
      { label: `verify:${d.key}`, phase: 'Review', schema: VERDICT_SCHEMA }).then((v) => ({ ...f, dimension: d.key, verdict: v })))),
)
const confirmed = reviewed.flat().filter(Boolean).filter((f) => f.verdict && f.verdict.isReal)
if (confirmed.length > 0) {
  log(`Fixing ${confirmed.length} confirmed review finding(s)`)
  await agent(
    `In ${REPO}, fix these CONFIRMED defects in the environment-validation feature, minimally and in-style. Then ensure \`npx tsc --noEmit\`, \`npm test\`, and pytest (both python packages) stay green. Findings:\n${JSON.stringify(confirmed, null, 2)}`,
    { agentType: IMPL, phase: 'Review' },
  )
  verify = await runVerify()
}

// ── Phase E: deploy + smoke + real E2E (best-effort; honest if unauthed) ───────
phase('Deploy')
log('Deploying Modal + worker and running E2E (or emitting a runbook if auth is unavailable)')
const deploy = await agent(
  `In ${REPO}, take the environment-validation feature to a real end-to-end proof. Be honest and non-destructive.
1. AUTH CHECK: is Modal authed? (\`modal token current\` or ~/.modal.toml). Is wrangler authed? (\`wrangler whoami\`, or CLOUDFLARE_API_TOKEN set). If a tool is NOT authed, DO NOT attempt interactive login — record it as a blocker and put the exact command in runbook[].
2. DEPLOY (only what is authed): Modal — \`cd packages/modal-infra && modal deploy deploy.py\` (NEVER src/app.py). Worker — \`cd ${REPO} && npm run deploy\` (wrangler deploy). Capture success/failure of each.
3. SMOKE: against the deployed worker base URL (from wrangler output / BETTER_AUTH_URL in wrangler.jsonc), GET /api/config and /health; confirm 200.
4. REAL E2E (only if BOTH deployed + authed): sign up a throwaway user on the deployed worker (POST /api/auth/sign-up/email), create an environment profile (POST /api/environments) for a SMALL public node repo with installCommands like ["npm install"] and testCommands ["npm test"] (pick a tiny repo that the GitHub App can clone, or note the clone-token requirement as a blocker), POST /api/environments/:id/validate, then poll GET /api/environments/:id/runs/:runId until the run is terminal (passed/failed/error/timed_out, up to ~20 min). Report what the run + the profile.validationStatus became. If the GitHub App can't clone an arbitrary public repo, say so precisely and put the manual E2E steps in runbook[].
Report via the schema: which deployed, smoke result, whether E2E ran + its verdict, blockers, and a precise runbook for any remaining manual step.`,
  { agentType: IMPL, phase: 'Deploy', schema: DEPLOY_SCHEMA },
)

return {
  integrate,
  phase5,
  finalVerify: verify,
  reviewConfirmedCount: confirmed.length,
  reviewConfirmed: confirmed,
  deploy,
}
