# Remaining to "100% complete" (2026-06-04 goal session)

## What this session delivered (verified, pushed to `integration/known-gaps-7`)

The chat now **functions end-to-end and streams**, and the app is honest (no fabricated data).
Commits: `58f4931` (additive-mount prep + WS streaming guard), `9c7a4bb` (security doc),
`10435e1` (chat-functioning fixes), `282b555` (final-audit follow-ups).

- **Chat headline loop FIXED + proven.** Describe a task on `/start` → it is now actually SENT to
  the agent (was used only as the session title; chat sat idle). Path: `sessionStorage` →
  `pendingPrompt` → `streamReal` → `adapter.run` → `session.stream`. Guarded by
  `src/lib/__tests__/start-prompt.test.ts` + the worker-level `test/ws-streaming.test.ts`
  (101 + `sandbox_event`).
- **No more fabricated run data.** Real runs show honest "not available for this run yet" panels;
  demo content gated behind `demoRun && !isReal`. Tests badge is now 3-state (no false "Passed").
- **Cross-session history bleed fixed** (`ensureSession`); **no-repos → onboarding link**;
  **mock-mode Start→chat no longer flips to real**.
- **Void linchpin resolved:** additive-mount is the viable path; entry-switch blocked by Void's
  lack of a custom-DO-export hook (see `void-migration-findings.md`). Phase 3 (D1→void/db) is a no-op.
- **Verification:** root **765** tests, sdk **51**, chat unit **134**, mock e2e **24**, typecheck
  clean, `wrangler deploy --dry-run` clean (DO bindings resolve). Final 4-reader adversarial audit:
  0 blocker/high.

## What still stands between here and literal "100% complete"

The app FUNCTIONS; these are real remaining gaps. None is a core-flow bug — they are
backend/data-plane/product/deploy scope.

### Bounded frontend ✅ DONE
- ~~Message rehydration on session re-entry.~~ **DONE (`42f7ec9`).** Re-opening an existing real-mode
  session now reconstructs the full prior conversation from the persisted DO event log: SDK
  `Session.messages()/messageEvents()/history()` + a drift-free `eventRow→StreamEvent` mapper reusing
  the adapter's `AssistantPartsBuilder`; `reconstructThreadMessages` builds user+assistant turns
  (events-less message → user turn only, never fabricated); rehydrate effect is mutually exclusive
  with auto-send. 5 unit tests. **No bounded frontend items remain** — everything below is
  backend/data-plane/product/deploy scope.

### Backend / data-plane (multi-week or blocked)
- **Run review — summary / changed files / real edit content: ✅ DONE (`b85d6b2`).** Derived from the
  persisted event log (no agent change): final assistant text = summary; file-edit tool_call events
  = changed files + real old→new/write/patch content (honestly labeled, not a fabricated PR diff).
  RESIDUAL: structured **test-plan / eval-results / risk** stay honest-empty because the agent emits
  no structured test/eval data — that genuinely needs the sandbox agent to produce + emit it
  (data-plane + a format decision). "Rerun Tests" needs a live Modal re-run.
- **Start "Env" + "Mode" selectors are cosmetic.** Selecting "read-only" does NOT constrain the agent.
  Real wiring = the **agent-run-contract `policy` block** (Slice 6) threaded into the run (data-plane
  + a product decision on enforcement). Until then, hide or wire the contract.
- **Remaining "coming soon" CTAs — need NEW backends (+ product decisions on behavior):** Runs
  "Export report" / "Fork run", Run review "Rerun Tests", Secret "Test connection" / "View usage",
  Repo "Auto-detect setup" (the environment-profiles autodiscovery slice), Org settings rows. None
  has an existing backend method to wire (unlike Secret enable/disable, now shipped — see below); each
  is a feature + a product call.
- **Secret enable/disable: ✅ DONE (`e5d413e`).** Was a "coming soon" toast; now a real
  `PUT /api/secrets/:key/status` route + SDK `setStatus`/`disable`/`enable` + UI toggle + status badge,
  route test 6/6. ("Test connection"/"View usage" stay honest — no backend exists.)

### Product / deploy decisions (need the user)
- **Single-tenant `VITE_API_KEY` model.** Build-time baked key; sign-in is cookie-based with no runtime
  key minting → coherent only for single-tenant/self-host. Multi-user needs a key-mint-after-login flow
  (a product decision).
- **Deploy target + secrets.** `wrangler.jsonc:73/76/77` default to a personal CF account; keep prod
  `DATABASE_URL` out of the auto-loaded local `.env`; a Void deploy must scrub baked `vars`.

## Bottom line

Chat is **functioning + streaming + honest + regression-guarded**, and the dominant "feels incomplete"
surfaces (run-review empty panels, session re-entry blank thread, secret-disable toast) are now closed
with **real data**. Every **bounded, unblocked, verifiable** item is done. Literal "100%" now requires
only: the sandbox agent emitting structured test/eval data + the agent-run-contract policy (data-plane),
the remaining feature backends (Export/Fork/Rerun/Test-connection/View-usage/auto-detect/org — each a
feature + product call), and the deploy/multi-tenant decisions. None is autonomously completable from
the control plane; they need the live data plane or your prioritization.
