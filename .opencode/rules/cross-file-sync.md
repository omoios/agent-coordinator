# Cross-File Sync — Change These Together

Some logic is deliberately duplicated, and some files are generated. Editing one copy —
or hand-editing a generated file — silently desyncs the system. When you touch anything
below, update its partner in the same change, or regenerate (never hand-edit).

## Bridge protocol — two sides of one wire format
A change to event shape, type names, or critical-event handling must land on BOTH sides
in the same change:
- Control plane: `src/do/session-do.ts` → `processSandboxEvent()` (the only event dispatcher)
- Sandbox: `…/agent_coordinator_sandbox_runtime/bridge.py` → `_send_event()` + `CRITICAL_EVENT_TYPES`

Critical events carry an `ackId` and are re-sent on reconnect until ACKed. The set must be
identical on both sides:
`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`.

## Modal HMAC token — duplicated generator
`generateModalToken(env)` exists TWICE and the signing logic must stay identical:
- `src/do/session-do.ts` (`generateModalToken`)
- `src/cron/repo-image-build.ts` (`generateModalToken`)

Token format: `Bearer <timestamp>.<HMAC-SHA256(MODAL_API_SECRET, timestamp)>`. Change one
copy, change the other — or cron-built images fail Modal auth. (Yes, it's copy-paste; that
is the current design — keep them in sync, don't "DRY" it without a shared-module plan.)

## Generated files — NEVER hand-edit; regenerate
- `src/db/auth-schema.ts` ← `npm run auth:generate` (Better Auth CLI). Generated from the
  plugin set in the root `auth.ts` stub, which must MIRROR `src/lib/auth.ts`. Workflow:
  change plugins in `src/lib/auth.ts` → mirror in `auth.ts` → `npm run auth:generate`.
- `worker-configuration.d.ts` ← `npm run cf-typegen` (from `wrangler.jsonc`).
- `drizzle/` migrations ← `npm run db:generate` (from `src/db/app-schema.ts`).

Hand-edits to any of these are overwritten on the next regen.

## Modal deploy — only via deploy.py
Deploy with `modal deploy deploy.py` (or `-m src`). NEVER `modal deploy src/app.py`
directly — only `deploy.py` registers all function modules; a direct `app.py` deploy
ships a partial app.

## Before merging a change in this area
- Touched a sandbox event? Grep both `processSandboxEvent` and `bridge.py` for the type.
- Touched Modal auth/signing? Diff the two `generateModalToken` bodies.
- Changed auth plugins, env, or DB schema? Re-run the matching codegen and commit the output.
