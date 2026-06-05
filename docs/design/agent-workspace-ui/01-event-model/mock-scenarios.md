# Mock Scenarios

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

Before the real agent backend exists, mock scenarios let the UI feel real. A
mock scenario is a pre-written sequence of events that looks like a real agent
run. The same UI components render mock and real events identically — the
difference is only the data source.

This is the "mock the flow, not the backend" principle.

---

## Flat view

```
Mock scenario = a script of what the agent does.
```

Each scenario is a list of messages. Each message has parts (text, reasoning,
tool calls). The mock adapter replays these parts one by one with artificial
delays, making it look like a real streaming agent.

Scenario types:

```
fixTests       → agent finds failing tests, fixes them, runs again, opens PR
addFeature     → agent plans, searches, implements, tests, opens PR
openPr         → agent makes changes, opens PR directly
failingBuild   → agent tries to fix, tests still fail, reports error
needsApproval  → agent stops mid-run, asks user for approval
```

---

## Structured pseudocode

```
// Define a scenario
scenario = {
  messages: [
    { role: "user", parts: [{ type: "text", content: "Fix the failing tests" }] },
    { role: "assistant", parts: [
      { type: "text", content: "I'll investigate..." },
      { type: "reasoning", content: "First I need to find the test files..." },
      { type: "tool-call", tool: "Grep", args: { pattern: "test" } },
      { type: "tool-result", tool: "Grep", result: "src/auth/session.test.ts" },
      { type: "tool-call", tool: "Bash", args: { command: "pnpm test" } },
      { type: "tool-result", tool: "Bash", result: "FAIL - 3 tests failed" },
      { type: "text", content: "Found the issue..." },
    ]},
  ]
}

// Replay it
for each message in scenario:
  wait(messageDelay)
  if message is user: append user message to thread
  if message is assistant:
    insert empty assistant message
    for each part in message.parts:
      wait(partDelay)
      update assistant message with parts so far (accumulated)
    mark assistant message complete
```

---

## Real TypeScript (from `packages/chat/src/lib/sample-conversation.ts`)

```ts
// ── A single message in a sample conversation ────────────────────

export type MessageRole = "user" | "assistant";

export interface Message {
  role: MessageRole;
  parts: MessagePart[];
}

// ── Part types (each maps to a tool card) ─────────────────────────

export type MessagePart =
  | { type: "text"; content: string }
  | { type: "reasoning"; content: string; lineCount?: number; charCount?: number }
  | { type: "file-read"; filePath: string; startLine?: number; endLine?: number; language?: string; content: string }
  | { type: "file-edit"; filePath: string; addedCount: number; removedCount: number; hunks: { oldStart: number; newStart: number; lines: string[] }[] }
  | { type: "file-create"; filePath: string; language?: string }
  | { type: "terminal"; command: string; stdout: string; stderr: string; exitCode: number; durationMs?: number }
  | { type: "skill-load"; skillName: string; description: string }
  | { type: "mcp-call"; serverName: string; toolName: string; args: Record<string, unknown>; result?: string }
  | { type: "sub-agent"; agentName: string; description: string; status: string }
  | { type: "question"; question: string; options?: string[]; multiple?: boolean }
  | { type: "error"; message: string; stack?: string }
  | { type: "activity"; summary: string; details?: string }
  | { type: "search-result"; toolName: string; pattern?: string; filePath?: string; matchCount?: number; result: string }
  | { type: "web-result"; url?: string; query?: string; byteCount?: number; result: string }
  | { type: "tool-call"; toolName: string; args: Record<string, unknown> }
  | { type: "tool-result"; toolName: string; result: string };
```

---

## Example: the `fixTests` scenario

```ts
export const SAMPLE_CONVERSATION: Message[] = [
  // ── Round 1: user asks ──────────────────────────────────────────
  {
    role: "user",
    parts: [{ type: "text", content: "Fix the failing auth tests" }],
  },

  // ── Round 2: assistant investigates ─────────────────────────────
  {
    role: "assistant",
    parts: [
      { type: "text", content: "I'll start by finding the test files and running the suite." },
      { type: "reasoning", content: "The user says auth tests are failing. Let me locate them and reproduce the failure first.", lineCount: 2, charCount: 110 },
      { type: "tool-call", toolName: "Grep", args: { pattern: "test", path: "src/auth" } },
      { type: "tool-result", toolName: "Grep", result: "src/auth/session.test.ts\nsrc/auth/session.ts" },
      { type: "tool-call", toolName: "Bash", args: { command: "pnpm test src/auth/session.test.ts" } },
      {
        type: "terminal",
        command: "pnpm test src/auth/session.test.ts",
        stdout: "Running auth tests...\nFAIL src/auth/session.test.ts\nExpected expiry in milliseconds, received seconds.\n",
        stderr: "",
        exitCode: 1,
        durationMs: 1200,
      },
      { type: "text", content: "Found it. The test expects seconds but the implementation uses milliseconds. Let me fix that." },
      {
        type: "file-read",
        filePath: "src/auth/session.test.ts",
        startLine: 42,
        endLine: 48,
        content: "    expect(expiry).toBe(3600)\n    expect(refresh).toBe(86400)\n  })",
        language: "typescript",
      },
      {
        type: "file-edit",
        filePath: "src/auth/session.test.ts",
        addedCount: 2,
        removedCount: 2,
        hunks: [{
          oldStart: 44,
          newStart: 44,
          lines: [
            "-    expect(expiry).toBe(3600)",
            "+    expect(expiry).toBe(3600 * 1000)",
            "-    expect(refresh).toBe(86400)",
            "+    expect(refresh).toBe(86400 * 1000)",
          ],
        }],
      },
      { type: "text", content: "Now let me verify the fix." },
      { type: "tool-call", toolName: "Bash", args: { command: "pnpm test src/auth/session.test.ts" } },
      {
        type: "terminal",
        command: "pnpm test src/auth/session.test.ts",
        stdout: "PASS src/auth/session.test.ts\n12 tests passed\n",
        stderr: "",
        exitCode: 0,
        durationMs: 900,
      },
      { type: "text", content: "All 12 tests pass. Ready to open a PR." },
      { type: "activity", summary: "Agent finished the task. Waiting for approval to open PR." },
    ],
  },
];
```

---

## How the replay engine works

The `replayDemo()` function in `chat-runtime-store.ts` drives the mock:

```ts
async function replayDemo(userPrompt: string) {
  // prompt override: replace the first user message with what the user typed
  const conversation = withPromptOverride(userPrompt);

  for (let index = 0; index < conversation.length; index++) {
    if (aborted) return;             // user cancelled — stop immediately
    await wait(messageDelayMs);      // realistic pause between messages

    const msg = conversation[index];
    if (msg.role === "user") {
      appendUserMessage(msg.text);
      continue;
    }

    // Assistant: insert empty placeholder, stream parts in
    const assistantId = generateId();
    insertAssistantMessage(assistantId);

    for (let pi = 0; pi < msg.parts.length; pi++) {
      if (aborted) return;
      await wait(partDelayMs);       // realistic pause between parts

      const accumulated = msg.parts.slice(0, pi + 1);
      updateMessage(assistantId, { content: partsToCards(accumulated) });
    }

    markComplete(assistantId);
  }
}
```

The `toAssistantContentPart()` function (in `chat-runtime-store.ts`) maps
each `MessagePart` to an assistant-ui content part by routing through a
switch on `part.type`. The same card components render both mock and real
tool calls — there's no "mock mode" in the presentation layer.

---

## The key interface

```ts
// Any scenario looks like this:
interface MockScenario {
  id: string;
  name: string;             // "Fix failing tests"
  description: string;      // short label for the suggestion card
  icon: string;             // icon name
  messages: Message[];      // the pre-written conversation
}
```

This is how the `/start` page shows suggested tasks that launch into mock
runs. The same card component that renders a real agent run also renders a
mock one — the user can't tell the difference until the backend arrives.