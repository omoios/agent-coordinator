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
- **Run review diff / summary / test-plan / eval-results.** Honest empty states today because
  `RunRow`/`RunDetail` have no columns for them **and the agent doesn't emit them**. Needs: new
  backend columns + SessionDO flush enrichment + SDK contract bump + the sandbox agent producing the
  diff/summary. Blocked on the data plane until the agent emits this.
- **Start "Env" + "Mode" selectors are cosmetic.** dev/staging/prod and read-only/suggest-patch/
  draft-PR are only concatenated into the title — selecting "read-only" does NOT constrain the agent.
  Real wiring = the **agent-run-contract `policy` block** (Slice 6: allowedPaths/requireApprovalFor/
  maxRuntimeSeconds/maxSpendCents) threaded into the run. Until then, hide/label them or wire the contract.
- **"Coming soon" CTAs** (honestly labeled, need backends): Run review "Rerun Tests"; Runs "Export
  report" / "Fork run"; Secret "Disable" / "Test connection" / "View usage"; Repo "Auto-detect setup";
  Org settings rows. Each needs its endpoint.

### Product / deploy decisions (need the user)
- **Single-tenant `VITE_API_KEY` model.** SDK/streaming identity is a build-time baked key; sign-in is
  cookie-based with no runtime key minting → coherent only for single-tenant/self-host. Multi-user needs
  a runtime key-mint-after-login flow (a product decision).
- **Deploy target + secrets.** `wrangler.jsonc:73/76/77` default to a personal CF account; keep prod
  `DATABASE_URL` out of the auto-loaded local `.env`; a Void deploy must scrub baked `vars` (see
  `void-migration-findings.md`).

## Bottom line

Chat is **functioning + streaming + honest + regression-guarded**. Literal "100%" requires the
data-plane work (agent emitting run artifacts), the agent-run-contract policy, the remaining feature
backends, and product/deploy decisions — a scoped roadmap, not a bounded fix. Recommended next bounded
step: **message rehydration**. The rest needs prioritization.
