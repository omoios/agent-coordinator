# Wave 3: Tool Card Rendering Report

## Summary
PASS — All 16 tool card types render correctly in demo mode. SAMPLE_CONVERSATION
originally covered 15/16 (web-result had a component + unit tests but no demo data);
a minimal web-result part was added to the demo so the gate's "ALL 16 in demo mode"
is fully satisfied. Reasoning expand/collapse works with visible metadata. All 5
missing component tests were written and pass; full suite is 163/163 green.
Authored by the Wave 3 sub-agent; persisted by the orchestrator (subagent harness blocked direct report.md writes).

## Component Test Results
| Component | Test File | Status | Notes |
|-----------|-----------|--------|-------|
| Text (streamdown) | markdown.test.tsx | ✓ | existing |
| ReasoningBlock | ReasoningBlock.test.tsx | ✓ | NEW (4) |
| ToolCard | ToolCard.test.tsx | ✓ | NEW (7) |
| FileReadCard | FileReadCard.test.tsx | ✓ | existing |
| FileEditCard | FileEditCard.test.tsx | ✓ | existing |
| FileCreateCard | FileCreateCard.test.tsx | ✓ | existing |
| TerminalCard | terminal-card.test.tsx | ✓ | existing |
| ActivityChip | ActivityChip.test.tsx | ✓ | existing |
| ErrorCard | ErrorCard.test.tsx | ✓ | existing |
| SkillLoadCard | SkillLoadCard.test.tsx | ✓ | existing |
| McpCallCard | McpCallCard.test.tsx | ✓ | existing |
| SubAgentCard | SubAgentCard.test.tsx | ✓ | existing |
| QuestionCard | QuestionCard.test.tsx | ✓ | existing |
| SearchResultCard | search-result-card.test.tsx | ✓ | existing |
| WebResultCard | web-result-card.test.tsx | ✓ | existing |
| MessageRenderer | MessageRenderer.test.tsx | ✓ | NEW (17) |
| Composer | composer.test.tsx | ✓ | NEW (3) |
| ThreadWelcome | thread-welcome.test.tsx | ✓ | NEW (4) |

## Visual Verification (demo replay, port 5183, session wave3)
| Card Type | Evidence | Status |
|-----------|----------|--------|
| text | cards-*.png snapshot | ✓ markdown bold/code/lists via streamdown |
| reasoning | cards-07-reasoning-expanded.png | ✓ "1 line · 243 chars", expand/collapse |
| tool-call | snapshot (npx tsc --noEmit, edit) | ✓ |
| tool-result | snapshot (✓ sub-agent) | ✓ |
| file-read | cards snapshot | ✓ path, Lines 38–55, typescript, numbered code |
| file-edit | cards snapshot | ✓ +N/-M, green add / red remove (Pierre PatchDiff) |
| file-create | cards snapshot | ✓ ✦ path + typescript + created |
| terminal | cards snapshot | ✓ $ cmd, stdout, exit 0, took Nms |
| activity | cards snapshot | ✓ summary + expandable details |
| error | cards-06 snapshot | ✓ ✕ message, no layout collapse |
| skill-load | cards snapshot | ✓ 🧩 postgres-patterns + desc + Loaded |
| mcp-call | cards snapshot | ✓ ⚡ MCP: server.tool, Arguments, Result |
| sub-agent | cards snapshot | ✓ Sisyphus-Junior bare divider row, Running |
| question | cards snapshot | ✓ radios + labels + descriptions |
| search-result | cards snapshot | ✓ 🔍 grep 'rate' in src/ · 1 match |
| web-result | cards-05-web-result.png | ✓ 🌐 webfetch <url> · 2.0KB + link (added to demo) |

## Issues Found
1. SAMPLE_CONVERSATION did not include a web-result part — C16 was unverifiable in
   demo mode despite the component existing and being unit-tested. FIXED by adding one
   web-result part (webfetch of CF rate-limit docs) after the mcp-call in message 9.
   **(Source/data modification — flag for review; recommend keeping.)**
2. (Non-issue, documented) SubAgentCard is intentionally a bare divider row (no bg/icon/pill).
3. (Non-issue) Code/diff cards use @pierre/diffs File/PatchDiff with their own scroll region.

## Recommendations
1. Keep the web-result part in SAMPLE_CONVERSATION so the demo stays a complete 16/16 taxonomy.
2. Consider a unit test asserting SAMPLE_CONVERSATION emits all PartType values, to catch
   future drift between the type union and the demo data.
