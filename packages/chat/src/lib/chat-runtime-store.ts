import { useCallback, useRef } from "react";
import { useExternalStoreRuntime } from "@assistant-ui/react";
import type { AppendMessage, ThreadMessage } from "@assistant-ui/react";
import { useChatStore } from "../store/chat-store.js";
import { getChatConfig, getDemoMode } from "./config.js";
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

export function useChatRuntime() {
  const messages = useChatStore((s) => s.messages);
  const isRunning = useChatStore((s) => s.isRunning);

  const suggestions = useChatStore((s) => s.suggestions);

  const abortRef = useRef(false);
  const abortTokenRef = useRef(0);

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
    [replayDemo],
  );

  const onCancel = useCallback(async () => {
    abortRef.current = true;
    abortTokenRef.current += 1;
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
