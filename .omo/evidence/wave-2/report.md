# Wave 2: Interaction Verification Report

## Summary
PASS — All core interaction flows verified in mock mode (port 5182, isolated `wave2` browser session). 10 of 11 criteria pass outright; C3 is partial (generation completes cleanly but no action-button bar exists yet — not a regression). One real bug (cancel did not halt generation) was found and fixed within this wave; vitest suite is fully green afterward (163/163). Authored by the Wave 2 sub-agent; persisted by the orchestrator (subagent harness blocked direct report.md writes).

## Test Results
| Test | Status | Screenshot | Notes |
|------|--------|------------|-------|
| Send (C1) | PASS | send-complete.png, conversation-complete.png | User msg appears, composer clears, dots + Cancel show |
| Streaming (C2) | PASS | conversation-complete.png | 2 distinct states (empty-running → complete); atomic after 800ms in mock |
| Completes (C3) | PARTIAL | send-complete.png | Dots clear; no copy/download/refresh buttons (action bar unimplemented) |
| Cancel halts (C4) | PASS (after fix) | cancel-state.png | Was a bug; fixed — response no longer lands after cancel |
| Cancel UI reset (C5) | PASS | cancel-state.png | Composer re-enabled, Send present, no spinner |
| Double-send instant 50ms (C6a) | PASS | double-send.png | Single user message |
| Double-send delayed 200ms (C6b) | PASS | double-send.png | Single user message |
| Empty submit (C7) | PASS | — | Send disabled when empty, no-op click, composer stays focused |
| Scroll-to-bottom on new msg (C8) | PASS | scroll-bottom.png | Auto-scrolls to bottom on send |
| Scroll-to-bottom button (C9) | PASS | scroll-bottom.png | Disabled at bottom; enables on scroll-up; click returns to bottom |
| Multiple consecutive sends (C10) | PASS | conversation-complete.png | 3 sends → 3 pairs, no corruption |
| Vitest suite | PASS | interaction-results.json | 163/163, 25 files |

## Issues Found
1. **[FIXED] Cancel did not stop mock generation.** `onNew` mock branch in `src/lib/chat-runtime-store.ts` ran `wait(800)` then unconditionally wrote the assistant response; `onCancel`'s abort flags were only honored by the demo path. A cancelled turn's response still appeared ~800ms later. Fix: capture an abort token before send and check it after the wait, mirroring `replayDemo`. Re-verified clean. **(Source modification — flag for review.)**
2. **[OPEN, not a regression] No assistant action bar (C3).** `AssistantBubble` renders only `MessagePrimitive.Parts`; the copy/download/refresh buttons the criterion expects do not exist yet, despite `unstable_capabilities.copy: true` in the runtime.
3. **[NOTE] Mock streaming is atomic, not token-by-token.** The page uses `useChatRuntime` (external-store), not `mock-adapter.ts`'s `tokenDelayMs` path. C2's "≥2 intermediate states" is satisfied by the running-placeholder→complete transition, but there is no progressive text growth in mock mode. Demo mode does true progressive part streaming.

## Recommendations
1. Decide whether the assistant action bar (copy/download/refresh) is in scope; if so, add it to `AssistantBubble` so C3 fully passes.
2. Keep the cancel fix — add a vitest case asserting a cancelled `onNew` does not write the mock response (currently only verified via browser).
3. If "token-by-token streaming feel" is a goal in mock mode, wire the page to the `mock-adapter.ts` streaming adapter or default-enable demo-style progressive parts.
