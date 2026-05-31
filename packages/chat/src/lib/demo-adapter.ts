// Demo adapter — replays SAMPLE_CONVERSATION with realistic timing.
//
// Yields all 14 part types from the sample conversation so that every
// coding-agent UI component can be visually verified in one pass.
//
// Activated via VITE_DEMO_MODE=true. After replaying the full
// conversation the stream ends; calling run() again restarts from the
// top (looping for demo purposes).

import type { ChatModelAdapter, ChatModelRunResult } from "@assistant-ui/react";
import {
  SAMPLE_CONVERSATION,
  type Message,
  type MessagePart,
} from "./sample-conversation.js";

// ── Types ────────────────────────────────────────────────────────────────────

export interface DemoAdapterOptions {
  /** Delay between individual parts within a message (ms). Default 100. */
  partDelayMs?: number;
  /** Delay between messages — simulates "user thinking" time (ms). Default 1500. */
  messageDelayMs?: number;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Convert a user-message part (text-only in practice) into a content
 * part that renders as a labelled user utterance inside the assistant
 * stream.
 */
function userPartToContent(part: MessagePart): Record<string, unknown> {
  if (part.type === "text") {
    return { type: "text", text: `👤 **User:** ${part.content}` };
  }
  // User messages should only contain text parts, but handle gracefully.
  return { type: "text", text: `👤 **User:** ${(part as never as Record<string, unknown>).content ?? ""}` };
}

/**
 * Convert a sample-conversation MessagePart into an assistant-ui
 * content part. The demo adapter uses the raw part shape cast through
 * `never` — the same strategy as the mock adapter — so that
 * MessageRenderer can dispatch on `type` without any adapter-specific
 * mapping layer.
 */
function assistantPartToContent(part: MessagePart): Record<string, unknown> {
  // Text parts need `text` instead of `content` for assistant-ui compat.
  if (part.type === "text") {
    return { type: "text", text: part.content };
  }
  // Reasoning parts need `text` instead of `content`.
  if (part.type === "reasoning") {
    return { type: "reasoning", text: part.content };
  }
  // All other part types pass through as-is; the renderer handles them.
  return part as never as Record<string, unknown>;
}

// ── Adapter ──────────────────────────────────────────────────────────────────

/**
 * Create a ChatModelAdapter that replays the full sample conversation.
 *
 * Each call to `run()` replays every message sequentially:
 *   - User messages appear as labelled text bubbles.
 *   - Assistant messages yield their parts one at a time.
 *   - After the last message the generator completes.
 *   - Calling `run()` again restarts from the beginning.
 */
export function createDemoAdapter(opts: DemoAdapterOptions = {}): ChatModelAdapter {
  const partDelayMs = opts.partDelayMs ?? 100;
  const messageDelayMs = opts.messageDelayMs ?? 1500;

  return {
    async *run(): AsyncGenerator<ChatModelRunResult, void> {
      for (let mi = 0; mi < SAMPLE_CONVERSATION.length; mi++) {
        const message: Message = SAMPLE_CONVERSATION[mi];

        // Inter-message delay (simulates user reading / thinking).
        if (mi > 0) {
          await wait(messageDelayMs);
        }

        if (message.role === "user") {
          // Yield user message parts as labelled text, accumulating so each
          // yield replaces the entire assistant-message content with all
          // parts seen so far (assistant-ui treats each yield as a full
          // content replacement, not an append).
          const accumulated: Record<string, unknown>[] = [];
          for (const part of message.parts) {
            await wait(partDelayMs);
            accumulated.push(userPartToContent(part));
            yield {
              content: [...accumulated] as never,
            };
          }
        } else {
          // Yield assistant parts one at a time with delay, accumulating
          // so earlier parts are preserved in the rendered message.
          const accumulated: Record<string, unknown>[] = [];
          for (const part of message.parts) {
            await wait(partDelayMs);
            accumulated.push(assistantPartToContent(part));
            yield {
              content: [...accumulated] as never,
            };
          }
        }
      }
      // Stream ends — adapter is done. Next call restarts from the top.
    },
  };
}

/**
 * Convenience alias matching the naming convention of `createMockRuntime`.
 */
export function createDemoRuntime(opts: DemoAdapterOptions = {}): ChatModelAdapter {
  return createDemoAdapter(opts);
}
