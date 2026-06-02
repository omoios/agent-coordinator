# Verification Tree — Chat Feature Expansion

## The Concept

Every desired outcome has preconditions. Every precondition has a verification method. Every verification method has a meta-verification (how we know the check itself works). This forms a 4-level deep tree:

```
Outcome (what we want)
└── Precondition (what must be true)
    └── Verification (how to check it)
        └── Meta-verification (how to check the check)
```

---

## Outcome 1: Chat renders all coding agent interaction types

### Precondition 1.1: MessageRenderer dispatches to correct component for each part type

**Verification**: Unit test that renders each of the 14 part types through MessageRenderer
- Input: `{ part: { type: "text", content: "hello" } }` → renders MarkdownRenderer
- Input: `{ part: { type: "reasoning", content: "thinking..." } }` → renders ReasoningBlock
- Input: `{ part: { type: "agentctl-tool", toolName: "read", ... } }` → renders ToolCard
- ... (14 cases total)

**Meta-verification**: Test coverage report shows 100% of `PartType` enum values covered
- Run: `vitest --coverage` → assert all 14 types have at least one test
- Run: TypeScript compile → assert no part type is unhandled in the switch/dispatch

### Precondition 1.2: Unknown part types render gracefully (no crash)

**Verification**: Render MessageRenderer with `{ part: { type: "unknown" } }` → returns null, no console errors
- Input: `{ part: { type: "nonexistent", content: "test" } }`
- Expected: `null` output, zero console.error calls
- How: `render(<MessageRenderer part={...} />)` + `expect(console.error).not.toHaveBeenCalled()`

**Meta-verification**: The fallback path is actually reachable
- Assert: MessageRenderer has an `else` or `default` case that returns null
- Assert: The test actually exercises the fallback (not just passes by accident)

---

## Outcome 2: Each card type renders correct visual output

### Precondition 2.1: FileReadCard shows file path and line range

**Verification**: Render FileReadCard with test data, check DOM
- Input: `{ filePath: "src/app.ts", startLine: 1, endLine: 10, content: "..." }`
- Expected: `screen.getByText("src/app.ts")` exists
- Expected: Line range indicator visible (e.g., "Lines 1-10")

**Meta-verification**: Test data matches real SDK output shape
- Assert: The test fixture's TypeScript type is assignable to the component's props type
- Assert: The component's props type is compatible with `tool-renderers` `RenderResult.detail` shape

### Precondition 2.2: FileEditCard shows inline diff with +/- coloring

**Verification**: Render FileEditCard with diff data
- Input: `{ filePath: "src/app.ts", addedCount: 5, removedCount: 2, hunks: [...] }`
- Expected: Green lines for added, red lines for removed
- Expected: Added/removed counts visible in header

**Meta-verification**: Diff rendering produces correct CSS classes
- Assert: Added lines have `bg-green-*` or similar class
- Assert: Removed lines have `bg-red-*` or similar class

### Precondition 2.3: TerminalCard shows command + output + exit code

**Verification**: Render TerminalCard with command data
- Input: `{ command: "npm test", stdout: "8 passed", exitCode: 0 }`
- Expected: Command text visible
- Expected: stdout content visible
- Expected: Exit code badge shows "0" with success color

**Meta-verification**: Exit code coloring is correct
- Assert: exitCode 0 → green/teal class
- Assert: exitCode 1 → red class

### Precondition 2.4: QuestionCard renders options with recommended badge

**Verification**: Render QuestionCard with options
- Input: `{ question: "Which path?", options: [{ label: "A", recommended: true }, { label: "B" }] }`
- Expected: Both options visible
- Expected: "A" has recommended badge
- Expected: "B" does not

**Meta-verification**: Recommended badge only appears on correct option
- Assert: `screen.getByText(/recommended/i)` is within the "A" option container
- Assert: "B" option container does not contain recommended badge

### Precondition 2.5: ActivityChip shows summary and expands to details

**Verification**: Render ActivityChip, click to expand
- Input: `{ summary: "Read 6 files, ran 2 commands", details: ["Read src/app.ts", "Read package.json", ...] }`
- Expected: Summary visible initially
- Expected: After click, all 6 details visible

**Meta-verification**: Expand/collapse state toggles correctly
- Assert: Before click, detail items not in DOM
- Assert: After click, detail items in DOM
- Assert: After second click, detail items removed from DOM

---

## Outcome 3: Mock conversation replays all part types

### Precondition 3.1: sample-conversation.ts contains all 14 part types

**Verification**: Import and inspect the conversation data
- Input: `SAMPLE_CONVERSATION`
- Expected: `getPartTypesUsed(conv)` returns all 14 types
- Expected: Each type appears at least once

**Meta-verification**: The helper functions are correct
- Assert: `getPartTypesUsed` returns a Set (no duplicates)
- Assert: `countPartsByType` sum equals total parts in conversation

### Precondition 3.2: Demo adapter replays with realistic timing

**Verification**: Demo adapter yields parts in correct sequence with delays
- Input: `createDemoAdapter(SAMPLE_CONVERSATION)`
- Expected: First part type matches SAMPLE_CONVERSATION[0].parts[0].type
- Expected: Total parts yielded equals total parts in conversation
- Expected: Parts arrive with non-zero delay between them (not instant)

**Meta-verification**: Demo adapter's timing is testable
- Assert: Using fake timers, parts arrive at expected intervals
- Assert: Real timers produce visible streaming effect (manual QA)

### Precondition 3.3: All 14 types are visible in the thread when demo runs

**Verification**: Render full chat page with demo adapter, check DOM
- Input: Demo mode enabled
- Expected: At least one element for each of the 14 part types exists in the DOM
- How: `screen.getAllByTestId("part-type-text")` length > 0, etc.

**Meta-verification**: The test actually exercises the full render pipeline
- Assert: The test uses the real MessageRenderer (not a mock)
- Assert: The test uses the real demo adapter (not a mock)

---

## Outcome 4: Real adapter can produce all part types

### Precondition 4.1: real-adapter.ts maps SDK events to all part types

**Verification**: Unit test that the adapter produces correct part types for each SDK event
- Input: `StreamTokenEvent` → produces `{ type: "text" }` part
- Input: `StreamReasoningEvent` → produces `{ type: "reasoning" }` part
- Input: `StreamToolCallEvent` with `toolName: "read"` → produces `{ type: "agentctl-tool" }` part

**Meta-verification**: Adapter output types match MessageRenderer input types
- Assert: `ReturnType<typeof createRealRuntime>` is assignable to `ChatModelAdapter`
- Assert: The adapter's part types are a subset of `PartType` enum

### Precondition 4.2: Tool name → card type mapping is complete

**Verification**: For each tool name in tool-renderers, verify the ToolCard renders the correct sub-component
- Input: `{ toolName: "read" }` → ToolCard renders FileReadCard
- Input: `{ toolName: "bash" }` → ToolCard renders TerminalCard
- ... (10 tool names)

**Meta-verification**: The mapping covers all tool names in tool-renderers
- Assert: `Object.keys(renderers)` length === number of tool names tested
- Assert: No tool name is missing from the test matrix

---

## Outcome 5: Build + test pipeline is green

### Precondition 5.1: TypeScript compiles without errors

**Verification**: `npx tsc --noEmit` exits 0
- How: Run command, check exit code

**Meta-verification**: The typecheck actually covers all new files
- Assert: All new component files are included in `tsconfig.json` `include` pattern
- Assert: No `@ts-ignore` or `as any` in new files

### Precondition 5.2: All tests pass

**Verification**: `npm run test` exits 0 with all tests passing
- How: Run command, check exit code + test count

**Meta-verification**: Test count matches expected (existing + new)
- Assert: Test count >= 46 (existing) + N new tests
- Assert: No tests were deleted to make the suite pass

### Precondition 5.3: Dev server starts clean

**Verification**: `npm run dev` starts on port 5174, page loads
- How: Start server, curl localhost:5174, check 200 response

**Meta-verification**: The page actually renders the chat UI
- How: Check response HTML contains the chat shell div

---

## Verification Tree Summary

```
O1: All types render
├── P1.1: MessageRenderer dispatches 14 types
│   ├── V: Unit test each type
│   │   └── MV: Coverage report 100%
│   └── V: TypeScript handles all cases
│       └── MV: No unhandled cases in switch
├── P1.2: Unknown types don't crash
│   ├── V: Render unknown type → null
│   │   └── MV: Console.error not called
│   └── V: Fallback path exists
│       └── MV: Default case in switch

O2: Cards visually correct
├── P2.1: FileReadCard path + lines
│   ├── V: Text content matches
│   │   └── MV: Props type matches SDK shape
│   └── V: Line range visible
│       └── MV: DOM contains line indicator
├── P2.2: FileEditCard diff coloring
│   ├── V: Green/red lines present
│   │   └── MV: CSS classes correct
│   └── V: Counts visible
│       └── MV: Header shows added/removed
├── P2.3: TerminalCard command + output
│   ├── V: Command text visible
│   │   └── MV: Props match real output
│   └── V: Exit code colored
│       └── MV: 0→green, 1→red
├── P2.4: QuestionCard options
│   ├── V: Options render
│   │   └── MV: All options in DOM
│   └── V: Recommended badge correct
│       └── MV: Badge only on correct option
└── P2.5: ActivityChip expand/collapse
    ├── V: Summary visible
    │   └── MV: Details hidden initially
    └── V: Expand shows details
        └── MV: Toggle state correct

O3: Demo replays all types
├── P3.1: Sample data complete
│   ├── V: getPartTypesUsed returns 14
│   │   └── MV: Helper functions correct
│   └── V: Each type appears ≥1
│       └── MV: No missing types
├── P3.2: Demo adapter works
│   ├── V: Yields correct sequence
│   │   └── MV: Timing testable
│   └── V: Non-zero delays
│       └── MV: Fake timers confirm
└── P3.3: All types visible in thread
    ├── V: DOM has all 14 types
    │   └── MV: Uses real components
    └── V: No mock components
        └── MV: Real adapter + renderer

O4: Real adapter complete
├── P4.1: Event → part mapping
│   ├── V: Each SDK event → correct part
│   │   └── MV: Output types match PartType
│   └── V: Types compatible
│       └── MV: ChatModelAdapter contract
└── P4.2: Tool name → card mapping
    ├── V: Each tool name → correct card
    │   └── MV: All tool-renderers names covered
    └── V: No missing tool names
        └── MV: Test matrix exhaustive

O5: Build pipeline green
├── P5.1: TypeScript compiles
│   ├── V: tsc --noEmit exits 0
│   │   └── MV: All new files in tsconfig
│   └── V: No type suppressions
│       └── MV: No @ts-ignore / as any
├── P5.2: Tests pass
│   ├── V: vitest exits 0
│   │   └── MV: Test count ≥ 46 + new
│   └── V: No deleted tests
│       └── MV: All original tests preserved
└── P5.3: Dev server starts
    ├── V: Port 5174 responds 200
    │   └── MV: HTML contains chat shell
    └── V: Page renders
        └── MV: Manual QA confirms
```
