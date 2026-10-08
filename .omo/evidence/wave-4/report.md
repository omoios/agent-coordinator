# Wave 4: Integration & Guardrail Verification Report

## Summary
PASS-WITH-BLOCKERS — Mock mode runs a full conversation with zero external network requests. Both modes build clean and share identical UI structure + CSS tokens. All guardrails (no auth / sidebar / multi-session) hold. The real-adapter factory resolves to real mode and constructs correctly (fail-closes without an API key). Live real-mode streaming is BLOCKED on a missing `VITE_API_KEY` (acceptable per plan). Two `mode-guard` tests fail only when the suite is run under a `VITE_CHAT_MODE=real` env override — that is an env-assumption artifact, not a functional regression (canonical `npm run test` is 163/163). Authored by the Wave 4 sub-agent; persisted by the orchestrator (subagent harness blocked direct report.md writes).

## Build Status
| Package | Build | Notes |
|---------|-------|-------|
| packages/sdk | OK | `tsc` clean |
| packages/assistant-adapter | OK | `tsc` clean |
| packages/chat (mock) | OK | clean (chunk-size warning only) |
| packages/chat (real) | OK | clean (chunk-size warning only) |

## Mock Mode (port 5184)
- Status: PASS. Welcome heading + 3 suggestions + composer + Send render.
- Conversation completes: "Show me how to run the tests" → mock response (full-width, no bubble — intentional).
- Network isolation: PASS — 80 requests, all `http://localhost:5184`, zero external hosts (`mock-network-log.txt`).
- Screenshots: `mock-mode-1-welcome.png`, `mock-mode-2-conversation.png`.

## Real Mode (port 5185)
- Adapter constructs / mode resolves correctly. Live streaming BLOCKED — no `VITE_API_KEY`.
- Page loads, no crash/overlay; same welcome/composer/thread shape.
- In-browser probe of the running real server: `resolvedMode:"real"`, `configMode:"real"`, `apiKeyPresent:false`; `createChatRuntime()` threw `createRealRuntime requires an apiKey…` (fail-closes correctly).
- The live page wires `useChatRuntime` (external-store demo/mock replay), so a send in the real server still shows the mock fixture; the SDK-backed real adapter is exercised by the factory (`runtime.ts` → `real-adapter.ts`) + unit tests, not the page.
- Screenshots: `real-mode-1-welcome.png`, `real-mode-2-after-send.png`.

## Guardrails
| Guardrail | Status | Evidence |
|-----------|--------|----------|
| No auth | OK | DOM probe both modes: no password input, no sign-in/log-in text |
| No sidebar | OK | DOM probe both modes: no `aside`/`[class*=sidebar]` |
| No multi-session | OK | DOM probe both modes: no session/thread-list elements |
| Package self-contained | OK | 3 import audits all zero matches (`import-audit.txt`) |
| Tests pass (mock) | OK | `npm run test` → 25 files, 163/163 |
| Tests pass (real env) | PARTIAL (expected) | `VITE_CHAT_MODE=real npm run test` → 161/163; 2 mode-guard tests assert default "mock" without stubbing env — they correctly observe "real" under the override. Not a regression. |

## Import Audit (`import-audit.txt`)
| Audit | Pattern | Result |
|-------|---------|--------|
| Parent-dir imports | `from '../../` | 0 matches |
| Wrangler imports | `from 'wrangler` | 0 matches |
| Root-alias imports | `from '@/root` / `from '@root` | 0 matches |

## Mode Comparison (`mock-vs-real.json`)
- `hasComposer` true both; `hasThread` true both; `--color-accent` = `oklch(0.78 0.16 250)` identical.
- elementCount 29 (mock) vs 32 (real) differs only by welcome-suggestion button content, not structural shape.

## Issues Found
1. **(Non-blocking, by design)** The live page (`pages/index.tsx` → `chat-runtime-store.useChatRuntime`) does not route to the SDK-backed real adapter; its non-demo `onNew` always emits the mock fixture. The `runtime.ts`/`real-adapter.ts` factory (the actual real path) is unit-tested and constructs correctly but is not wired into the running page. Live real-mode streaming is therefore not reachable from the page even with an API key, in this bootstrap state.
2. **(Expected)** 2 mode-guard tests fail under a `VITE_CHAT_MODE=real` ambient env because they assert the default "mock" without stubbing env. Canonical `npm run test` is 163/163.

## Recommendations
1. To enable live real streaming: provide `VITE_API_KEY` (+ reachable control plane) AND wire the page to dispatch through `createChatRuntime()` / `useExternalStoreRuntime` backed by the real adapter (future phase).
2. Optionally make the 2 mode-guard tests stub `VITE_CHAT_MODE` so the suite is mode-agnostic under env overrides.

## Criteria Roll-up
- C1 Mock starts without backend: PASS
- C2 Mock conversation completes, no external requests: PASS
- C3 Real build succeeds: PASS
- C4 Real adapter constructs / mode resolves: PASS
- C5 Real streams live: BLOCKED (no `VITE_API_KEY`; page also not wired to real adapter)
- C6 Mock & real share same UI (structure + CSS tokens): PASS
- C11 Package self-contained (3 audits): PASS
- C12 Guardrail tests pass: PASS (mock 163/163; real-env override has 2 expected env-assumption failures, documented)
- C13 Build succeeds in both modes: PASS

Pass: 8 — Blocked: 1 (C5) — Documented-expected: C12 real-env note.
