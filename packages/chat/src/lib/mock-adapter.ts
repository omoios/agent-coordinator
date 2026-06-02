// Deterministic mock chat runtime for @agent-coordinator/chat.
//
// Produces realistic streaming chat behaviour compatible with
// assistant-ui's `ChatModelAdapter` interface. Mirrors the same
// content-part contract as the real adapter from
// @agent-coordinator/assistant-adapter so that swapping requires
// only changing one import.
//
// Part types produced: "text", "reasoning", "agentctl-tool"
// (matches what MessageRenderer dispatches on).

import type { ChatModelAdapter, ChatModelRunResult } from "@assistant-ui/react";

// ── Types ────────────────────────────────────────────────────────────────────

export interface MockTextPart {
  type: "text";
  text: string;
}

export interface MockReasoningPart {
  type: "reasoning";
  text: string;
}

export interface MockToolPart {
  type: "agentctl-tool";
  toolCallId: string;
  toolName: string;
  argsText: string;
  result: string;
  status: string;
}

export type MockPart = MockTextPart | MockReasoningPart | MockToolPart;

/** A single step in a fixture — emitted as one `yield` of content parts. */
export interface FixtureStep {
  /** Content parts to emit at this step. */
  parts: MockPart[];
  /** Delay before emitting this step (ms). */
  delayMs?: number;
}

/** A complete deterministic fixture the mock adapter replays. */
export interface MockFixture {
  /** Unique name for error messages and debugging. */
  name: string;
  /** Ordered steps to replay. Each step is one `yield` to the runtime. */
  steps: FixtureStep[];
}

export interface MockAdapterOptions {
  /** Fixture to replay. Defaults to `plainTextFixture()`. */
  fixture?: MockFixture;
  /** Default delay between tokens within text-streaming steps (ms). Default 0 (instant). */
  tokenDelayMs?: number;
}

// ── Streaming helpers ────────────────────────────────────────────────────────

/** Wait `ms` milliseconds. Returns immediately if ms <= 0. */
function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Split `text` into word-sized tokens and yield intermediate content
 * progressively — mimicking real LLM token streaming.
 *
 * Each yield contains all parts accumulated so far with the latest
 * text growing one token further. If the fixture has non-text parts
 * before this text, they remain in every intermediate yield.
 */
async function* streamText(
  text: string,
  prefix: MockPart[],
  tokenDelayMs: number,
): AsyncGenerator<MockPart[], void> {
  const words = text.split(/(?<=\s)/); // split on whitespace boundaries, keeping whitespace
  if (words.length === 0) return;

  let accumulated = "";
  for (const word of words) {
    accumulated += word;
    yield [...prefix, { type: "text" as const, text: accumulated }];
    await delay(tokenDelayMs);
  }
}

// ── Fixture factories ────────────────────────────────────────────────────────

/**
 * Plain text response — streams "Hello! This is a plain text response from the mock adapter."
 * word by word.
 */
export function plainTextFixture(): MockFixture {
  return {
    name: "plain-text",
    steps: [
      {
        parts: [
          {
            type: "text",
            text: "Hello! This is a plain text response from the mock adapter.",
          },
        ],
        delayMs: 0,
      },
    ],
  };
}

/**
 * Reasoning + text response — first emits a reasoning block, then streams
 * the final answer word by word.
 */
export function reasoningTextFixture(): MockFixture {
  return {
    name: "reasoning-text",
    steps: [
      {
        parts: [
          {
            type: "reasoning",
            text: "The user asked a question. Let me think about this step by step. First, I need to consider the main points.",
          },
        ],
        delayMs: 0,
      },
      {
        parts: [
          {
            type: "reasoning",
            text: "The user asked a question. Let me think about this step by step. First, I need to consider the main points.",
          },
          {
            type: "text",
            text: "Based on my analysis, here is the answer: the mock adapter supports reasoning blocks.",
          },
        ],
        delayMs: 0,
      },
    ],
  };
}

/**
 * Tool call + text + done — emits a tool invocation, then streams
 * the final answer after the tool completes.
 */
export function toolCallTextFixture(): MockFixture {
  return {
    name: "tool-call-text",
    steps: [
      {
        parts: [
          {
            type: "agentctl-tool",
            toolCallId: "call_001",
            toolName: "read_file",
            argsText: '{"path": "/workspace/src/index.ts"}',
            result: "",
            status: "input-available",
          },
        ],
        delayMs: 0,
      },
      {
        parts: [
          {
            type: "agentctl-tool",
            toolCallId: "call_001",
            toolName: "read_file",
            argsText: '{"path": "/workspace/src/index.ts"}',
            result: '// main entry\nconsole.log("hello");\n',
            status: "output-available",
          },
        ],
        delayMs: 0,
      },
      {
        parts: [
          {
            type: "agentctl-tool",
            toolCallId: "call_001",
            toolName: "read_file",
            argsText: '{"path": "/workspace/src/index.ts"}',
            result: '// main entry\nconsole.log("hello");\n',
            status: "output-available",
          },
          {
            type: "text",
            text: "I read the file. It contains a simple hello-world entry point.",
          },
        ],
        delayMs: 0,
      },
    ],
  };
}

// ── Adapter factory ──────────────────────────────────────────────────────────

/**
 * Build the content array for a `ChatModelRunResult` yield.
 *
 * The assistant-ui runtime expects `content` to be an array of
 * `ThreadAssistantMessagePart`. We use the same part shapes as the
 * real adapter so that `MessageRenderer` can dispatch on
 * `type === "text" | "reasoning" | "agentctl-tool"` without changes.
 */
function buildResult(parts: MockPart[]): ChatModelRunResult {
  return { content: parts as never };
}

/**
 * Create a `ChatModelAdapter` that replays a deterministic fixture.
 *
 * Usage:
 * ```ts
 * import { createMockRuntime, plainTextFixture } from "./lib/mock-adapter";
 * const adapter = createMockRuntime({ fixture: plainTextFixture() });
 * // pass `adapter` to `useLocalRuntime(adapter)` — same as the real adapter
 * ```
 */
export function createMockAdapter(opts: MockAdapterOptions = {}): ChatModelAdapter {
  const fixture = opts.fixture ?? plainTextFixture();
  const tokenDelayMs = opts.tokenDelayMs ?? 0;

  return {
    async *run(): AsyncGenerator<ChatModelRunResult, void> {
      for (const step of fixture.steps) {
        await delay(step.delayMs ?? 0);

        // Find the text part (if any) to stream token-by-token.
        const textPart = step.parts.find(
          (p): p is MockTextPart => p.type === "text",
        );
        const nonTextParts = step.parts.filter(
          (p): p is MockReasoningPart | MockToolPart => p.type !== "text",
        );

        if (textPart && tokenDelayMs > 0) {
          // Stream the text word-by-word, keeping non-text parts stable.
          for await (const accumulatedParts of streamText(
            textPart.text,
            nonTextParts,
            tokenDelayMs,
          )) {
            yield buildResult(accumulatedParts);
          }
        } else {
          // No token streaming — yield the full step at once.
          yield buildResult(step.parts);
        }
      }
    },
  };
}

/**
 * Convenience: create a `ChatModelAdapter` ready for `useLocalRuntime()`.
 *
 * This is the main export intended for the chat page wiring:
 * ```ts
 * const runtime = useLocalRuntime(createMockRuntime());
 * // <AssistantRuntimeProvider runtime={runtime}>...</AssistantRuntimeProvider>
 * ```
 *
 * Swap to real:
 * ```ts
 * // Before:
 * import { createMockRuntime } from "./lib/mock-adapter";
 * const adapter = createMockRuntime();
 * // After:
 * // import { createAdapter } from "@agent-coordinator/assistant-adapter";
 * // const adapter = createAdapter(client, { sessionId, repo, branch, model });
 * ```
 */
export function createMockRuntime(opts: MockAdapterOptions = {}): ChatModelAdapter {
  return createMockAdapter(opts);
}
