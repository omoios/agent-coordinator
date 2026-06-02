# Recommended Next Steps

> A practical, sequencing-oriented plan. This is architecture and ordering, not exhaustive implementation. Grounded in the verified state of the code: a strong multi-tenant control plane + single Modal data plane, with the pack's provider seam, run contract, environments, policies, preferences, evals, memory, and four of five product pages absent.

The organizing idea: the existing tenant-isolation-by-construction (DO ID = `${orgId}:${sessionId}`) and per-tenant secret encryption are genuinely solid foundations. The work is (a) closing the few real cross-tenant holes, then (b) introducing the two seams — a `SandboxProvider` interface and a signed run contract — that every other missing domain hangs off of.

---

## Tier 1 — Must fix before a multi-tenant beta

These are correctness/security blockers for letting a second untrusted tenant onto the platform.

1. **Bind GitHub access to the tenant.** Add `github_installations` + `repositories` tables keyed by `organization_id`; verify entitlement at session-create and at spawn before `resolveInstallationToken` mints a token; make the token cache key org-scoped. *Why first:* this is the one verified cross-tenant data-access break (`github-token-resolver.ts:229-266`, no org check at `session-do.ts:1419-1438`). *Verify:* a session in org A naming org B's private repo is rejected before any token is minted.

2. **Harden the debug-action / test-injector gate.** Add a positive production guard (assert an explicit `ENVIRONMENT !== 'production'`) on top of the existing `ALLOW_LOCAL_ORIGIN` check, and/or strip `__`-actions and `inject-test-session` from production builds. *Why:* a single stray env var currently opens `__init` (org-id + auth-token rewrite, `session-do.ts:1929-1966`) and the user/org injector. *Verify:* with `ALLOW_LOCAL_ORIGIN` set but `ENVIRONMENT=production`, `?action=__init` still 404s.

3. **API-key least privilege.** Implement scopes, allowed-repos, expiration, and re-enable rate limiting. *Why:* a leaked key today has full user authority in the org with no throttle (`auth.ts` apiKey `rateLimit:{enabled:false}`; `requireAuth` ignores `permissions`). *Verify:* a key scoped to `repos:read` cannot start a run.

4. **Decide cron: wire it or delete it, and fix the phantom table.** Either `export default { fetch: app.fetch, scheduled: handleRepoImageCron }` plus add the missing `session_snapshots`/`repo_images` tables, or remove the trigger and dead file. *Why:* silent no-op today; a future wiring without the schema fix errors at runtime (`repo-image-build.ts:287/310` vs empty migrations).

---

## Tier 2 — Should fix soon (the seams everything else needs)

These are not beta blockers but are the load-bearing abstractions; doing them early avoids retrofitting against an ever-growing DO.

5. **Introduce a `SandboxProvider` interface with one `ModalSandboxProvider`.** Extract `callModalCreateSandbox`/`api_stop_sandbox` (and the dormant warm/snapshot/restore) behind `createRunSandbox`/`sendCommand`/`streamEvents`/`stopSandbox`/`destroySandbox`. *Why:* the pack's central principle; prerequisite for local-Docker debugging and any second provider; stops Modal-specifics from diffusing further through the ~2,000-line DO. *Sequencing:* do this before the run contract so the contract is provider-agnostic.

6. **Replace the opaque token with a signed, short-TTL run token + a JIT bootstrap.** Mint a token carrying `tenant_id`/`run_id`/`sandbox_id`/`capabilities`/`exp`, rotate on retry, revoke on cancel; add `POST /internal/agent-runs/{runId}/bootstrap` so the runtime pulls secrets/policies/preferences just-in-time instead of receiving everything as spawn env. *Why:* shrinks the secret-exposure window, makes runs individually revocable, and is the shape the pack's environments/policies/evals all plug into. *Verify:* a cancelled run's token is rejected by the DO.

7. **Wire snapshot-on-idle / restore-on-resume** from the DO inactivity alarm, behind the provider seam. *Why:* the Modal half already exists (`web_api.py:230/307/406`) and is currently dead weight.

8. **De-mock the chat UI onto the real event model and pick a canonical UI.** Default `packages/chat` to the real adapter (or fold its card library into the real-wired `packages/web`), and define the event model once so mock and real share it (the pack's explicit design goal). Add a run-event-history SDK resource to back replay. *Why:* today the polished UI is fake and the real UI is thin; neither is shippable as the product.

9. **Add a monotonic `sequence` to persisted events** (and decide whether run history must outlive the DO; if so, mirror runs/key events to D1). *Why:* replay ordering currently relies on a sub-second timestamp.

---

## Tier 3 — Can wait (real product depth, post-beta)

These deliver the pack's differentiated value but are not needed to safely run multiple tenants.

10. **Model proxy.** Route sandbox model calls through a run-scoped proxy token to enable central metering/limits/redaction/fallback and clean BYOK. Turns `provider_usage` from post-hoc accounting into an enforcement gate.

11. **EnvironmentProfile + PreferenceProfile + PolicyFile.** Add the data models and the platform→org→team→repo→env→user→session resolution chain; render preferences into the prompt. These attach to the run contract from step 6.

12. **Memory + skills store.** `agent_files`/`agent_file_versions`/`memory_candidates` in D1 + an R2 binding for artifacts; propose→approve→durable flow; scoped skill store replacing the baked `SKILL.md` files; memory-candidate cards in the UI.

13. **Evals.** Start with command + diff/path evals bound to repo/environment (no grader model needed), then rubric evals; eval cards in chat / PR review / history.

14. **The remaining product pages.** Diff/PR Review and Agent Rules/Environment pages, plus the GitHub-connect / repo-picker flow — each gated on the backend resources from steps 1, 11, 12, 13.

---

## Suggested sequencing at a glance

```txt
Tier 1 (beta blockers):   GitHub entitlement -> debug-gate hardening -> API-key scopes -> cron decision
Tier 2 (seams):           SandboxProvider -> signed run contract + JIT bootstrap -> snapshot/restore -> de-mock UI -> event sequence
Tier 3 (depth):           model proxy -> environment/preference/policy -> memory/skills -> evals -> remaining pages
```

The dependency that matters most: **do the `SandboxProvider` seam and the run contract (Tier 2, steps 5–6) before Tier 3**, because EnvironmentProfile, PreferenceProfile, PolicyFile, evals, and the JIT secret/memory delivery all attach to the run contract. Building them against the current push-at-spawn model would mean rebuilding them later.
