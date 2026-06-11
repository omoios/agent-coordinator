# Cross-File Sync — Change These Together

> **Tier: OPERATIONAL (coupled files & generated artifacts).** Not a tenant-isolation
> invariant — this is hygiene for places where two things are coupled with no single
> source of truth, or where a file is generated. Editing one copy, or hand-editing a
> generated file, silently desyncs the system.
>
> Each entry below is **a missing abstraction**. The healthy end state is that it either
> becomes a conformance test (the bridge already did) or is retired by a cutover (the
> Modal entries die when Modal becomes one adapter — ADR-0004). Treat the as-built notes
> as having a shelf life.

## Bridge protocol — enforced by a parity gate (no longer hand-sync)
The wire format between control plane and sandbox is the **Transport port contract**
(§04). It has an automated gate — use it; manual grep is only a backstop:
- Source of truth + gate: `src/schemas/bridge-protocol.generated.ts` +
  `test/bridge-protocol-parity.test.ts` (TS↔Python parity), and the conformance harness
  in `packages/sandbox-runtime/tests/harness/`.
- Both runtime sides must still land together in one change:
  - Control plane: `src/do/session-do.ts` → `processSandboxEvent()` (the only dispatcher)
  - Sandbox: `…/agent_coordinator_sandbox_runtime/bridge.py` → `_send_event()` +
    `CRITICAL_EVENT_TYPES`
- Critical events carry an `ackId` and re-send on reconnect until ACKed. The set must be
  identical on both sides: `execution_complete`, `error`, `snapshot_ready`,
  `push_complete`, `push_error`.
- **If you change the protocol:** edit the schema source → regenerate → the parity test is
  the gate. If the parity test ever fails, that is the desync — fix the side that drifted.

## Modal HMAC token — duplicated generator *(as-built; retires with ADR-0004)*
`generateModalToken(env)` exists TWICE and the signing logic must stay identical:
- `src/do/session-do.ts` (`generateModalToken`)
- `src/cron/repo-image-build.ts` (`generateModalToken`)

Format: `Bearer <timestamp>.<HMAC-SHA256(MODAL_API_SECRET, timestamp)>`. Change one copy,
change the other — or cron-built images fail Modal auth. This is accepted copy-paste; it
**collapses into the Compute/Sandbox adapter's auth** once Modal is demoted to one adapter.
Don't "DRY" it in place; let the port cutover absorb it.

## Generated files — NEVER hand-edit; regenerate (the script is the source of truth)
Don't memorize output paths — run the generator and commit what it writes. Hand-edits are
overwritten on the next regen.
- Auth schema ← `npm run auth:generate` (Better Auth CLI). Generated from the plugin set
  in the root `auth.ts` stub, which must MIRROR `src/lib/auth.ts`. Workflow: change plugins
  in `src/lib/auth.ts` → mirror in `auth.ts` → `npm run auth:generate`.
  - ⚠️ **Path drift to reconcile:** the `auth:generate` script writes
    `src/db/auth-schema.ts`, but the in-use auth schema is `src/db/pg/auth-schema.ts`
    (the D1→PG move). Confirm/repoint the script's `--output` before trusting a regen.
- Worker types ← `npm run cf-typegen` (from `wrangler.jsonc`).
- DB migrations — **two targets** since the D1→PG migration:
  - D1: `npm run db:generate` (`drizzle.config.ts` → `./drizzle`)
  - Postgres: `npm run pg:generate` (`drizzle.pg.config.ts` → `./src/db/pg/index.ts` →
    `./drizzle-pg`)
  - ⚠️ `drizzle.config.ts` still points `schema` at `./src/db/schema.ts`, which no longer
    exists — the active schema is under `src/db/pg/`. Reconcile before relying on `db:generate`.

## Modal deploy — only via deploy.py *(as-built; Modal-specific)*
Deploy with `modal deploy deploy.py` (or `-m src`). NEVER `modal deploy src/app.py`
directly — only `deploy.py` registers all function modules; a direct `app.py` deploy ships
a partial app.

## Before merging a change in this area
- Touched a sandbox event? Run `test/bridge-protocol-parity.test.ts` (not just grep).
- Touched Modal auth/signing? Diff the two `generateModalToken` bodies.
- Changed auth plugins, env, or DB schema? Re-run the matching codegen and commit output —
  and note the two path-drift warnings above.
