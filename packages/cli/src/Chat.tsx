import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Box, Text, useApp, useInput, useStdin } from "ink";
import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  useAui,
  useAuiState,
  ThreadPrimitive,
  ComposerPrimitive,
} from "@assistant-ui/react-ink";
import { MarkdownText } from "@assistant-ui/react-ink-markdown";
import { createAdapter } from "./adapter.js";
import type { Client, Config } from "./api.js";

const ReasoningExpandedContext = createContext(false);

interface Props {
  client: Client;
  cfg: Config;
  /** If set, the prompt is auto-submitted at mount and the app exits when the agent finishes. */
  oneShotPrompt?: string;
  /** Reuse an existing agent-coordinator session id. */
  reuseSessionId?: string;
}

export function Chat({ client, cfg, oneShotPrompt, reuseSessionId }: Props) {
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(
    reuseSessionId,
  );

  const adapter = useMemo(
    () =>
      createAdapter(client, {
        cfg,
        sessionId: reuseSessionId,
        title: oneShotPrompt
          ? `agentctl: ${oneShotPrompt.slice(0, 40)}`
          : "agentctl chat",
        onSessionReady: (id) => setActiveSessionId(id),
      }),
    [client, cfg, reuseSessionId, oneShotPrompt],
  );
  const runtime = useLocalRuntime(adapter);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ChatBody
        cfg={cfg}
        oneShotPrompt={oneShotPrompt}
        activeSessionId={activeSessionId}
      />
    </AssistantRuntimeProvider>
  );
}

function ChatBody({
  cfg,
  oneShotPrompt,
  activeSessionId,
}: {
  cfg: Config;
  oneShotPrompt?: string;
  activeSessionId?: string;
}) {
  const { exit } = useApp();
  const aui = useAui();
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const submittedRef = useRef(false);
  const sawRunningRef = useRef(false);
  const [reasoningExpanded, setReasoningExpanded] = useState(false);
  const { isRawModeSupported } = useStdin();

  // Auto-submit the one-shot prompt once the runtime is ready.
  useEffect(() => {
    if (!oneShotPrompt || submittedRef.current) return;
    submittedRef.current = true;
    aui.thread().append({
      role: "user",
      content: [{ type: "text", text: oneShotPrompt }],
    });
  }, [aui, oneShotPrompt]);

  // In one-shot mode, exit cleanly after the run finishes.
  useEffect(() => {
    if (!oneShotPrompt) return;
    if (isRunning) sawRunningRef.current = true;
    if (sawRunningRef.current && !isRunning) {
      const t = setTimeout(() => exit(), 100);
      return () => clearTimeout(t);
    }
  }, [isRunning, oneShotPrompt, exit]);

  const modelLabel = cfg.model.split("/").pop() ?? cfg.model;

  return (
    <ReasoningExpandedContext.Provider value={reasoningExpanded}>
      {isRawModeSupported ? (
        <ReasoningHotkey onToggle={() => setReasoningExpanded((v) => !v)} />
      ) : null}
      <Box flexDirection="column" padding={1}>
        <Text bold color="cyan">
          agentctl{oneShotPrompt ? "" : " · chat"}
        </Text>
        <Text dimColor>
          {modelLabel} · {cfg.repo}
          {activeSessionId ? `  · session ${activeSessionId.slice(0, 8)}…` : ""}
          {!oneShotPrompt ? `  · Ctrl+R to ${reasoningExpanded ? "fold" : "show"} reasoning` : ""}
        </Text>

        <Box marginTop={1} flexDirection="column">
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Empty>
              {!oneShotPrompt && (
                <Text dimColor>Type a message and press Enter. Ctrl-C to quit.</Text>
              )}
            </ThreadPrimitive.Empty>

            <ThreadPrimitive.Messages>{() => <MessageRow />}</ThreadPrimitive.Messages>

            <RunningIndicator />

            {!oneShotPrompt && (
              <Box
                marginTop={1}
                borderStyle="round"
                borderColor="gray"
                paddingX={1}
              >
                <Text color="gray">{"› "}</Text>
                <ComposerPrimitive.Input
                  submitOnEnter
                  placeholder="Ask…"
                  autoFocus
                />
              </Box>
            )}
          </ThreadPrimitive.Root>
        </Box>
      </Box>
    </ReasoningExpandedContext.Provider>
  );
}

interface ToolCallPart {
  type: "agentctl-tool";
  toolCallId: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

function ReasoningHotkey({ onToggle }: { onToggle: () => void }) {
  useInput((input, key) => {
    if (key.ctrl && (input === "r" || input === "R")) {
      onToggle();
    }
  });
  return null;
}

function MessageRow() {
  const message = useAuiState((s) => s.message);
  const isThreadRunning = useAuiState((s) => s.thread.isRunning);
  const reasoningExpanded = useContext(ReasoningExpandedContext);
  if (!message) return null;

  const parts = message.content as readonly Record<string, unknown>[];
  const text = parts
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text as string)
    .join("");
  const reasoning = parts
    .filter((p) => p.type === "reasoning" && typeof p.text === "string")
    .map((p) => p.text as string)
    .join("");
  const toolCalls = parts.filter(
    (p): p is ToolCallPart & Record<string, unknown> => p.type === "agentctl-tool",
  );

  if (message.role === "user") {
    return (
      <Box marginBottom={1}>
        <Text bold color="green">
          you ▸{" "}
        </Text>
        <Text wrap="wrap">{text}</Text>
      </Box>
    );
  }

  // Heuristic: a message with no text yet but reasoning is in-flight.
  // Once text starts appearing the reasoning is "settled" (final cumulative
  // value) — but we only collapse it by default after the run is fully done.
  const isStreamingThis = isThreadRunning && !text;
  const showLiveTail = isStreamingThis && reasoning;
  const reasoningLineCount = reasoning ? reasoning.split(/\r?\n/).length : 0;

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color="blue">
        agent ▸
      </Text>

      {showLiveTail ? (
        <Text dimColor wrap="truncate-end">
          {`thinking · ${lastLine(reasoning, 120)}`}
        </Text>
      ) : reasoning ? (
        reasoningExpanded ? (
          <Box flexDirection="column" marginBottom={1}>
            <Text dimColor>
              {`▾ reasoning · ${reasoningLineCount} line${reasoningLineCount === 1 ? "" : "s"} · ${reasoning.length} chars`}
            </Text>
            <Box marginLeft={2}>
              <Text dimColor>{reasoning}</Text>
            </Box>
          </Box>
        ) : (
          <Text dimColor>
            {`▸ reasoning · ${reasoningLineCount} line${reasoningLineCount === 1 ? "" : "s"} · ${reasoning.length} chars`}
          </Text>
        )
      ) : null}

      {toolCalls.length > 0 ? (
        <Box flexDirection="column" marginTop={1} marginBottom={1}>
          {toolCalls.map((tc) => (
            <ToolCard key={tc.toolCallId} tc={tc} />
          ))}
        </Box>
      ) : null}

      {text ? <MarkdownText text={text} /> : null}
    </Box>
  );
}

function ToolCard({ tc }: { tc: ToolCallPart }) {
  const done = tc.status === "output-available" || (tc.result && tc.result.length > 0);
  const statusGlyph = done ? "✓" : "…";
  const statusColor = done ? "green" : "yellow";
  const argsPreview = tc.argsText ? truncate(tc.argsText, 100) : "";
  const outputPreview = tc.result ? truncate(tc.result, 200) : "";

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="gray"
      paddingX={1}
      marginBottom={1}
    >
      <Box>
        <Text bold color="magenta">{`🔧 ${tc.toolName ?? "tool"}`}</Text>
        <Text>  </Text>
        <Text color={statusColor}>{statusGlyph} {tc.status || (done ? "complete" : "running")}</Text>
      </Box>
      {argsPreview ? (
        <Text dimColor wrap="truncate-end">{`args: ${argsPreview}`}</Text>
      ) : null}
      {outputPreview ? (
        <Text dimColor wrap="truncate-end">{`out:  ${outputPreview}`}</Text>
      ) : null}
    </Box>
  );
}

function truncate(s: string, max: number): string {
  const oneLine = s.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? oneLine.slice(0, max - 1) + "…" : oneLine;
}

function lastLine(text: string, maxChars: number): string {
  // Take whatever's after the last newline, then cap to maxChars.
  const tail = text.split(/\r?\n/).filter(Boolean).pop() ?? "";
  return tail.length > maxChars ? tail.slice(-maxChars) : tail;
}

function RunningIndicator() {
  const isRunning = useAuiState((s) => s.thread.isRunning);
  if (!isRunning) return null;
  return (
    <Box marginBottom={1}>
      <Text color="yellow">… thinking</Text>
    </Box>
  );
}
