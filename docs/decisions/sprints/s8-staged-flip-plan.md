# S8 — staged flip plan (delete the inline Modal path)

> **Status: GATED.** Do NOT execute without (1) an explicit go from Kevin, (2) decisions
> **D-a** (how hard to scrap Modal) and **D-b** (gateway interface) resolved, and (3) the
> staged rollout below. S8 deletes the **live production data plane**. `PORTFOLIO-CLOSEOUT.md`
> cut S7/S8 from v1.0.0 ("the current path works in prod"); this plan exists so the flip is a
> turnkey config-change + soak when that decision reverses — not a rewrite.
>
> **Prereqs DONE (`19b4282`, 2026-06-14):** S6/S7/S5-cloud port bundles complete + green.
> `ModalProvider` is a conformant `SandboxProvider`; `buildControllerRuntime` selects it via
> `SANDBOX_PROVIDER=modal` (FakeProvider default); the `ModelGateway` bundle is whole. The
> remaining work is moving the **sidebook** logic out of `doSpawn` and the staged cutover.

## The decisions that shape this (need Kevin)

- **D-a — how aggressively to scrap Modal.** If Modal stays as one adapter (recommended,
  ADR-0004): keep `ModalProvider`, this plan applies as-is. If Modal is dropped entirely:
  S5-cloud is moot and S8 routes only to `LocalProcessProvider` / a future provider.
- **D-b — gateway interface.** Prod runs `MODEL_GATEWAY=direct` (BYOK). Flipping to
  `litellm` requires LiteLLM to route **every** model the deployment serves + `LITELLM_STRIP_BYOK=1`.
  S8 does NOT require the gateway flip — they are independent. Keep `direct` through S8 unless D-b says otherwise.

## The sidebook migration (the real work, prod-safe behind the flag)

`doSpawn()` in `src/do/session-do.ts` owns far more than "call Modal". Each must move into the
controller/provider layer **before** the inline path can be deleted. Order — each lands behind
the `SANDBOX_PROVIDER`/controller flag, default OFF, so prod is untouched until the flip:

1. **Clone-token resolution** (`doSpawn` ~2370–2430) → prepopulate `CreateOpts.cloneToken` (or a
   contract field) before `provider.create()`. Reuses `github-token-resolver`.
2. **Tenant-secret resolution** (`resolveEffectiveTenantSecrets`) → controller `mintCredentials`
   callback (slot exists in `DoAgentControllerDeps`) or pre-`startRun`.
3. **Gateway key-minting + BYOK strip** (`selectModelGateway` → `mintRunKey`) → `mintCredentials`.
   Already abstracted behind the `ModelGateway` port (S7).
4. **Env assembly** (`buildSandboxEnvVars` + `buildAuthoritativeSandboxEnv`) → controller/provider.
5. **Environment-profile loading** (`loadVerifiedEnvironmentProfile`) → `CreateOpts` / contract.
6. **Audit logging** (`buildSandboxStartedAudit` → `logAsync`) → controller `startRun` post-create hook.
7. **Circuit breaker** (`incrementCircuitBreakerFailure`/`isCircuitBreakerOpen`) → controller-level.

DoD per step: the controller+ModalProvider path produces the SAME sandbox env + audit row +
key lifecycle as the inline path (golden/replay equivalence), proven by the walking skeleton
running through ModalProvider.

## Staged rollout (never a one-shot delete)

1. **Land sidebook migration** behind `SANDBOX_PROVIDER` (default unset → inline path, byte-identical prod). Each step green via conformance + walking-skeleton-with-ModalProvider.
2. **Dual-mode / shadow soak** — run a slice of prod runs through the controller+ModalProvider
   path (env flag per-org or per-run), compare against the inline path. Soak ≥N days, zero regressions.
3. **Flip the default** — `SANDBOX_RUNTIME=controller` (or invert the gate) as the default; inline
   path still present, re-enable by removing the flag (kill-switch).
4. **Delete** — only after prod has run on the new path with no issues: remove `callModalCreateSandbox`,
   inline `stopSandbox`, `modalCorrelationHeaders`, the `doSpawn` inline body, and the Modal imports
   from `session-do.ts`. This is the irreversible step (rollback = git revert + deploy).
5. **Cleanup** — `src/lib/gateway/` (old 3-method port) can be deleted here; prune unused
   `sandbox_state` columns (or keep for back-compat).

## Green-line / red-line (DoD, from `epic-01-w1b-cutover.md:148-162`)

- **Green:** provider-conformance green with real ModalProvider; ports tripwire green;
  walking-skeleton green through the controller + ModalProvider; full suite green; a real Modal
  smoke (spawn → prompt → execution_complete) through the controller path; the fault-discipline
  test still goes RED when a known fault is reintroduced.
- **Red (must NOT happen):** no fake adapter in the prod path; no behavior regression vs the inline
  path; the delete is the FINAL step after a prod soak — not before.

## Blast radius if removed early (why the gate exists)

Remove the inline path before the controller+ModalProvider path is proven in prod →
**every run start 500s** (no spawn fallback), **orphaned Modal sandboxes** (no clean stop),
**leaked gateway keys** (revoke lived in `stopSandbox`), no audit trail, broken token resolution.
This is the production data plane that currently serves real runs (BYOK Z.ai verified 2026-06-14).
