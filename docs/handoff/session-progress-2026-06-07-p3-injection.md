# Session progress — on-the-fly secret injection P-track (P1→P3) (2026-06-07)

> Branch `integration/known-gaps-7`. Goal: user secrets (esp. GitHub) injected into
> sandboxes **on the fly** through a **swappable port interface**, 100% LOCAL first
> (no Modal/Docker/Python bridge), then swap Modal adapters. End goal: hold a GitHub
> App installation token, mint a shareable token, have it "just work" in sandboxes.

## What shipped (in order, all pushed)

| Commit | What |
|---|---|
| `d7056d4` | `__merged_env` observation seam + fixed dead prod `RUN_USER_ID` (routed the unused `systemVars` through the real `buildSandboxEnvVars` merge) |
| `0216539` | **P1** — `PgSecretsManager` real adapter (org-scoped, per-tenant AES-GCM) + shared `SecretsManager` conformance suite (Fake + Pg) |
| `a1c786b` | **P2** — `SandboxFiles` seam + `LocalProcessProvider` impl + `FakeSandboxFiles` + `injectSecretsIntoSandbox` orchestrator (resolve → render dotenv → deliver) |
| _(this session)_ | **P3** — `AcpControlPlane.injectSecrets`: the LIVE control-plane injection trigger |

## P3 — what landed this session

`AcpControlPlane` (the local twin of the prod `SessionDO`) is now the live trigger
for on-the-fly injection. Changes in `src/lib/sandbox/local-bridge/acp-control-plane.ts`:

- `start({ secrets })` / `#secrets?: SecretsManager` — optional secrets store dep.
- `provisionSandbox({ tenantId? })` — records the tenant on the sandbox state.
- `bindSandboxFiles(sandboxId, files, handle)` — registers the `SandboxFiles` delivery
  seam (locally the `LocalProcessProvider` is BOTH provider and files). **Fail-closed:**
  rejects unknown sandbox AND `handle.sandboxId !== sandboxId` (the handle is the real
  delivery routing key — a mis-bind would misroute secrets into another box).
- `injectSecrets(sandboxId, keys, { path? })` — resolves the bound tenant's secrets via
  the `SecretsManager` port and delivers them as a dotenv file via the bound seam, by
  delegating to the existing `injectSecretsIntoSandbox(...)`. **Fail-closed:** throws
  unless secrets configured + tenant bound + files bound. Re-runnable (overwrites).

Verified:
- `npm run typecheck` exit 0.
- `npm run test:node` — **65 tests** green (new `test/node/acp-control-plane-inject.test.ts`,
  9 tests incl. all fail-closed + tenant-scoping cases).
- `npx tsx scripts/local-acp-inject-e2e.ts` — REAL `LocalProcessProvider` process, control
  plane provisions + binds + injects, `.env` read off disk, rotation freshness proven, clean
  teardown. Opt-in (not in `npm test`).

Reviewer pass: PASS-WITH-NITS → the one nit (handle/sandboxId guard) was applied.

## Design decisions (P3)

- **Seam = `AcpControlPlane`, not a `SessionDO __inject_secrets` action.** Per "100% local
  first", the AcpControlPlane is the live LOCAL control plane and delivers into a REAL
  running sandbox (real process, real `.env`). The prod DO's real delivery is the deferred
  Modal `SandboxFiles` adapter, so a DO action could only deliver into a fake — less proof.
  `__merged_env` already proves the DO can resolve+merge secrets at spawn time.
- **Tenant bound at provision; files bound at create.** The control plane is the session
  authority (knows the tenant); the provider/handle exist only after `provider.create`.
- **Injection stays decoupled from the ACP prompt channel.** `injectSecrets` does not need
  the sandbox WS to be connected — the workdir exists from `create` onward.

## Remaining (in priority order)

1. **Modal `SandboxFiles` adapter** (`file_put` bridge command) — drop-in behind the identical
   interface. Deferred until interfaces are 100% local (they now are for the secret path).
2. **Prod DO live path** — a `SessionDO`-side injection trigger once the Modal `SandboxFiles`
   adapter exists (the DO's `resolveEffectiveTenantSecrets` is the capability-gated source of
   truth; route it through `injectSecretsIntoSandbox`, NOT raw `PgSecretsManager`, to keep the gate).
3. **GitHub-token end goal** — mint-from-installation → shareable token others' sandboxes use.
4. **Sandbox creation system** — local-first provisioning lifecycle behind `SandboxProvider`
   (`LocalProcessProvider` is the working local adapter; `LocalProvider` owns the 13-state FSM).
   Scope still open: provisioning lifecycle vs registry vs Modal swap — confirm with user.

## Key signatures (for the next session)

- `AcpControlPlane.start({ port?, tap?, secrets? })` → `provisionSandbox({ tenantId? })` →
  `bindSandboxFiles(sandboxId, files, handle)` → `injectSecrets(sandboxId, keys, { path? })`.
- `injectSecretsIntoSandbox({ secrets, files, handle, tenantId, keys, path? })` →
  `{ path, injected[], missing[] }` (`src/lib/secrets/inject-secrets.ts`).
- `SandboxFiles.putFile/getFile` (`src/lib/sandbox/sandbox-files.ts`); `LocalProcessProvider`
  implements both against `${workdirRoot}/${sandboxId}`.
- `PgSecretsManager(db, encryptionKey, { actorUserId? })` (`src/lib/secrets/pg-secrets.ts`);
  `FakeSecrets` for tests.
