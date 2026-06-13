# Handoff — chat run "stuck", root-caused to no-model + swallowed error (2026-06-13)

**Status: RESOLVED (2026-06-13).** All four fixes below landed + tested. Root
cause (model-less run → OpenCode's invalid baked-in default) is closed on both
ends: the CP now resolves the org default on create AND fails loudly+visibly if
still model-less. Evidence (all green): `test/route.test.ts` "resolves the org
default model on create" (fix #1), `test/bridge-do-integration.test.ts`
"fails the run loudly instead of dispatching a model-less prompt" (fix #2),
`packages/sdk/test/streaming-core.test.ts` (fix #3 seam: error frame → thrown
BridgeError), adapter test "surfaces an error StreamEvent" (already green).
Diagnosis below kept for the record.

## Symptom
In the deployed chat (`app.omoios.dev/?sessionId=…`), a user sent a prompt
("Explain repo of resume backend please"), the session spawned and showed the
running/stop state, but **no assistant response ever streamed back** — looks
"stuck" with an infinite spinner.

## Root cause (confirmed by reproduction, not a guess)
It is NOT a hang — it is a **swallowed error**. Reproduced the exact conditions
with `scripts/prod-tier-c.ts` (omoios repo, OpenRouter key, **no model**); the
backend emitted, over the session WebSocket:

```
error: "No endpoints found for google/gemini-3-pro-preview."
frames: ["sandbox_status","prompt_queued","processing_status","ready","error"]
```

Two distinct bugs:

1. **No model on the session →** OpenCode (inside the sandbox) falls back to its
   own baked-in default model `google/gemini-3-pro-preview`, which OpenRouter
   does not serve → "No endpoints found" error. (`google/gemini-3-pro-preview`
   does NOT appear anywhere in the repo — it is OpenCode's internal default.)
2. **The SPA ignores the session `error` WS frame →** infinite spinner instead
   of showing the error to the user. The script's WS client caught the frame;
   the chat UI dropped it.

Why the earlier `prod-tier-c.ts` e2e WORKED: it set an explicit valid model
(`openrouter/openai/gpt-4o-mini`) + stored a matching key → real reply
("I am running live in the omoios sandbox.") → `execution_complete`. The SPA
Start flow sets **neither** a model selector nor a default.

## Evidence (file:line)
- SPA Start sends no model: `packages/chat/pages/start.tsx:90`
  → `createSession({ title: fullTitle, repo })` (no `model`).
- CP never applies the org default on create:
  `src/routes/sessions.ts:570` → `model: body.model ?? null`.
- Org default model **exists** but is unused on session-create:
  `src/routes/models.ts` — `GET/PUT /api/models/defaults`, stored as the reserved
  tenant secret `MODEL_DEFAULT_SECRET_KEY` (`src/lib/provider-key-names.ts`).
- Gateway `defaultRoute: session.model || "openai/gpt-4o"` at
  `src/do/session-do.ts:1671` is IGNORED — OpenCode picks its own default, so the
  gateway fallback does not constrain the agent.
- Live prompt dispatch: `src/do/session-do.ts:1747`
  → `ctrl.prompt(session.id, content, session.model ?? null, messageId)` (null model).

## Exactly what to do next (in order)
1. **CP `src/routes/sessions.ts` (create handler, ~line 470–570):** resolve
   `model = body.model ?? <org default>` — read the default via
   `secretRepo.get(ctx, env.ENCRYPTION_KEY, MODEL_DEFAULT_SECRET_KEY)` (mirror the
   read in `src/routes/models.ts` `GET /api/models/defaults`), and pass the
   resolved model into the DO `/init` body at line 570. **This is the core
   unblock** — it makes the org default model actually take effect.
2. **CP `src/do/session-do.ts` prompt dispatch (`#drainControllerPrompt` ~1740,
   and/or the spawn path):** if the model is still null for a real run, emit a
   clear `error` event ("No model configured — set a default in Settings →
   Models") **instead of** dispatching to OpenCode, so OpenCode can never fall
   back to its invalid default. (Respect provider-neutrality: no hardcoded model
   default — fail loudly instead.)
3. **SPA error surfacing (critical):** the chat runtime must handle the session
   `error` WS frame (it carries `messageId` + `ackId`) → set the in-flight
   assistant message to an error part + `useChatStore.getState().setRunning(false)`.
   Currently it is dropped → infinite spinner. Start tracing at
   `packages/chat/src/lib/chat-runtime-store.ts` (`streamReal`, the adapter.run
   loop) and the events client; the `error` frame likely arrives outside the
   adapter's token stream, so it is never mapped to the thread.
4. **SPA Start model selector (enhancement):** add a model `Select` to
   `packages/chat/pages/start.tsx` that fetches `/api/models` + the org default
   (new `listModels()` / `getDefaultModel()` in `control-plane.ts`), lets the
   user pick, and passes `model` to `createSession`. At minimum, pass the org
   default so the session is never model-less.

## Immediate workaround for the user
Set a default model in **Settings → Models** to `openrouter/openai/gpt-4o-mini`
(verified to stream a real reply end-to-end). ⚠️ It will NOT take effect until
**fix #1** lands — the CP currently ignores the org default on session-create.

## How to verify the fix
- Re-run `scripts/prod-tier-c.ts` with `TIERC_MODEL=""` AFTER setting an org
  default for the throwaway account → confirm it uses the default and replies.
- Drive the SPA in a browser and confirm a bad/missing model now shows an inline
  error (not a spinner), and that a valid run streams a reply.

## Gotchas for the fresh session
- `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` are present-but-**empty** in the
  non-interactive bash tool, so `scripts/cf-logs.ts` (`npm run logs`) cannot run
  from the agent shell. Use the `scripts/prod-tier-c.ts` reproduction as the
  equivalent live trace (it prints every WS frame incl. the `error`).
- Modal allowlist already fixed earlier today: `agents.omoios.dev` added to the
  `internal-api` secret's `ALLOWED_CONTROL_PLANE_HOSTS` + Modal redeployed; the
  spawn pipeline works once a valid model is set.
- `scripts/prod-tier-c.ts` provisions a throwaway prod account each run
  (`tierc-…@example.com`, no repos, just a stored OpenRouter key) — harmless,
  prune later.

## Prior work this session (all committed, live)
- Domain cutover to `agents.omoios.dev` (BETTER_AUTH_URL + CONTROL_PLANE_URL).
- Live installation-repo listing for `repository_selection=all`.
- Start page shows App-installation repos; Enter-to-start; repo loading/refresh.
- Installed-aware onboarding + Resync.
- Session switcher in the chat header.
- Modal `ALLOWED_CONTROL_PLANE_HOSTS` += `agents.omoios.dev` (+ docs).
- Full real e2e verified: prompt → real Modal sandbox → OpenRouter reply →
  `execution_complete` (with an explicit valid model).
