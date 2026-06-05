# Agent notes: 4-security — security-review (Agent 4): API keys, secrets/BYOK, auth, sandbox trust, redaction, audit

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

## Security Review — agent-coordinator vs design pack (Agent 4)

## 1. Credential principle (pack 03-api-keys/api-key-system-design.md, api-key-spawn-flow.md "platform API key must not enter the sandbox"; 04-secrets-byok-litellm/byok-and-litellm.md)

Pack chain: platform API key -> run token -> LiteLLM virtual key -> short-lived GitHub token -> sandbox; raw BYOK provider key NEVER in sandbox ("stored in vault, not exposed to sandbox in preferred design").

Current reality:
- Platform API key (Better Auth apiKey plugin) is used only at the control-plane edge (`requireAuth`, src/index.ts:124-181) and is NOT forwarded to the sandbox — this half is correct.
- BUT there is no LiteLLM gateway, no virtual keys, no `OPENAI_BASE_URL` indirection. Confirmed absent: `grep litellm|virtual_key|OPENAI_BASE_URL` over src/ and packages/{modal-infra,sandbox-runtime}/src returns nothing.
- Raw tenant provider keys are decrypted in `fetchTenantSecrets` (session-do.ts:1300-1365 -> secret-repo.ts getAllDecrypted/getEffectiveForRepo) and injected verbatim as `user_env_vars` into the sandbox: `buildSandboxEnvVars` (session-do.ts:1262-1288) -> createConfig.user_env_vars (1521-1522) -> Modal `api_create_sandbox` (web_api.py:180). modal-infra/src/app.py:44-48 comment confirms: "provider keys (ANTHROPIC_API_KEY, OPENAI_API_KEY) are tenant-specific and come via user_env_vars from D1." This is a long-lived raw secret living in an untrusted sandbox env — the precise anti-pattern the pack calls out.
- `PROVIDER_API_KEYS` set in crypto.ts:68-79 enumerates 10 raw provider keys expected to reach the sandbox.
- Status: DIVERGENT (intentional simplification — there is no model gateway at all).

## 2. Sandbox run token: opaque session-lifetime, not signed/TTL (pack run-creation-safety-checklist.md "Run token is short-lived", "Run contract is generated"; 05 AgentRunContract)

- `doSpawn` mints `authTok = crypto.randomUUID() + crypto.randomUUID()` (session-do.ts:1395), stores `sha256(authTok)` in sandbox_state.auth_token_hash (1396, 1405-1415), and passes the bare token to Modal as `sandbox_auth_token`/SANDBOX_AUTH_TOKEN env (1451, 1518).
- Bridge presents it bare: `Authorization: Bearer {auth_token}` + `X-Sandbox-ID` (bridge.py:349-350); DO verifies by hashing (session-do.ts:262-280). Sound handshake, but:
  - No TTL/expiry on the token — it is valid for the sandbox lifetime; rotated only on next spawn (1957). Pack wants short-lived run tokens.
  - No signed AgentRunContract: `grep AgentRunContract|run_token|run contract` over src/ + packages = none. The spawn config (1511-1524) is an unsigned plaintext JSON over HMAC-authed transport; the sandbox cannot verify tenant_id/policy authenticity beyond trusting the channel.
- Status: PARTIAL / DIVERGENT.

## 3. GitHub installation token — no org entitlement check (KNOWN ISSUE (a): CONFIRMED real cross-tenant write-token path)

- `resolveInstallationToken` (github-token-resolver.ts:166-200) keys solely on (owner, repo); installation lookup is `GET repos/{owner}/{repo}/installation` (line 229) with NO organizationId parameter anywhere in the function or its `TokenResolutionContext` (45-49).
- Caller (session-do.ts:1428-1433) passes only `session.repo_owner`/`session.repo_name`. Those values are accepted from the API caller at session create (index.ts:602-625) with only a "both-or-neither" check (622-625) — NO verification that the caller's org has a GitHub App installation entitling it to that repo.
- Cache key is `${owner}/${repo}` (github-token-resolver.ts:147-149) in a module-global `tokenCache` Map (line 36) shared across all orgs in the isolate — a token minted for org A's session can be cache-served to org B's session naming the same repo.
- Token permissions are broad: `contents: write, pull_requests: write` (github-token-resolver.ts:261-265). So any tenant that names a repo your single GitHub App is installed on can obtain a write-capable installation token for it.
- Mitigating reality: if the App is installed only on the legitimate tenant's repos, GitHub's API returns 404 for un-installed repos (line 241-243). The gap is the absence of a control-plane org->repo binding; isolation currently relies entirely on GitHub App install scope, not on platform metadata. Pack run-creation-safety-checklist.md requires "Repo access is allowed" as an explicit control-plane check — MISSING.
- Status: DIVERGENT / real risk. github-token-resolver.ts:7 comment ("Never uses user OAuth tokens") addresses a different concern than the entitlement gap.

## 4. `__` DO debug-action gate (KNOWN ISSUE (b): now gated; gate appears COMPLETE for current actions)

- `isProductionBlockedDebugAction(action, env)` (debug-action-gate.ts:20-25) returns true for any `action` starting with `__` when `ALLOW_LOCAL_ORIGIN` is unset.
- Invoked at the top of `handleHttpRequest` (session-do.ts:699-701) BEFORE the method switch, so it covers `__init` (724), `__trigger_alarm` (727), `__set_processing_time` (733) on both GET and POST.
- WS route forwards raw request preserving `?action=` (index.ts:583 `doStub.fetch(c.req.raw)`), which is exactly why the gate exists; the gate runs in the DO regardless of entry path. `POST /api/inject-test-session` is independently gated (index.ts:1119-1121).
- Caveat: gate is prefix-based (`startsWith("__")`), so it is robust to new `__` actions, but `action === "state"` (714, 721) is an UNGATED debug-ish read of sandbox state available in production; it returns sandbox metadata (no token), so low severity, but note it is not behind the gate.
- Status: MATCHES (for the escalation-capable actions). The dependence on `ALLOW_LOCAL_ORIGIN` being absent in prod wrangler.jsonc vars is the single point of failure — correct today but config-fragile.

## 5. Redaction coverage (KNOWN ISSUE (d): minimal) — pack secrets-management.md "Redaction" list + 09/audit

- `redactSnippet` (redact-snippet.ts:8-22) masks `sk-*`, `key-*`, `Bearer *`, and `api_key/token/secret/password/credential: value`. The earlier `$&` leak bug is fixed (comment 12-16, now emits `$1***REDACTED***`).
- It is invoked at EXACTLY ONE site: the smoke-test response snippet, truncated to 200 chars (session-do.ts:1854). Confirmed sole caller via grep.
- NOT redacted: streamed agent tokens/reasoning/tool_call payloads, `messages`/`events` rows persisted to DO SQLite, and anything broadcast to WS clients. Pack secrets-management.md wants redaction of "known stored secret values, token-looking strings, provider keys, GitHub tokens, database URLs, .env lines" across log/output surfaces. The file's own docstring concedes it is "defense-in-depth only."
- The pack's preferred protection (inject short-lived derived creds, not raw secrets) is absent (see #1), which raises the importance of redaction that isn't present.
- Status: PARTIAL (regex correct but coverage is one narrow path).

## 6. Audit coverage vs intended audit_events (pack 09/audit-and-compliance.md; run-creation-safety-checklist.md "Audit event is written")

- DB-backed audit writes (`auditLog` table, app-schema.ts:28) exist for ONLY: `session.create` (index.ts:667-674) and `session.delete` (738-745). Both wrapped in try/catch and non-blocking (matches CLAUDE.md convention).
- audit.ts:15-32 defines a rich `AuditActions` map (SECRET_CREATED/UPDATED/DELETED, SECRET_DECRYPT_FAILED, SECRET_INJECTED, PROVIDER_SELECTED, PROMPT_EXECUTED, COST_RECORDED, AUTH_JSON_WRITE, etc.) — but grep confirms NONE of these constants are ever passed to `audit.log()`; they surface only as structured `this.log.info(...)` lines in session-do.ts (e.g. "secrets.injected" 1460, "model.provider_selected" 1504), which go to Cloudflare Tail, not the append-only tenant-scoped audit_log.
- Missing audit events the pack lists: API key created/revoked, provider key added/rotated (secret PUT/DELETE at index.ts:818-919 write NO audit), run created, sandbox started, approval granted/rejected, PR opened, policy blocked action, credentials revoked, artifact exported.
- Audit read path is correctly owner-gated (index.ts:761-769) and org-scoped (771-773). Audit properties append-only/tenant-scoped/actor-attributed are satisfied for the two events that are written; trace-linked is NOT (no trace_id column written).
- Status: PARTIAL (mechanism + schema exist and are correct; coverage is ~2 of ~11 intended event classes, and secret mutations — the highest-value audit target — are unaudited).

## 7. Crypto / per-tenant encryption (pack secrets-management.md source-of-truth model) — STRONG, with notes

- crypto.ts deriveTenantKey (105-134): HKDF-style derivation = HMAC-SHA256(masterKey, `tenant-secret-key:${org_id}`) -> AES-GCM-256 key. Per-tenant separation holds: two tenants with same plaintext+master produce different ciphertext and cannot cross-decrypt. MATCHES the CLAUDE.md invariant.
- AES-GCM with random 96-bit IV (170), tag stored separately (181-190). Correct.
- Note: it is HKDF-Expand only (single HMAC), not full HKDF-Extract+Expand, and uses a deterministic info string rather than a random salt. Cryptographically adequate for key separation given a high-entropy master key, but worth flagging vs a textbook HKDF.
- Key rotation via ENCRYPTION_KEY_PREVIOUS fallback (decryptWithFallback 238-262) is implemented and logged. Good.
- Divergence from pack data model: pack wants Postgres `secret_metadata/versions/access_policies` + an external vault as source of truth (secrets-management.md:17-30). Here the encrypted value itself lives in D1 `tenant_secret` (no separate vault, no versions table, no access_policies). `keyVersion` exists but is a crypto-key version, not a secret-rotation version. Status DIVERGENT for the storage model; the encryption itself is sound.

## 8. Auth & tenant isolation (pack permission-model.md) — STRONG

- DO-ID = `${orgId}:${sessionId}` (index.ts:581-582, 640) gives isolation by construction; one org cannot name another org's DO. SessionDO derives org from DO-ID if session row lacks it (session-do.ts:1593-1607). Solid.
- `resolveContext` (resolve-context.ts) is the single fail-closed resolver: active org must be a valid membership (48-56) else throws; no-membership users get a personal workspace (23-44). Matches CLAUDE.md invariant.
- API-key path re-checks membership every call (index.ts:158-173) — good. WS upgrade runs auth inline with the same precedence (466-583) and re-verifies session belongs to org (574-578). Solid.
- Gap vs pack permission-model.md layers 4-9: NO api-key scopes, NO resource restrictions, NO environment/agent-mode/command/approval policies. Better Auth apiKey plugin has `rateLimit: { enabled: false }` (auth.ts:61) and metadata only carries organizationId; the pack's `scopes`, `restrictions_json`, `limits_json`, key templates (03-api-keys) are entirely absent. Status: PARTIAL (authn solid; authz coarse — org-membership only).

## Net
Authn + tenant isolation + per-tenant crypto are production-grade and match the pack's spirit. The credential-minimization core of the pack (gateway-issued short-lived model keys, signed run contract, scoped run token, control-plane repo entitlement, broad audit) is largely absent or divergent. Highest-priority real risks: (1) raw BYOK keys in sandbox env, (2) GitHub write-token mint with no org->repo entitlement + global cache key, (3) secret-mutation operations are unaudited.
