import { useCallback, useEffect, useRef } from "react";
import { useExternalStoreRuntime } from "@assistant-ui/react";
import type {
  AppendMessage,
  ChatModelAdapter,
  ThreadMessage,
} from "@assistant-ui/react";
import { useChatStore } from "../store/chat-store.js";
import { getChatConfig, getChatMode, getDemoMode, setChatMode } from "./config.js";
import { createChatRuntime } from "./runtime.js";
import { getSdkClient } from "./sdk.js";
import {
  eventRowsToStreamEvents,
  type MessageHistory,
} from "@agent-coordinator/sdk";
import { foldStreamEventsToParts } from "@agent-coordinator/assistant-adapter";
import {
  SAMPLE_CONVERSATION,
  type Message,
  type MessagePart,
} from "./sample-conversation.js";

function generateId(): string {
  return crypto.randomUUID();
}

function fullMetadata() {
  return {
    unstable_state: null,
    unstable_annotations: [],
    unstable_data: [],
    steps: [],
    custom: {},
  };
}

// Build a native assistant-ui tool-call content part. `args` carries the
// display-ready payload our cards read; `result` is the tool output (if any).
// `id` must be STABLE across re-maps (replayDemo re-maps the accumulated slice
// on every yield) — otherwise assistant-ui sees a new part each tick and
// remounts the card, causing flicker.
function toolCallPart(
  id: string,
  toolName: string,
  args: Record<string, unknown>,
  result?: string,
): Record<string, unknown> {
  return {
    type: "tool-call",
    toolCallId: id,
    toolName,
    args,
    argsText: JSON.stringify(args),
    ...(result !== undefined ? { result } : {}),
  };
}

const SEARCH_TOOL: Record<string, string> = { grep: "Grep", glob: "Glob", list: "List" };
const WEB_TOOL: Record<string, string> = { webfetch: "WebFetch", websearch: "WebSearch" };

/**
 * Map a sample-conversation semantic part onto an assistant-ui content part.
 * Everything that isn't text/reasoning becomes a `tool-call` keyed by the
 * tool name the registry routes on (matching the real OpenCode bridge), so
 * the framework owns the container + streaming lifecycle.
 */
function toAssistantContentPart(part: MessagePart, id: string): Record<string, unknown> {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.content };
    case "reasoning":
      return {
        type: "reasoning",
        text: part.content,
        ...(part.lineCount !== undefined ? { lineCount: part.lineCount } : {}),
        ...(part.charCount !== undefined ? { charCount: part.charCount } : {}),
      };
    case "file-read":
      return toolCallPart(
        id,
        "Read",
        {
          file_path: part.filePath,
          startLine: part.startLine,
          endLine: part.endLine,
          language: part.language,
        },
        part.content,
      );
    case "file-edit":
      return toolCallPart(id, "Edit", {
        file_path: part.filePath,
        addedCount: part.addedCount,
        removedCount: part.removedCount,
        hunks: part.hunks,
      });
    case "file-create":
      return toolCallPart(id, "Write", {
        file_path: part.filePath,
        language: part.language,
      });
    case "terminal":
      return toolCallPart(id, "Bash", {
        command: part.command,
        stdout: part.stdout,
        stderr: part.stderr,
        exitCode: part.exitCode,
        durationMs: part.durationMs,
      });
    case "skill-load":
      return toolCallPart(id, "Skill", {
        skillName: part.skillName,
        description: part.description,
      });
    case "mcp-call":
      return toolCallPart(
        id,
        `mcp__${part.serverName}__${part.toolName}`,
        { serverName: part.serverName, toolName: part.toolName, ...part.args },
        part.result,
      );
    case "sub-agent":
      return toolCallPart(id, "Task", {
        agentName: part.agentName,
        description: part.description,
        status: part.status,
      });
    case "question":
      return toolCallPart(id, "AskUserQuestion", {
        question: part.question,
        options: part.options,
        multiple: part.multiple,
      });
    case "error":
      return toolCallPart(id, "Error", {
        message: part.message,
        stack: part.stack,
      });
    case "activity":
      return toolCallPart(id, "Activity", {
        summary: part.summary,
        details: part.details,
      });
    case "search-result":
      return toolCallPart(
        id,
        SEARCH_TOOL[part.toolName] ?? "Grep",
        { pattern: part.pattern, path: part.filePath, matchCount: part.matchCount },
        part.result,
      );
    case "web-result":
      return toolCallPart(
        id,
        WEB_TOOL[part.toolName] ?? "WebFetch",
        { url: part.url, query: part.query, byteCount: part.byteCount },
        part.result,
      );
    case "tool-call":
      return toolCallPart(id, part.toolName, part.args);
    case "tool-result":
      return toolCallPart(id, part.toolName, {}, part.result);
    default:
      return { type: "text", text: "" };
  }
}

function withPromptOverride(prompt: string): Message[] {
  const [firstMessage, ...rest] = SAMPLE_CONVERSATION;
  if (!firstMessage || firstMessage.role !== "user") {
    return SAMPLE_CONVERSATION;
  }
  return [
    { role: "user", parts: [{ type: "text" as const, content: prompt }] },
    ...rest,
  ];
}

function makeUserMessage(prompt: string): ThreadMessage {
  return {
    id: generateId(),
    role: "user" as const,
    content: [{ type: "text" as const, text: prompt }],
    createdAt: new Date(),
    metadata: { custom: {} },
  } as unknown as ThreadMessage;
}

function makeAssistantMessage(id: string): ThreadMessage {
  return {
    id,
    role: "assistant" as const,
    content: [{ type: "text" as const, text: "" }],
    status: { type: "running" as const },
    createdAt: new Date(),
    metadata: fullMetadata(),
  } as unknown as ThreadMessage;
}

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Translate the shared adapter's content parts into the native shapes the chat
// renders. The adapter (also used by the CLI) emits `type: "agentctl-tool"`,
// which the CLI reads directly but assistant-ui's `MessagePrimitive.Parts`
// ignores. The chat's AssistantMessage renders native `tool-call` parts via the
// tool registry (+ `ToolFallback` → ToolCard), so we remap to that here. Text
// and reasoning parts already use native types and pass through untouched.
export function adapterPartsToNative(content: unknown): Record<string, unknown>[] {
  if (!Array.isArray(content)) return [];
  return content.map((raw) => {
    const p = raw as Record<string, unknown>;
    if (p?.type !== "agentctl-tool") return p;
    const argsText = typeof p.argsText === "string" ? p.argsText : "{}";
    let args: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(argsText);
      if (parsed && typeof parsed === "object") args = parsed as Record<string, unknown>;
    } catch {
      // leave args empty; ToolCard falls back to argsText
    }
    return {
      type: "tool-call",
      toolCallId: p.toolCallId ?? "",
      toolName: p.toolName ?? "",
      args,
      argsText,
      ...(typeof p.result === "string" && p.result ? { result: p.result } : {}),
    };
  });
}

// Rebuild a thread from persisted session history (SDK `Session.history()`).
// Each inbound message becomes a user turn; its event log is mapped (SDK
// `eventRowsToStreamEvents`) then folded (assistant-adapter
// `foldStreamEventsToParts`) into the assistant turn's native parts — the SAME
// StreamEvent→part mapping the live stream uses, so a rehydrated turn renders
// identically to one watched live. A message with no renderable events yields
// only the user turn (honest partial: the agent has not responded or nothing
// was persisted), never a fabricated assistant bubble.
export function reconstructThreadMessages(
  history: MessageHistory[],
): ThreadMessage[] {
  const out: ThreadMessage[] = [];
  for (const { message, events } of history) {
    // created_at is unixepoch('subsecond') — seconds with a ms fraction.
    const createdAt = new Date(message.created_at * 1000);
    out.push({
      id: message.id,
      role: "user" as const,
      content: [{ type: "text" as const, text: message.content }],
      createdAt,
      metadata: { custom: {} },
    } as unknown as ThreadMessage);

    const streamEvents = eventRowsToStreamEvents(events);
    if (streamEvents.length === 0) continue; // honest partial: user turn only

    out.push({
      id: `${message.id}:assistant`,
      role: "assistant" as const,
      content: adapterPartsToNative(foldStreamEventsToParts(streamEvents)),
      status: { type: "complete" as const, reason: "stop" as const },
      createdAt,
      metadata: fullMetadata(),
    } as unknown as ThreadMessage);
  }
  return out;
}

export function useChatRuntime() {
  const messages = useChatStore((s) => s.messages);
  const isRunning = useChatStore((s) => s.isRunning);

  const suggestions = useChatStore((s) => s.suggestions);

  const abortRef = useRef(false);
  const abortTokenRef = useRef(0);
  // Real mode: a single SDK-backed adapter (lazy — created on first real turn so
  // a missing api key doesn't blow up mock/demo). Its `run()` generator yields
  // the same reasoning/agentctl-tool/text content parts the store renders, so
  // tool cards survive (unlike useLocalRuntime, which drops custom part types).
  const realAdapterRef = useRef<ChatModelAdapter | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  // Guards the one-shot Start-page prompt against double-send on re-render.
  const startPromptFiredRef = useRef(false);
  // Guards history rehydration (existing-session re-entry) against double-load.
  const rehydratedSessionRef = useRef<string | null>(null);

  const replayDemo = useCallback(async (userPrompt: string) => {
    const demoConfig = getChatConfig().demo;
    const token = ++abortTokenRef.current;
    abortRef.current = false;

    useChatStore.getState().resetThread();
    useChatStore.getState().setRunning(true);

    const conversation = withPromptOverride(userPrompt);
    const partDelayMs = demoConfig.partDelayMs ?? 100;
    const messageDelayMs = demoConfig.messageDelayMs ?? 1500;

    try {
      for (let index = 0; index < conversation.length; index++) {
        if (abortRef.current || abortTokenRef.current !== token) return;
        if (index > 0) {
          await wait(messageDelayMs);
          if (abortRef.current || abortTokenRef.current !== token) return;
        }
        const msg = conversation[index];

        if (msg.role === "user") {
          useChatStore.getState().addMessage(makeUserMessage(
            msg.parts
              .map((p) => (p.type === "text" ? p.content : ""))
              .join(""),
          ));
          continue;
        }

        // Assistant message: insert empty placeholder, then stream parts in
        const assistantId = generateId();
        useChatStore.getState().addMessage(makeAssistantMessage(assistantId));

        for (let pi = 0; pi < msg.parts.length; pi++) {
          if (abortRef.current || abortTokenRef.current !== token) return;
          await wait(partDelayMs);
          if (abortRef.current || abortTokenRef.current !== token) return;
          const accumulated = msg.parts
            .slice(0, pi + 1)
            .map((part, i) => toAssistantContentPart(part, `${assistantId}:${i}`));
          useChatStore.getState().updateMessage(assistantId, {
            content: accumulated,
          } as never);
        }

        // Mark assistant message complete
        useChatStore.getState().updateMessage(assistantId, {
          status: { type: "complete", reason: "stop" },
        } as never);
      }
    } finally {
      if (abortTokenRef.current === token) {
        useChatStore.getState().setRunning(false);
      }
    }
  }, []);

  // Drive the SDK-backed adapter's stream into the external store. The adapter
  // lazy-creates + starts a control-plane session on the first turn and reuses
  // it on subsequent turns (one sandbox per page session).
  const streamReal = useCallback(async (userText: string) => {
    const token = ++abortTokenRef.current;
    abortRef.current = false;

    const store = useChatStore.getState();
    store.addMessage(makeUserMessage(userText));
    store.setRunning(true);

    const assistantId = generateId();
    store.addMessage(makeAssistantMessage(assistantId));

    const ac = new AbortController();
    streamAbortRef.current = ac;

    try {
      if (!realAdapterRef.current) realAdapterRef.current = createChatRuntime();
      const adapter = realAdapterRef.current;

      const result: unknown = adapter.run({
        messages: [
          { role: "user", content: [{ type: "text", text: userText }] },
        ],
        abortSignal: ac.signal,
      } as unknown as Parameters<ChatModelAdapter["run"]>[0]);

      // `run` may return an async generator (streaming) or a single Promise.
      // Normalize to one async iterable so both shapes stream into the store.
      const chunks = (async function* (): AsyncGenerator<{ content: unknown }> {
        if (
          typeof (result as { [Symbol.asyncIterator]?: unknown })?.[
            Symbol.asyncIterator
          ] === "function"
        ) {
          for await (const c of result as AsyncIterable<{ content: unknown }>) {
            yield c;
          }
        } else {
          yield await (result as Promise<{ content: unknown }>);
        }
      })();

      for await (const chunk of chunks) {
        if (abortRef.current || abortTokenRef.current !== token) {
          ac.abort();
          break;
        }
        useChatStore.getState().updateMessage(assistantId, {
          content: adapterPartsToNative(chunk.content),
        } as never);
      }

      if (abortTokenRef.current === token) {
        useChatStore.getState().updateMessage(assistantId, {
          status: { type: "complete", reason: "stop" },
        } as never);
      }
    } catch (err) {
      if (abortTokenRef.current === token) {
        const message = err instanceof Error ? err.message : String(err);
        useChatStore.getState().updateMessage(assistantId, {
          // assistant-ui renders the error banner (MessagePrimitive.Error →
          // ErrorPrimitive.Message reads status.error) ONLY for an
          // `incomplete`/`error` status. A `complete` status or a bogus
          // `{type:"error"}` content part renders nothing → blank turn that
          // looks "stuck". Keep any partial streamed content; the banner shows
          // below it.
          status: { type: "incomplete", reason: "error", error: message },
        } as never);
      }
    } finally {
      if (streamAbortRef.current === ac) streamAbortRef.current = null;
      if (abortTokenRef.current === token) {
        useChatStore.getState().setRunning(false);
      }
    }
  }, []);

  // Auto-send the task typed on the Start page as the first user turn. The Start
  // page creates + spawns the session, stashes the prompt in the real config
  // (via index.tsx), then navigates here. We fire it through the SAME path a
  // manual composer submit takes (`streamReal` → adapter.run → session.stream)
  // exactly once: a ref guards re-renders within this instance, and clearing the
  // config entry guards a fresh instance (StrictMode remount / HMR). Mock & demo
  // modes never populate `pendingPrompt`, and the mode guard skips them anyway.
  useEffect(() => {
    if (startPromptFiredRef.current) return;
    if (getChatMode() !== "real") return;
    const pending = getChatConfig().real.pendingPrompt;
    if (!pending) return;
    startPromptFiredRef.current = true;
    setChatMode("real", { pendingPrompt: undefined });
    void streamReal(pending);
  }, [streamReal]);

  // Fetch an existing session's persisted conversation and populate the thread.
  // Best-effort: a failed fetch leaves the (empty) welcome state untouched. The
  // post-await guards re-check that no live turn started and that this session
  // still owns an empty thread, so rehydration can never clobber in-flight work.
  const rehydrateHistory = useCallback(async (sessionId: string) => {
    try {
      const client = getSdkClient();
      if (!client) return;
      const history = await client.sessions.get(sessionId).history();
      if (startPromptFiredRef.current) return; // a live turn took over
      const store = useChatStore.getState();
      if (store.isRunning) return;
      if (store.activeThreadId !== sessionId) return; // session switched away
      if (store.messages.length > 0) return; // already populated
      const restored = reconstructThreadMessages(history);
      if (restored.length === 0) return; // nothing to show
      useChatStore.setState({ messages: restored });
    } catch {
      // Swallow: rehydration is non-essential; the user can still send a turn.
    }
  }, []);

  // Real mode: rehydrate an EXISTING session's prior conversation on entry.
  // Fires only when there is NO pendingPrompt — a freshly-started session
  // auto-sends instead (effect above), and `startPromptFiredRef` makes the two
  // mutually exclusive regardless of effect ordering. A per-session ref plus the
  // empty-thread check guard against double-load and against clobbering an
  // in-memory thread. Mock/demo modes are skipped entirely.
  useEffect(() => {
    if (getChatMode() !== "real") return;
    const { sessionId, pendingPrompt } = getChatConfig().real;
    if (!sessionId) return;
    if (pendingPrompt || startPromptFiredRef.current) return;
    if (rehydratedSessionRef.current === sessionId) return;
    const store = useChatStore.getState();
    if (store.activeThreadId === sessionId && store.messages.length > 0) {
      // History already in memory (persisted across reload) — adopt, don't refetch.
      rehydratedSessionRef.current = sessionId;
      return;
    }
    rehydratedSessionRef.current = sessionId;
    void rehydrateHistory(sessionId);
  }, [rehydrateHistory]);

  const onNew = useCallback(
    async (appendMessage: AppendMessage) => {
      const store = useChatStore.getState();
      const firstTextPart = (
        Array.isArray(appendMessage.content)
          ? appendMessage.content
          : [{ type: "text", text: String(appendMessage.content) }]
      ).find((p) => p.type === "text") as { text: string } | undefined;
      const userText = firstTextPart?.text ?? "";

      if (getDemoMode()) {
        replayDemo(userText);
        return;
      }

      if (getChatMode() === "real") {
        // The bare composer has no repo-bound session, and the backend rejects a
        // repo-less /start ("session missing repo_owner/repo_name"). Route to the
        // Start flow with the task prefilled so the user picks a repo; Start
        // creates the session+repo and navigates back here to auto-send.
        if (!getChatConfig().real.sessionId) {
          window.location.href = "/start?task=" + encodeURIComponent(userText);
          return;
        }
        await streamReal(userText);
        return;
      }

      const token = ++abortTokenRef.current;
      abortRef.current = false;

      store.addMessage(makeUserMessage(userText));
      store.setRunning(true);

      const assistantId = generateId();
      store.addMessage(makeAssistantMessage(assistantId));

      await wait(800);

      // If the user cancelled during the wait, leave the partial (empty)
      // assistant placeholder in place and do not write the mock response.
      if (abortRef.current || abortTokenRef.current !== token) return;

      useChatStore.getState().updateMessage(assistantId, {
        content: [
          {
            type: "text",
            text: "This is a mock response. The real adapter will produce actual agent responses.",
          },
        ],
        status: { type: "complete", reason: "stop" },
      } as never);
      useChatStore.getState().setRunning(false);
    },
    [replayDemo, streamReal],
  );

  const onCancel = useCallback(async () => {
    abortRef.current = true;
    abortTokenRef.current += 1;
    streamAbortRef.current?.abort();
    useChatStore.getState().setRunning(false);
  }, []);

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    suggestions: suggestions.map((prompt) => ({ prompt })),
    onNew,
    onCancel,
    unstable_capabilities: {
      copy: true,
    },
  });

  return runtime;
}
