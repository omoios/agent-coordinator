# Independent Verification — Multi-Tenant Backend

> **Produced by** a 16-agent adversarial workflow (run `wf_4977117c-0c1`, ~1.4M tokens, 383 tool calls) that read LIVE code instead of trusting the evidence files, **then independently re-confirmed by the main session** by reproducing every release-blocking finding.

## Main-session confirmation of the blockers (reproduced 2026-06-01)

1. **Compile break — CONFIRMED.** `npx tsc --noEmit` exits 2 with **13 errors**, **6 in `src/lib/secret-repo.ts`**: `Cannot find name 'decrypt'` (170), `'SecretError'` (281/331/404/418), `'Logger'` (71). The central tenant-secret module references symbols it never imports — decrypt/error paths throw `ReferenceError` at runtime and cannot have passed any TS test. (7 more errors in `app-schema.ts`, `session-do.ts`, `index.ts`.)
2. **Unauthenticated owner-minting endpoint — CONFIRMED (CRITICAL).** `POST /api/inject-test-session` (`src/index.ts:1117-1169`). The line-1116 comment claims "Only accessible when ENVIRONMENT=dev," but the handler has **no env or auth check** — no `requireAuth`, no `c.env.ENVIRONMENT` gate, and no global auth middleware (the two `app.use("*")` at 52/82 are CORS + the Vite dev proxy). It INSERTs `user`, `organization`, `member role='owner'`, and a 24h `session` token, then returns the token. Shipped via `export default app`.
3. **Smoke test dead end-to-end — CONFIRMED.** No `smoke_test` handler in `bridge.py`, so the C5 marquee diagnostic can never complete.

**Verdict: the self-graded 9.50/10 does not hold. Independent aggregate ~5.0/10. DO-NOT-MERGE** until at least the two release-blockers are fixed.

---

# Independent Adversarial Verification Report — Multi-Tenant Secret Isolation & Provider Neutrality

**Auditor:** Lead verifier (independent re-read of live source)
**Repo:** `/Users/kevinhill/Coding/Projects/agent-coordinator` @ branch `multi-tenant-model-analysis`
**Implementer self-grade:** 9.50 / 10
**Method:** I re-compiled the TypeScript, re-ran targeted greps, and read every load-bearing file:line myself rather than trusting the sub-verifier JSON. Every claim below was personally confirmed against live code.

---

## 1. Bottom line

**The self-graded 9.50/10 does NOT hold. My independent aggregate is 5.0/10. Recommendation: DO-NOT-MERGE.**

The tenant-isolation *primitives* are genuinely sound — org-bound AES-GCM key derivation (`crypto.ts:123`), server-side DO IDs that embed `organizationId` (`index.ts:352`), fail-closed `resolveContext`, and a two-layer reserved-key defense on the Modal data plane. That is the floor, and it is real. But "isolation primitives work" is not "the multi-tenant feature is complete and shippable," and the gap between those two is exactly what the 9.50 paper-over. I personally confirmed two independently release-blocking defects: (a) `src/lib/secret-repo.ts` — the *central tenant-secret module* that C3/C5/C13 all depend on — **does not compile** (`tsc --noEmit` reports 6 errors I reproduced exactly), which means it cannot have passed any TypeScript test and the cited TS pass-counts are unsubstantiated; and (b) `POST /api/inject-test-session` (`index.ts:1117`) is an **unauthenticated, production-reachable endpoint that mints owner-level orgs and session tokens** with zero environment guard despite a comment claiming dev-only access. On top of those, the marquee C5 diagnostic — the provider-credential smoke test — is **dead end-to-end** (the sandbox bridge has no `smoke_test` handler, so it always times out at HTTP 502). Because these are MIN-gating defects, not averageable ones, the project caps well below the verdict mean (~6.3). A non-compiling secret hot-path plus an unauthenticated authz bypass is "not shippable as-is."

---

## 2. Score table

| Criterion | Claimed | Independent | Verdict |
|---|---|---|---|
| C11 Tenant Isolation (P0) | 9.5 | 8.0 | CONFIRMED |
| C6 Security & Authorization (P0) | 9.5 | 7.5 | CONFIRMED |
| C3 Tenant Secret Delivery (P1) | 10 | 7.0 | PARTIAL |
| C5 Error Handling & Diagnostics (P1) | 9.5 | 6.0 | PARTIAL |
| C13 Credential Rotation (P1) | ~9 | 7.0 | PARTIAL |
| C1/C2 Provider Neutrality (P2/P3) | ~9 | 9.2 | CONFIRMED |
| C12 Observability & Redaction (P2) | ~9 | 8.0 | CONFIRMED |
| Credential delivery (write-auth → auth.json) | 10 | 8.5 | PARTIAL |
| Data-plane multi-tenancy | ~9 | 6.0 | PARTIAL |
| Crypto correctness (cross-tenant) | ~9 | 6.5 | PARTIAL |
| Test ground-truth (TS/vitest) | "passes" | 0.0 | UNVERIFIABLE |
| Test ground-truth (Python/pytest) | 310/121 | 9.3 | CONFIRMED |
| Evidence integrity & leak audit | 9.5 | 5.5 | PARTIAL |
| **Aggregate (MIN-gated by 2 blockers)** | **9.50** | **~5.0** | **DO-NOT-MERGE** |

> Naive mean of the 12 scoreable rows is ~6.3; I gate it down to ~5.0 because two findings (compile break, unauthenticated endpoint) are individually release-blocking and must not be averaged away.

---

## 3. Confirmed solid

These hold up under independent reading and deserve credit:

- **Per-tenant key derivation** (`crypto.ts:105-134`): `organizationId` is bound into the derivation input (`tenant-secret-key:${organizationId}`, line 123). One org's ciphertext cannot decrypt under another org's derived key. Fresh 96-bit IV per encrypt; GCM tag verified on decrypt.
- **DO-ID tenant isolation by construction** (`index.ts:341-356`): DO IDs are built server-side from the D1-resolved org as `${organizationId}:${sessionId}`, never from caller input; `idFromName` hashes the string. A defense-in-depth org-equality check (344-348) rejects mismatches with 404.
- **Unconditional org-scoping on every secret query** (`secret-repo.ts`): `set`/`get`/`list`/`delete`/`getAllDecrypted`/`getRepoScoped`/`getEffectiveForRepo` all anchor `WHERE organizationId = ctx.organizationId`. I verified `get` at line 162. No cross-tenant IDOR — a crafted `?repo=` only touches the caller's own partition.
- **Fail-closed `resolveContext`** (`resolve-context.ts:48-56`): throws on an invalid/revoked `activeOrganizationId`; re-queries `member` every call (no cache); Better-Auth `cookieCache` enabled:false confirmed (`auth.ts:79`).
- **Two-layer reserved-key defense**: control plane strips the 6 `RESERVED_SYSTEM_KEYS`, and the Modal data plane re-applies system vars *after* `user_env_vars` (`manager.py:295-309`). Even a leaked reserved key is overwritten.
- **No restore path trusting stale credentials**: the control plane never calls `api_restore`/`api_warm`; `doSpawn` always calls `api_create_sandbox` and re-fetches current secrets. `write-auth --cleanup` purges prior entries on every boot.
- **Provider neutrality**: no hardcoded `anthropic`/`claude` default in any routing path. Bare model → `provider="unknown"` (never `"anthropic"`). DB `model` column is `.notNull()` with no `.default()`.
- **Python tests genuinely pass**: modal-infra 121/0; sandbox-runtime 312 pass / 1 pre-existing failure (the codex-plugin test, unrelated to multi-tenancy).

---

## 4. Discrepancies (live code vs evidence/handoff claims)

| Claim | Reality (verified) | Location |
|---|---|---|
| "All TS diagnostics clean (zero errors)" (`task-9-decrypt-failure.txt:34`) | **REFUTED.** `tsc --noEmit` reports 6 errors in `secret-repo.ts` (plus 8 more elsewhere — see §5). | `secret-repo.ts:71,170,281,331,404,418` |
| "8 test suites pass: TypeScript vitest suites…" (handoff:301) | TS suite never ran successfully locally (OOM in workerd); no CI artifact in repo. And a non-compiling module cannot pass. | `task-11-ci-local.txt:33-35` |
| Reserved-key defense = `buildSandboxEnvVars` "system vars override" (CLAUDE.md, scorecard:45) | **MIS-ATTRIBUTED.** `buildSandboxEnvVars` is called with an empty `systemVars` (`session-do.ts:1480`), so its override loop is a no-op. Real protection lives in `manager.py:295-309`, which no evidence cites. | `session-do.ts:1432-1439,1480` |
| Smoke test returns 400 for invalid/bare model | No such 400. Bare model → `provider=null`, skips the 422 gate, falls through. | `session-do.ts:1679-1706` |
| `decrypt_failed` event fires on decrypt failure (C5 claim d) | No such WS/broadcast event. Audit constant `SECRET_DECRYPT_FAILED` never invoked; `secrets.decrypt_failed` log unreachable (SecretError re-thrown first). Halt surfaces only as generic `sandbox.spawn.error`. | `session-do.ts:1335-1338` |
| `PROVIDER_FALLBACK_KEYS` = 2 keys (`task-4`) | Live has 10. Evidence stale (code is *more* neutral). | `manager.py:37-48` |
| write-auth "invoked on every boot mode" | Skipped in build/image_build mode (returns before Phase 4). Runs on fresh/snapshot_restore/repo_image only. | `entrypoint.py:1261-1265,1288,724` |
| `mcp-config.ts` "wired into spawn flow, validateMcpServers called" (`task-21`) | **REFUTED.** Zero importers in `src/`; Modal `createConfig` omits `mcp_servers` entirely. Dead code. | `mcp-config.ts` (no importers); `session-do.ts:1495-1508` |
| Python "310 passed, 0 failures / 549 tests" | Actual 312 passed, 1 failure (matrix used `--ignore` to hide it). Minor undercount, not a regression. | evidence matrix |
| Evidence files "are the test output, not a summary" (handoff:452) | False for task-4/6/9/7/10/task-1-repo-scoped — prose narratives with zero captured command output (implementer's own `task-12:24-32` self-confesses). | `.sisyphus/evidence/*` |
| Leak audit "RESULT: PASS, 0 hits" (`task-12`) | Re-running `audit-evidence.sh --value-only` returns EXIT 1 / AUDIT FAILED / 1 hit (stale — audit never re-run after `operational-guide.md` added). | `scripts/audit-evidence.sh` |
| "EVIDENCE FILES (full list)" = 26 files | Omits `playbook-08/` (37 files, incl. the one with a real Modal HMAC token) and `wave-1..4/` (35 files). | handoff:400-452 |

---

## 5. New gaps (found this audit, beyond the original 13)

| # | Severity | Finding | Location |
|---|---|---|---|
| N1 | **CRITICAL** | **`tsc` reports 8 MORE errors beyond `secret-repo.ts`** that no prior verdict flagged: `app-schema.ts:105` (`"real"` not a valid column type — the `provider_usage.amount` column); `session-do.ts:836` (`Env` passed where `D1Database` expected — the cost-recording path); `session-do.ts:2075` (`body.path` possibly undefined, ×2); `index.ts:301,304,1120` (Better-Auth metadata typing + the inject-test-session `email`). The codebase is **broken in 6 distinct files**, not just one. The "TS suite passes in CI" claim is doubly unsubstantiated. | `app-schema.ts:105`, `session-do.ts:836,2075`, `index.ts:301,304,1120` |
| N2 | **HIGH** | **Secret create/update/delete are completely unaudited.** `AuditActions.SECRET_CREATED/UPDATED/DELETED` + `logAsync` exist (`audit.ts:16-22,51`) but PUT/DELETE `/api/secrets/:key` (`index.ts:818-919`) make **zero** `audit.log` calls. Confirmed: only `session.create` (668) and one delete (739) audit. No record of who set/removed a tenant API key. The enum literally promises this coverage; it's dead. | `index.ts:818-919`; `audit.ts:16-22,51` |
| N3 | **MEDIUM** | **Value-only secret update silently wipes `excluded_repos`.** For org-level secrets, `set()` always writes `excludedRepos: excludedReposStr` (`secret-repo.ts:129`), which is `null` when `input.excludedRepos` is undefined (line 102). A routine `PUT /api/secrets/ANTHROPIC_API_KEY {"value":"sk-new"}` (no `excluded_repos`) erases all prior exclusions → re-leaks the key into a repo the operator deliberately excluded. PUT looks like a partial update but isn't. | `secret-repo.ts:102-104,129`; `index.ts:854-887` |
| N4 | **MEDIUM** | **Migration journal is broken.** `_journal.json` lists tags 0000–0003 and 0007, but `0004_add_apikey_table`, `0005_add_admin_columns`, `0006_add_impersonated_by` exist on disk and are **absent from the journal**. Any env driven by `readD1Migrations('./drizzle')` (incl. the vitest pool) skips the apikey/admin/impersonation tables — schema drift touching the very auth tables C6 depends on. | `drizzle/meta/_journal.json` vs `drizzle/0004-0006_*.sql` |
| N5 | **MEDIUM** | **`providerKeyMap` divergence breaks the missing-key check for the user's own default provider.** DO uses `zai`/`gemini` (`session-do.ts:1699,1704`); bridge uses `zai-coding-plan`/`google` and adds `ollama-cloud` (`bridge.py:46,51,52`). A `zai-coding-plan/glm-…` model (the documented default per CLAUDE.md memory) derives `provider="zai-coding-plan"`, absent from the DO map → `expectedSecret=null` → 422 gate silently fails to detect a missing ZAI key. Invisible because the smoke test that would catch it is itself dead (C5). | `session-do.ts:1695-1705` vs `bridge.py:42-53` |
| N6 | **MEDIUM** | **Dead cron disables retention cleanup.** `export default app` (`index.ts:1171`) has no `scheduled` handler, so `cleanupStaleArtifacts` (the only enforcer of the 7-day snapshot/repo-image purge + Modal image deletion) never runs. Unbounded artifact/cost growth + a compliance gap (tenant snapshot state retained forever vs documented 7 days). | `index.ts:1171`; `cron/repo-image-build.ts:239-363` |
| N7 | **LOW** | **No rate limiting + no value-size cap on `/api/secrets`.** Better-Auth `rateLimit: { enabled: false }` (`auth.ts:61`, confirmed) and no app-level limiter; PUT bounds only "non-empty string" (`index.ts:829`), no length cap. Combined with N2 (unaudited), abusive secret-write traffic is unthrottled *and* invisible. Violates the repo's own `security.md` "rate limiting on all endpoints" rule. | `auth.ts:61`; `index.ts:829-831` |
| N8 | **LOW** | **Sandbox auth-token HASH leaked to in-org clients.** `getSandboxStateJson` returns the full sandbox row incl. `auth_token_hash` (`session-do.ts:1906-1910`) — the exact value the bridge handshake compares against (272-273). Reachable via `?action=state` forwarded through `POST /api/sessions/:id/ws`. Not cross-tenant and not brute-forceable, but gratuitous exposure of a credential-derived value. | `session-do.ts:1121-1143,1905-1911` |
| N9 | **LOW** | **`provider_auth_error` is not in `CRITICAL_EVENT_TYPES`** on either side, so the bridge's actionable provider-auth failure event is delivered best-effort with no reconnect re-send guarantee. The DO also has no server-side handler for `push_complete`/`push_error`/`error` beyond generic persist+broadcast. | `bridge.py:871`; `session-do.ts:307-313,476-570` |
| N10 | INFO | **Runtime MCP command-injection surface latent-but-live.** `entrypoint.py:_build_mcp_config` (534-555) forwards raw `command` args with no shell/traversal/absolute checks; the npm-name regex (464) only gates pre-install and degrades to log-and-skip. The strong `mcp-config.ts` checks are unused (N-data-plane). The moment any caller populates `session_config.mcp_servers`, unvalidated commands execute in the sandbox. | `entrypoint.py:464,534-555` |

---

## 6. Unverifiable

| Item | Why | What's needed to confirm |
|---|---|---|
| **TypeScript vitest suite passes** | `vitest-pool-workers` OOMs inside workerd's embedded V8 before any test collects (reproduced twice; `NODE_OPTIONS` has no effect since the OOM is in workerd, not Node). Implementer's own `task-11-ci-local.txt:33-35` records the same `MiniflareCoreError`. **And** the suite *cannot* pass given N1's compile errors. | A green CI run log/artifact from `ubuntu-latest` **after** the compile errors are fixed. None exists in the repo today. Until then, the entire TS automated-verification leg for C3/C5/C6/C11/C12/C13 is unverified. |
| **Cited TS pass-counts (22 "Secrets", 91 smoke, etc.)** | Describe behavior in a module (`secret-repo.ts`) that does not typecheck and code paths (`SecretError`) that do not resolve. | A real test run after N1 fixes; the counts as written are stale or fabricated. |
| **Smoke-test success / provider-auth-failure branches** | Dead end-to-end: bridge has no `smoke_test` handler (`bridge.py:548-614`), so the DO always hits `SMOKE_TIMEOUT_MS` (`session-do.ts:1770`) → HTTP 502 timeout. Success/401 branches never execute. | Add the bridge handler, then an integration test asserting a 200 success path and a 401 provider-auth path. |
| **CI build is green at all** | No CI artifact present; `.github/` is untracked. | A committed, passing CI workflow run. |

---

## 7. Must-fix before merge (checklist)

**Release blockers (MIN-gated — merge is impossible until all green):**

- [ ] **B1 — Make `secret-repo.ts` compile.** Add `decrypt`, `SecretError` to the `crypto` import (line 4) and import the `Logger` type (line 71). This is the tenant-secret hot path; it is currently broken and untested. (`secret-repo.ts:4,71,170,281,331,404,418`)
- [ ] **B2 — Fix the remaining 8 `tsc` errors** so the whole tree compiles: `app-schema.ts:105` (`provider_usage.amount` column type), `session-do.ts:836` (Env vs D1Database), `session-do.ts:2075` (`body.path` undefined ×2), `index.ts:301,304,1120` (Better-Auth metadata / email typing).
- [ ] **B3 — Guard or delete `POST /api/inject-test-session`.** Add a hard `if (env.ENVIRONMENT !== "dev") return 404` *before* any DB write, or remove the route entirely. As written it mints owner-level orgs + session tokens unauthenticated in production. (`index.ts:1117`)
- [ ] **B4 — Prove the TS suite is green in CI** after B1/B2, and commit the workflow + run evidence. The "8 suites pass" claim is currently unverifiable.

**High-priority (fix before relying on the feature):**

- [ ] **H1 — Wire the `smoke_test` bridge handler** in `bridge.py:_handle_command`, or remove the smoke-test endpoint and stop advertising credential pre-flight. Currently a dead core feature that always 502s. (`bridge.py:548-614`; `session-do.ts:1781`)
- [ ] **H2 — Audit secret lifecycle.** Call `audit.log` (or `logAsync`) on PUT/DELETE `/api/secrets/:key` with `SECRET_CREATED/UPDATED/DELETED`. The infrastructure already exists and is dead. (`index.ts:818-919`)
- [ ] **H3 — Stop the exclusion bypasses in `getEffectiveForRepo`:** (a) case-normalize repo slugs in `parseRepoSlug` (`secret-repo.ts:26`) so `Acme/Web` ≡ `acme/web`; (b) make malformed `excludedRepos` JSON **fail closed** (drop the secret), not open (`secret-repo.ts:394-396`).
- [ ] **H4 — Don't wipe `excluded_repos` on value-only updates.** Only overwrite `excludedRepos` when the caller explicitly provides it. (`secret-repo.ts:129`)
- [ ] **H5 — Repair the migration journal.** Add 0004/0005/0006 to `_journal.json` (or regenerate) so fresh/CI environments don't silently skip the apikey/admin/impersonation tables. (`drizzle/meta/_journal.json`)
- [ ] **H6 — Gate the `__init`/`__trigger_alarm`/`__set_processing_time` DO debug actions** behind an env flag, or stop forwarding the query string on `POST /api/sessions/:id/ws`. They currently reach `handleInit` (which overwrites `organization_id`/`auth_token_hash` and returns the bridge token in plaintext) for any authenticated org member. (`session-do.ts:709-740,1913-1948`; `index.ts:362`)

**Medium / hardening:**

- [ ] **M1 — Reconcile `providerKeyMap` with `_PROVIDER_SECRET_MAP`** (use `zai-coding-plan`, `google`, add `ollama-cloud`) so the missing-key check works for the documented default provider. (`session-do.ts:1695-1705`)
- [ ] **M2 — Either wire `mcp-config.ts` validation into the spawn path before `mcp_servers` reaches Modal, or delete the module** so it stops implying coverage that doesn't exist. (`mcp-config.ts`; `entrypoint.py:534-555`)
- [ ] **M3 — Decide the dead cron:** wire `{ fetch: app.fetch, scheduled: handleRepoImageCron }` (restores 7-day retention purge) or remove the trigger and the retention promise. (`index.ts:1171`)
- [ ] **M4 — Add rate limiting + a value-size cap on `/api/secrets`** (CLAUDE.md `security.md` mandates rate limiting on all endpoints). (`auth.ts:61`; `index.ts:829`)
- [ ] **M5 — Add TS test coverage** for the crypto/rotation/merge hot paths (currently zero matches for `decryptWithFallback`/`key_rotation`/`ENCRYPTION_KEY_PREVIOUS` across `test/`); the only cited rotation "proof" test is tautological.
- [ ] **M6 — Strip `auth_token_hash` from `getSandboxStateJson`** client output. (`session-do.ts:1906-1910`)
- [ ] **M7 — Rotate and remove the committed Modal HMAC token** at `.sisyphus/evidence/playbook-08/INTEGRATION-TEST.md:62`, and extend `audit-evidence.sh` to catch `Bearer <ts>.<hex>` / raw-hex / JWT patterns.

**Process note:** the implementer's 9.50 self-grade rests on correct *primitives* described at *wrong locations* with *fabricated/stale test counts*, while a non-compiling secret module, an unauthenticated prod endpoint, a dead core feature, and dead security validation went unflagged. The isolation floor is real; the completeness and self-review are not. Fix B1–B4 and H1–H6 and this becomes a credible MERGE-WITH-FIXES; today it is **DO-NOT-MERGE**.

---

## Appendix A — Per-criterion verdicts (13 independent verifiers)

| Criterion | Verdict | Independent | Confidence |
|---|---|---|---|
| C11 Tenant Isolation (P0) | CONFIRMED | 8 | high |
| C6 Security and Authorization (P0) | CONFIRMED | 7.5 | high |
| C3 Tenant Secret Delivery (P1) | PARTIAL | 7 | high |
| C5 Error Handling and Diagnostics (P1) | PARTIAL | 6 | high |
| C13 Credential Rotation (P1) | PARTIAL | 7 | high |
| C1/C2 Provider Neutrality (P2/P3) | CONFIRMED | 9.2 | high |
| C12 Observability and Redaction (P2) | CONFIRMED | 8 | high |
| Credential delivery: write-auth to auth.json | PARTIAL | 8.5 | high |
| Data-plane multi-tenancy (handoff-OMITTED layer) | PARTIAL | 6 | high |
| Crypto correctness (cross-tenant) | PARTIAL | 6.5 | high |
| Test ground-truth (TypeScript/vitest) | UNVERIFIABLE | 0 | high |
| Test ground-truth (Python/pytest) | CONFIRMED | 9.3 | high |
| Evidence integrity and secret-leak audit | PARTIAL | 5.5 | high |


## Appendix B — Fresh gap-hunt findings

_FRESH adversarial audit of multi-tenancy / secret handling in agent-coordinator, reading live source only. The headline isolation claims hold up: every secret query is unconditionally org-scoped (src/lib/secret-repo.ts), DO IDs embed orgId (src/index.ts:352), and per-tenant AES-GCM key derivation is sound (src/lib/crypto.ts:105-134). I REFUTE three of the task's suspected vulns and CONFIRM several NEW gaps the prior 13-gap analysis did not flag.

REFUTED: (a) Secrets IDOR via ?repo/key/excluded_repos is NOT cross-tenant — all queries filter on ctx.organizationId first, so a crafted ?repo= only writes into the caller's own partition. (b) Snapshot-restore trusting a stale auth.json — there is NO restore path in the control plane at all; spawnSandbox always calls api_create_sandbox and re-fetches current secrets (session-do.ts:1424,1636), and write-auth --cleanup purges prior entries on every boot. (c) write-auth vs OpenCode race — write-auth runs as a blocking subprocess.run BEFORE opencode is spawned (entrypoint.py:727 then :751); no race.

CONFIRMED NEW gaps: (1) Secret create/update/delete are completely UNAUDITED despite a fully-built AuditActions enum + logAsync helper sitting unused (src/lib/audit.ts:16-22,51) — the PUT/DELETE /api/secrets handlers never call audit.log; session.create IS audited, so this is an inconsistent, security-relevant omission. (2) An org-level secret value-only update silently WIPES previously-configured excluded_repos (src/lib/secret-repo.ts:129), which can re-leak a provider key into a repo the operator had deliberately excluded. (3) The dead cron means the 7-day retention cleanup of snapshots/repo-images + Modal image deletion NEVER runs (export default app at src/index.ts:1171, no scheduled handler) — unbounded artifact/cost growth. (4) No rate limiting or value-size cap on /api/secrets (Better Auth rateLimit disabled at src/lib/auth.ts:61; PUT handler bounds nothing on body.value). (5) The sandbox auth-token HASH is returned to in-org clients via ?action=state (session-do.ts:1123,1908). (6) Test-only DO debug endpoints (__init/__trigger_alarm/__set_processing_time) are reachable in production by any authenticated session member via POST /api/sessions/:id/ws?action=... (the only forward that preserves the query string)._

- **[HIGH] Secret create/update/delete operations are not audited (audit infrastructure built but never wired)** — `src/index.ts:818-919 (PUT/DELETE handlers — no audit call); src/lib/audit.ts:16-22,51 (unused SECRET_* constants + logAsync helper); contrast src/index.ts:667-674 (session.create is audited)`
  src/lib/audit.ts defines a complete AuditActions enum with SECRET_CREATED, SECRET_UPDATED, SECRET_DELETED (lines 16-18) plus a non-blocking logAsync() helper (line 51) explicitly designed so audit writes never block the request path. NONE of these are called by the secrets route handlers. PUT /api/secrets/:key (src/index.ts:818-889) and DELETE /api/secrets/:key (src/index.ts:891-919) perform credential create/overwrite/delete with zero audit.log() calls. By contrast, POST /api/sessions DOES audit (src/index.ts:667-674, action 'session.create'), and GET /api/audit (line 753) exists to surface the log to org owners. The result: the most security-sensitive operations in the system — storing and deleting tenant API keys/credentials — leave no audit trail, while less sensitive operations do. There is no record of who set or removed ANTHROPIC_API_KEY for an org, when, or from which principal. This defeats incident response and breaks the implicit contract that the audit_log table captures secret lifecycle (the enum names literally promise it). The prior 9.5/10 self-grade did not flag that the audit wiring for secrets is dead code.
- **[MEDIUM] Org-level secret value update silently erases previously-configured excluded_repos, re-leaking the key into excluded repos** — `src/lib/secret-repo.ts:102-104, 120-132 (excludedRepos overwritten to null on value-only update); src/index.ts:854-887 (handler omits excluded_repos when absent); src/lib/secret-repo.ts:390-393 (exclusion enforcement that gets bypassed)`
  In createSecretRepo().set (src/lib/secret-repo.ts:84-149), excludedReposStr is null whenever input.excludedRepos is undefined (line 102-104). For an org-level (non-repo-scoped) secret, the UPDATE always writes `excludedRepos: excludedReposStr` (line 129, the `...(isRepoScoped ? {} : { excludedRepos: excludedReposStr })` branch). The PUT /api/secrets/:key handler (src/index.ts:822-887) only populates excludedRepos when body.excluded_repos is present; a plain value rotation (`PUT /api/secrets/ANTHROPIC_API_KEY` with body `{"value":"sk-new"}` and no excluded_repos) therefore sends excludedRepos=undefined → set() writes NULL → all prior exclusions are wiped. Concrete multi-tenant impact: an operator sets ANTHROPIC_API_KEY org-wide but excludes it from repo `acme/untrusted-fork` (so that fork's sandbox cannot use the org key). Later, a routine key rotation that omits excluded_repos silently removes the exclusion, and getEffectiveForRepo (src/lib/secret-repo.ts:386-407) now injects the key into acme/untrusted-fork's sandbox env. The exclusion mechanism is a stated isolation control, and a normal update path defeats it with no warning. This is a read-modify-write hazard: PUT is not a true partial update but the API shape (only `value` required) invites callers to treat it as one.
- **[MEDIUM] Dead cron leaves snapshot/repo-image retention cleanup permanently disabled — unbounded Modal artifact and cost growth** — `src/index.ts:1171 (export default app — no scheduled handler); wrangler.jsonc (declares 0 2 * * * trigger); src/cron/repo-image-build.ts:48-67 (handleRepoImageCron never invoked), :239-363 (retention cleanup that never executes)`
  CONFIRMED from live code: src/index.ts:1171 is `export default app;` (a bare Hono fetch handler). There is no `scheduled` export. wrangler.jsonc declares a `0 2 * * *` trigger and src/cron/repo-image-build.ts exports handleRepoImageCron, but nothing wires it (to activate it the default export must become `{ fetch: app.fetch, scheduled: handleRepoImageCron }`). Consequence beyond 'dead config': cleanupStaleArtifacts (src/cron/repo-image-build.ts:239-363) is the ONLY code that enforces the 7-day RETENTION_MS purge of session_snapshots and repo_images rows AND calls deleteModalImage() to free provider-side images. Because it never runs, every snapshot image and repo image accumulates indefinitely in Modal and in D1 — a real cost/storage leak and a compliance concern (tenant snapshot artifacts, which can embed workspace state, are retained forever instead of the documented 7 days). buildRepoImages also never runs, so the warm-image optimization silently never materializes. Note: the cron handler is org-agnostic (it scans all repos via getActiveRepositories, src/cron/repo-image-build.ts:108-131) so WIRING it introduces no tenant-isolation risk; leaving it dead is purely a correctness/cost/retention defect. Either wire it or drop the trigger and the retention promise.
- **[LOW] No rate limiting and no value-size cap on /api/secrets — credential-store write abuse / storage DoS** — `src/lib/auth.ts:61 (rateLimit disabled); src/index.ts:829-831 (only validation on body.value; no length cap); whole-repo grep for rate/throttle/429 returns no app-level limiter`
  Better Auth's own rate limiter is explicitly disabled (src/lib/auth.ts:61 `rateLimit: { enabled: false }`) and a repo-wide grep finds no application-level rate limiting, throttling, or 429 path on any route. The PUT /api/secrets/:key handler (src/index.ts:818-889) validates only that body.value is a non-empty string — there is NO upper bound on its length (the only size guard in the codebase, 5MB, is on DO file_put at src/do/session-do.ts:2050, an unrelated path). A single authenticated principal can therefore (a) issue unbounded create/overwrite/delete operations against the tenant_secret table, each triggering an AES-GCM encrypt + D1 write, and (b) store arbitrarily large encrypted blobs, bloating D1 storage for the org with no quota. Combined with finding #1 (these writes are unaudited), abusive secret-write traffic is both unthrottled and invisible. Lower severity because it is scoped to an authenticated principal's own org, but it is a missing abuse control on the most sensitive endpoint set.
- **[LOW] Sandbox auth-token hash exposed to in-org clients via ?action=state** — `src/do/session-do.ts:1121-1143 (getSandboxState selects auth_token_hash), :1905-1911 (getSandboxStateJson returns it to client), :272-273 (hash is the bridge auth comparison value); reachable via src/index.ts:358-362`
  getSandboxState() selects auth_token_hash (src/do/session-do.ts:1123) and getSandboxStateJson() returns the entire sandbox object — including auth_token_hash — as JSON (src/do/session-do.ts:1906-1910). This hash is the SHA-256 of the sandbox bearer token and is exactly the value the DO compares against to authenticate the sandbox bridge (src/do/session-do.ts:272-273). The ?action=state DO route is reachable by forwarding the raw query string, which happens on POST /api/sessions/:id/ws (src/index.ts:362 forwards c.req.raw). A client that is an authenticated member of the session's org (auth enforced in resolveSessionAndDo, src/index.ts:342-348) can thus read the bridge auth-token hash. It is NOT cross-tenant (org match is enforced) and the underlying token is ~256 bits of randUUID()+randUUID() (src/do/session-do.ts:1379) so it is not brute-forceable from the hash — hence LOW. But shipping an authentication secret's hash in a client-facing state payload is gratuitous exposure of a credential-derived value and should be stripped from getSandboxStateJson; getSandboxState selects it only because the watchdog needs it server-side.
- **[LOW] Test-only DO debug endpoints (__init/__trigger_alarm/__set_processing_time) are reachable in production** — `src/do/session-do.ts:710-740 (ungated __ debug actions), :1913-1944 (handleInit overwrites organization_id + auth_token_hash); reachable via src/index.ts:358-362 (only forward preserving query string)`
  session-do.ts handleHttpRequest matches POST action params __init, __trigger_alarm, __set_processing_time (src/do/session-do.ts:714-740) with no environment gate, no NODE_ENV check, and no internal auth — CLAUDE.md and the comment at line 710 call these 'test/debug endpoints'. Worker routes that rebuild the forwarded URL via `new URL('http://do/...')` strip the query string and cannot reach them, but POST /api/sessions/:id/ws forwards c.req.raw verbatim (src/index.ts:358-362), preserving the query string. Therefore POST /api/sessions/:id/ws?action=__init (and the other two) DO reach the DO debug handlers for any caller that passes resolveSessionAndDo's auth + org-match. Impact is bounded to the caller's own session/DO (cannot cross orgs), but: __init (handleInit, src/do/session-do.ts:1913-1944) lets the caller OVERWRITE that session's organization_id and auth_token_hash to arbitrary attacker-chosen values via INSERT OR REPLACE, and __set_processing_time lets them mutate the message-queue watchdog state. At minimum these can corrupt a session's own state/queue and desync organization_id from the DO-ID-derived org used elsewhere (getSession, src/do/session-do.ts:1577-1591). Production debug endpoints with no env guard are an abuse/robustness hazard; gate them behind an env flag or remove them from the production fetch path.
- **[INFO] REFUTED: suspected secrets IDOR / stale-snapshot credential / write-auth race do not exist in live code** — `src/lib/secret-repo.ts:110,160-165,189,225,255,303,355; src/do/session-do.ts:1424,1636 (no restore path); packages/sandbox-runtime/.../entrypoint.py:724,727-728,751; src/do/session-do.ts:1442-1476 (key-names-only logging)`
  Recorded so the orchestrator does not re-investigate. (1) No cross-tenant secrets IDOR: every method in createSecretRepo unconditionally anchors its WHERE on eq(tenantSecret.organizationId, ctx.organizationId) — set (src/lib/secret-repo.ts:110), get (:160-165), list (:189), delete (:225), getAllDecrypted (:255), getRepoScoped (:303), getEffectiveForRepo (:355). A crafted ?repo= or excluded_repos value only ever reads/writes the caller's own org partition; it cannot name another org's rows. ctx.organizationId itself is set only by requireAuth/resolveContext with membership re-checks (src/index.ts:158-176, src/lib/resolve-context.ts:48-56). (2) No stale-snapshot credential trust: there is NO api_restore/api_warm call anywhere in src/ — spawnSandbox/doSpawn always calls api_create_sandbox (src/do/session-do.ts:1636) and always re-runs fetchTenantSecrets for the current org (:1424); the SecretErrorCode.STALE_SNAPSHOT_CREDENTIAL constant (src/lib/crypto.ts:31) is defined but unused. The sandbox additionally runs write-auth --cleanup on every boot to purge prior-tenant/prior-snapshot API entries (entrypoint.py:724). (3) No write-auth/OpenCode race: write-auth is a blocking subprocess.run with a 10s timeout (entrypoint.py:727-728) that completes before opencode is launched via create_subprocess_exec (entrypoint.py:751). (4) Secret VALUES are not logged: the control-plane secrets.injected/secrets.excluded/secrets.repo_override logs emit key NAMES only (src/do/session-do.ts:1442-1476, 1267-1271); the only JSON.stringify(config) is the request BODY to Modal (:1646), not a log line; write-auth.js redacts via mask()/redact() (packages/.../bin/write-auth.js).
