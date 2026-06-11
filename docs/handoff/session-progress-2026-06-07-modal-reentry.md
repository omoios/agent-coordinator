# Session progress — Modal re-entry: ModalProvider conformance (S5c-0) + inject-on-ready (S5c-2) (2026-06-07)

> Branch `integration/known-gaps-7`. Follows the cloud SandboxFiles slice
> (`docs/handoff/session-progress-2026-06-07-cloud-sandboxfiles.md`). This session
> made `ModalProvider` actually conform and wired prod-side on-the-fly secret
> injection. Both delivered + verified; one real bug (caught by review) fixed.

## S5c-0 — ModalProvider now CONFORMS (mock-Modal, no real Modal/Docker)

`ModalProvider` moved from the adapter-coverage **waived** list to **covered by a
conformance suite**. Fixes in `src/lib/sandbox/modal-provider.ts`:

- `create()` derives `sandboxId` from `opts.settings.sandboxId` (was always
  `crypto.randomUUID()` — broke the dial-back handshake + `AcpControlPlane.createSandbox`
  id check). `settingsSandboxId(opts)` helper; flows to `body.sandbox_id` AND the
  returned `handle.sandboxId`. Also `body.settings` → `body.sandbox_settings` (the
  field `api_create_sandbox`/`api_restore_sandbox` actually read).
- `snapshot()` reads `data.image_id` (was `data.snapshot_image_id` — empty ref;
  `api_snapshot_sandbox` returns `image_id`).
- `restore()` POSTs `api_restore_sandbox` with a **nested** `session_config`
  (was delegating to `create()`, which sent `snapshot_image_id` to `api_create_sandbox`
  which reads `snapshot_id` → ref dropped → fresh clone).
- `getStatus()`/`reattach()` POST a NEW `api_sandbox_status` (were POSTing `api_health`,
  a GLOBAL GET with no `sandbox_id`).
- **`mapModalStatus` now maps Modal's live vocab** (`ready`→`running`,
  `warming`→`booting`, `syncing`→`bootstrapping`). **This was a real bug** review caught:
  `get_sandbox_by_id` hardcodes `SandboxStatus.READY` ("ready") for any reachable
  sandbox, but `mapModalStatus` had no `ready` branch → defaulted to terminal `failed`
  → prod `getStatus()` reported healthy boxes as failed (breaking heartbeat-recovery
  fast-path + `acp-control-plane.sandboxStatus`). The first mock HID it by returning
  `"running"`; the mock now returns the real `"ready"` so the suite exercises the map.

`packages/modal-infra/src/web_api.py` — two new endpoints mirroring the existing
structure (require_auth, try/except, finally-log), wired to `SandboxManager`:
- `api_stop_sandbox` (was non-deployed → `stop()`/`destroy()` were silent no-ops →
  **compute leaked until TTL**): `get_sandbox_by_id` → `handle.terminate()`; idempotent.
- `api_sandbox_status`: `get_sandbox_by_id` → `handle.status.value`, or `destroyed` when gone.

Test: `test/node/modal-provider.conformance.test.ts` — a FAITHFUL mock-Modal HTTP
server (real field names) + `runProviderConformanceSuite` + a `settings.sandboxId` test.

### Known follow-up (real-Modal only, S5c-3)
`get_sandbox_by_id` returns a hardcoded `READY` rather than polling Modal for the true
state — so `api_sandbox_status` can't distinguish running/booting/failed on real Modal.
Fine for the mock conformance + the live/terminal contract; a real-state poll is an
S5c-3 refinement.

## S5c-2 — inject secrets on `ready` (prod legacy-bridge path)

The cloud twin of the local lifecycle's auto-inject-on-create. When the sandbox sends
`ready`, the DO delivers the run's effective secrets as a `/workspace/.env` over the
bridge `file_put`.

- `src/lib/secrets/inject-secrets.ts`: `injectResolvedSecretsIntoSandbox({files, handle, secrets, path?})`
  — delivers an ALREADY-resolved+authorized map (reuses `renderDotenvLine`), skipping the
  `SecretsManager` port so the capability gate stays in the domain above the port.
- `src/do/session-do.ts`: new `case "ready"` → `ctx.waitUntil(injectSecretsOnReady())`.
  `injectSecretsOnReady()` resolves via the capability-gated `resolveEffectiveTenantSecrets`
  (early-return if `!canUseRuntime` or empty), builds `BridgeSandboxFiles(bridgeFileChannel())`
  (wraps `sendFilePut`/`sendFileGet`), and injects. Best-effort: try/catch logs, never throws.
  Fires only on the legacy-bridge path (ACP events short-circuit before the switch) — which is
  exactly the Modal path.

Tests: `test/node/sandbox-secret-injection.test.ts` (the gated-map injector + escaping);
`test/integration/inject-on-ready.test.ts` (Workers: seed secret in Pg + connect sandbox WS
+ send `ready` + capture the `file_put`; + fail-closed: actor without `secret:use_runtime`
gets NO `file_put`). Review confirmed `/workspace/.env` is OUTSIDE the git tree
(`/workspace/<repo>`), so commit-leak risk is low; firing on every `ready` is an idempotent
overwrite.

## Verification (all green)
`typecheck`; `test:node` 97 (modal-provider.conformance 7, sandbox-secret-injection 7);
Python `test_bridge_conformance.py` 13 + `web_api.py` compiles; **full Workers suite 1218
passed / 8 skipped** (incl. inject-on-ready 2, route file routes 4, surface 67, parity 6);
adapter-coverage (ModalProvider now COVERED) / architectural-rules / composition-root /
single-transport / conformance-registry all OK. Reviewer: CHANGES-NEEDED → the one blocking
finding (mapModalStatus) fixed + re-verified.

## Remaining toward the flip
- **S5c-3 — first real-Modal e2e** (needs `modal deploy deploy.py` + manual gate): deploy the
  web_api change; set `ALLOWED_CONTROL_PLANE_HOSTS` first; spawn → real dial-back → file_put
  delivers .env → agent boots with secrets → stop terminates compute. Also: teach
  `get_sandbox_by_id`/`api_sandbox_status` to report real Modal state.
- **S5c-2b — compose the cloud bundle** in the live spawn path:
  `{ provider: ModalProvider, files: BridgeSandboxFiles }`, default-off provider selection.
  (inject-on-ready already runs independent of provider; this is the create-side wiring.)
- **S8 — the flip**: delete the inline Modal path in `session-do.ts`, route through the port
  adapters.
- **GitHub end goal**: mint-from-installation → shareable token (the original P-track target).

## Deploy attempt (2026-06-07) — BLOCKED by Modal plan cap

Ran `cd packages/modal-infra && uv run modal deploy deploy.py` (workspace `omoios`,
authed via ~/.modal.toml). It FAILED atomically and rolled back:

> Deployment failed: reached limit of 8 Web Functions (# in this app => 10).
> Please upgrade your workspace plan: https://modal.com/settings/omoios/plans

The `open-inspect` app has 8 web functions already (api_create_sandbox,
api_warm_sandbox, api_health, api_snapshot_sandbox, api_restore_sandbox,
api_build_repo_image, api_validate_environment, api_delete_provider_image); the two
new endpoints (api_stop_sandbox, api_sandbox_status) push it to 10 > the plan's 8.
Modal deploys atomically so NOTHING applied — `modal app list` shows `open-inspect`
as `stopped` (a harmless shell from the rolled-back attempt; the control plane runs
Modal default-off, so no live traffic was affected). `src/__init__.py` imports
`web_api`, so the deploy DID register all functions correctly — the only blocker is
the count.

**Decision: left undeployed.** To unblock later, pick one:
1. **Upgrade the omoios Modal plan** (raise the web-function limit) → re-run
   `modal deploy deploy.py` as-is. No code change; keeps the clean 2-endpoint design.
2. **Consolidate to ≤8** (no billing): merge stop+status into ONE action-dispatched
   endpoint (`api_sandbox_lifecycle{action}`) AND drop the unused `api_warm_sandbox`
   (verified: NO references in src/chat/sdk/cli) → net 8. Update modal-provider.ts +
   web_api.py + the mock/conformance, re-verify, redeploy.

## RESOLVED + DEPLOYED (2026-06-09) — consolidated to 8, option 2 taken

Took option 2 (no billing). First checked whether the existing app could just be
turned on: `modal app history open-inspect` → "Could not find a deployed app named
'open-inspect'" — it was NEVER successfully deployed (the `stopped` entry was
rolled-back residue), so there was nothing to turn on/modify in place; the 8-cap is
a hard ceiling a single app can't exceed.

Consolidation (commit pending):
- `web_api.py`: removed `api_warm_sandbox` (unused) AND `api_stop_sandbox` +
  `api_sandbox_status`; added ONE `api_sandbox_lifecycle` endpoint dispatching on
  `{action: "status"|"stop"}` (same get_sandbox_by_id → terminate()/status.value
  logic, same auth/log structure). Net 10 → **8 web functions**.
- `modal-provider.ts`: stop()/destroy() → `api_sandbox_lifecycle {action:"stop"}`;
  getStatus()/reattach() → `{action:"status"}`.
- `session-do.ts`: the inline teardown `stopSandbox()` now POSTs
  `api_sandbox_lifecycle {action:"stop"}` (was `api_stop_sandbox` — would have 404'd
  post-deploy). `modal-url.test.ts` + `comprehensive-smoke.sh` updated off the
  removed names.
- Mock-Modal conformance test routes `/api-sandbox-lifecycle` by action; still 7/7.

**Deployed:** `uv run modal deploy deploy.py` → "App deployed in 4.495s!". The 8 web
functions: api_create_sandbox, api_sandbox_lifecycle, api_health, api_snapshot_sandbox,
api_restore_sandbox, api_build_repo_image, api_validate_environment,
api_delete_provider_image. `modal app list` shows `open-inspect` = **deployed**
(was stopped). Live: https://omoios--open-inspect-api-sandbox-lifecycle.modal.run

Verification: typecheck; test:node 97 (modal-provider.conformance 7); web_api.py
compiles; modal-url + revoke-model-key green; adapter-coverage (ModalProvider covered).

Note: `api_warm_sandbox` is gone — if warm-pooling is wanted later, re-add it (or fold
a warm flag into api_create_sandbox) and free a slot (or upgrade the plan). S5c-3
(real-Modal e2e: spawn → dial-back → file_put → boot-with-secrets → stop) can now run
against the live app once ALLOWED_CONTROL_PLANE_HOSTS is set + a real sandbox spawn is
driven; get_sandbox_by_id still returns a hardcoded READY (real-state poll = follow-up).

## Live smoke against the deployed app (2026-06-09)

Validated the deployed `open-inspect` end-to-end (simplest-first → escalate):
1. `GET api_health` → 200 (cold start ~7s; retry with patience).
2. No-auth `POST api_create_sandbox` / `api_sandbox_lifecycle` → 401.
3. Authenticated `api_sandbox_lifecycle {action:"status"}` on a bogus id → 200 `{status:"destroyed"}`.
   (Local `.dev.vars` MODAL_API_SECRET matches the deployed `internal-api` secret, so a
   `Bearer <msTs>.<hmacSha256(secret,ts)>` token is accepted.)
4. REAL `api_create_sandbox` (control_plane_url:"" → allowed by rule 1) → spawned
   `sb-P7eoNiFaMKuAlWJtQdfQed`, status `warming`, 200.
5. `lifecycle status` → `ready`; `lifecycle stop` → `terminate()` called → `destroyed`.

**Confirmed limitation (empirical):** `lifecycle status` AFTER `stop` STILL returns `ready`.
`get_sandbox_by_id` (manager.py) hardcodes `SandboxStatus.READY` for any id `Sandbox.from_id`
resolves, so the status path can't reflect a termination — `getStatus()` can't detect a
stopped sandbox in prod. The mock returns `destroyed` after stop, so conformance is green but
NOT faithful on post-stop status. **Next fix:** poll real Modal state (`sandbox.poll()` /
returncode) in `get_sandbox_by_id` (or the status path) instead of hardcoding READY, then redeploy.

Still pending for the FULL run (dial-back → file_put → boot-with-secrets): a publicly-reachable
control plane (deployed CF Worker or a tunnel) + `ALLOWED_CONTROL_PLANE_HOSTS` set on the Modal app.

## FIXED: real-state status poll (2026-06-09)

`SandboxManager.get_sandbox_by_id` (manager.py) no longer hardcodes `SandboxStatus.READY`.
After `Sandbox.from_id` resolves, it calls `modal_sandbox.poll()` (None while running, an
exit code once terminated) and returns `None` for a terminated sandbox — so the status path
reports `destroyed` and a repeat stop stays idempotent. No web-function/endpoint change (still 8).

Redeployed (`modal deploy deploy.py` → 3.86s) and re-ran the live cycle:
- create → `sb-UE45HOsXN6sSSG77LVYkR4`
- status (pre-stop) → `ready`
- stop → `destroyed`
- status (POST-stop) → **`destroyed`** (was `ready` before the fix) ✓

The mock-Modal conformance test already returned `destroyed` after stop, so it was faithful to
this fixed behavior — reality now matches it; conformance unchanged (7/7). Verified:
manager.py compiles, modal-provider.conformance 7/7.

Remaining for the FULL run (dial-back → file_put → boot-with-secrets): still needs a
publicly-reachable control plane + `ALLOWED_CONTROL_PLANE_HOSTS`.
