# Session progress — cloud SandboxFiles (BridgeSandboxFiles) + Modal re-entry roadmap (2026-06-07)

> Branch `integration/known-gaps-7`. Follows the local SandboxFiles work (P1/P2/P3 +
> provisioning lifecycle). This session built the CLOUD `SandboxFiles` adapter and
> grounded the path back into Modal (oracle-validated). Deep map of the existing
> Modal/bridge surface is in this doc; lean on it before re-investigating.

## TL;DR of what already exists (don't rebuild)

- **`ModalProvider` EXISTS** (`src/lib/sandbox/modal-provider.ts`) — a first-gen HTTP client to
  Modal endpoints (`api_create_sandbox`/`api_snapshot_sandbox`/`api_stop_sandbox`/`api_health`)
  with HMAC bearer auth. It does NOT implement `SandboxFiles`. It has 3 conformance defects (below).
- **Legacy bridge `file_put` is fully wired + conformance-gated**: DO `handleFilePut` -> `ws.send({type:"file_put"})`
  -> Python `_handle_file_put` writes `/workspace`, replies `file_put_ack`. Registered in `protocol.py` +
  `DO_COMMANDS_SENT`, parity-tested.
- **Modal SDK has NO app-side file-write/exec API** — file delivery into a running Modal box is ONLY
  via the in-sandbox bridge WS. So the cloud `SandboxFiles` rides the bridge, NOT a Modal HTTP endpoint.
- **The Modal image runs `bridge.py` (LEGACY), not ACP** (`entrypoint.py` launches `python -m ...bridge`).
  There is NO Python ACP runtime. The ACP path is TS/local-only.
- `modalEndpointUrl` (`src/lib/modal.ts`) has a localhost override -> a mock-Modal HTTP server can stand
  in for conformance with zero real Modal/Docker. Env profiles already live in Postgres
  (`environment_profile`/`version`) and flow through `buildEnvironmentSpawnFields` -> `createConfig`.

## What landed this session — cloud SandboxFiles (the "do SandboxFiles" ask)

Decision (oracle-validated, Option A): **file delivery is a control-plane -> sandbox-HOST operation,
NOT an agent operation** — so the cloud adapter wraps the existing bridge `file_put`/`file_get`
behind the `SandboxFiles` port, riding the WS command channel (not the agent/ACP protocol, not a
Modal HTTP endpoint). It lands whether or not an agent prompt is in flight (bridge runs prompt as a
background task). Rejected B (add to ACP — BLOCKED, no Python ACP runtime) and C (a generic
`SandboxCommandChannel` port — YAGNI, one adapter).

Changes:
- **`src/lib/sandbox/sandbox-files.ts`** — added shared `assertSandboxRelativePath()` guard (worker-safe,
  no `node:path`); `FakeSandboxFiles` + `LocalProcessProvider` refactored to use it (one canonical jail).
- **`src/lib/sandbox/bridge-sandbox-files.ts`** (NEW) — `BridgeSandboxFiles implements SandboxFiles`
  (the cloud adapter): validates path locally, delegates to a narrow `BridgeFileChannel` (`putFile`/`getFile`
  = the two file ops + ack plumbing), maps `file_put_ack`/`file_get_ack` -> void/throw and content/null.
  `FilePutOutcome`/`FileGetOutcome` types + `FakeBridgeFileChannel` (in-memory, per-sandbox).
- **Symmetric `file_get` added on BOTH sides (parity-gated)** — the conformance suite mandates `getFile`
  (round-trip, missing->null, fail-closed traversal), and there was no Python `file_get`:
  `protocol.py` (`control_commands.file_get` + `bridge_events.file_get_ack`) -> regenerated
  `src/schemas/bridge-protocol.generated.ts` -> `sandbox-event-contract.ts` (`DO_COMMANDS_SENT`/events);
  Python `bridge.py` `_handle_file_get` (mirrors `_handle_file_put`, `/workspace` jail, missing file =
  `{success:true, content:null}`).
- **DO (`src/do/session-do.ts`)** — extracted `sendFilePut` from `handleFilePut` (now a thin HTTP wrapper);
  added `sendFileGet` + `file_get_ack` handling (`pendingFileGets` map) + `handleFileGet` + DO `GET /files` route.
- **Worker (`src/index.ts`)** — `GET /api/sessions/:id/files?path=` (scope `sessions:read`), the read twin
  of `POST .../files`; surface fixture + route tests added.

Verification (all green): `typecheck`; `test:node` 87 (sandbox-files-conformance 33, incl. BridgeSandboxFiles
conformance + channel-fault mapping); Python `test_bridge_conformance.py` 13; `bridge-protocol-parity` 6;
`route.test.ts -t files` 4 (POST+GET 409/validation); `surface-contract` 67; adapter-coverage / architectural-rules
/ composition-root / single-transport / conformance-registry all OK.

NOT done (next): wire `BridgeSandboxFiles` into the prod DO spawn-on-connect injection (S5c-2 below).
The adapter + protocol are complete and conformance-green; the live wiring is the integration step.

## Modal re-entry roadmap (oracle-sequenced)

ModalProvider must be fixed to CONFORM before any swap (all mock-Modal testable, no real Modal):
- **S5c-0 — ModalProvider conformance fixes** (`src/lib/sandbox/modal-provider.ts`):
  1. `create()` ignores `opts.settings.sandboxId` (mints its own UUID) -> can't pass `AcpControlPlane.createSandbox`'s
     id check OR the dial-back handshake. Pass `body.sandbox_id` through (the endpoint already accepts it) and
     return it as `handle.sandboxId`. **Required.**
  2. `restore()` sends `snapshot_image_id` to `api_create_sandbox` (which reads `snapshot_id`) -> ref dropped ->
     does a fresh clone. Call `api_restore_sandbox` instead (skips clone, restores workspace).
  3. `stop()`/`destroy()` POST `api_stop_sandbox` which is NOT a deployed endpoint -> 404 swallowed -> SILENT no-op
     (compute leaks until TTL). Add `api_stop_sandbox` to `packages/modal-infra/src/web_api.py` wired to
     `SandboxManager.terminate()`.
  Proof: run the existing SandboxProvider conformance suite against ModalProvider pointed at a mock-Modal HTTP
  server (localhost override).
- **S5c-1 — cloud SandboxFiles** — DONE this session (BridgeSandboxFiles + file_get).
- **S5c-2 — compose + wire** — `SandboxBundle = { provider: ModalProvider (HTTP), files: BridgeSandboxFiles (DO WS) }`
  (provider + files ride DIFFERENT transports). Wire injection-on-connect: inject tenant secrets via
  `injectSecretsIntoSandbox(BridgeSandboxFiles, ...)` on the sandbox-WS CONNECT event, NOT synchronously after
  `provider.create` (dial-back race — the box isn't listening yet; oracle's #1 likely e2e failure). Route secret
  resolution through the capability-gated `resolveEffectiveTenantSecrets`, NOT raw PgSecretsManager. Keep provider
  selection default-off (LOCAL/Fake default; Modal opt-in).
- **S5c-3 — first real-Modal e2e** (REQUIRES `modal deploy deploy.py` + manual gate): deploy the web_api change;
  set `ALLOWED_CONTROL_PLANE_HOSTS` to the real control-plane host first (gates every callback); spawn -> real
  bridge dial-back -> file_put delivers the dotenv -> agent boots with secrets -> stop terminates compute.
- **S8 — the flip**: delete the inline Modal path in session-do.ts, route through the port adapters. `bridge.py` +
  `file_put`/`file_get` survive (host-control, orthogonal to the agent-protocol flip).

### What runs WITHOUT real Modal vs requires deploy
- Without: ModalProvider lifecycle conformance (mock-Modal HTTP), BridgeSandboxFiles conformance (fake channel),
  bundle composition with fakes, Python web_api `.local()` tests, Python bridge + parity tests.
- Requires `modal deploy` + manual e2e: real boot-with-secrets, real bridge dial-back, real file_put/file_get into a
  live box, snapshot->restore workspace round-trip, tunnel readiness, reattach after real DO eviction, stop killing compute.

### Safety practices to respect
- HMAC is 3-way duplicated TS (`modal-auth.ts` canonical + inline in session-do.ts + cron) and 3-way Python; the token
  signs ONLY the timestamp (5-min replay window). Route new token gen through `modal-auth.ts`; never fork the format.
- `ALLOWED_CONTROL_PLANE_HOSTS` must list the real host before any e2e. Provider selection default-off. `api_delete_image`
  -> real name is `api_delete_provider_image`. The modal app name `open-inspect` is the LIVE deployed identity — renaming
  is a deploy migration, not cosmetic.

### You're underestimating (oracle)
stop/destroy are silent no-ops on real Modal today; restore() is broken (fresh clone); create() ignores settings.sandboxId;
the Modal box runs legacy bridge not ACP; provider and files ride different transports; the dial-back race (inject on connect);
reattach needs persisted `providerObjectId`; the conformance suite mandates `getFile` (done this session).
